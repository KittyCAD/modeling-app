import { readFileSync } from 'node:fs'
import { expect, test } from '@e2e/playwright/zoo-test'

const taggedWalls = `@settings(kclVersion = 3.0, defaultLengthUnit = mm)

profile = sketch(on = XY) {
  front = line(start = [0, 0], end = [30, 0])
  right = line(start = [30, 0], end = [30, 20])
  back = line(start = [30, 20], end = [0, 20])
  left = line(start = [0, 20], end = [0, 0])
}
section = region(point = [15, 10], sketch = profile)
body = extrude(section, length = 12)
hide(profile)
`
const twoCuts = readFileSync(
  'rust/kcl-lib/src/execution/topology_sources/two_cut.kcl',
  'utf8'
)

const crossDrill = `@settings(kclVersion = 3.0, defaultLengthUnit = mm)
baseSketch = sketch(on = XY) {
  perimeter = circle(start = [15mm, 0mm], center = [0mm, 0mm])
}
baseRegion = region(point = [0mm, 0mm], sketch = baseSketch)
base = extrude(baseRegion, length = 30mm)
toolSketch = sketch(on = YZ) {
  perimeter = circle(start = [4mm, 15mm], center = [0mm, 15mm])
}
toolRegion = region(point = [0mm, 15mm], sketch = toolSketch)
tool = extrude(toolRegion, length = 40mm)
  |> translate(x = -20mm)
result = subtract([base], tools = [tool])
hide([baseSketch, toolSketch])
`
const clonedCrossDrill = `${crossDrill}
copy = clone(result[0])
hide(result)
`

const experimental = (code: string) =>
  code.replace(
    'defaultLengthUnit = mm)',
    'defaultLengthUnit = mm, experimentalFeatures = allow)'
  )

for (const { name, code, mode, body, ambiguous } of [
  {
    name: 'uses runtime wall tags for the picked edge',
    code: taggedWalls,
    mode: 'named',
    body: 'body',
    ambiguous: false,
  },
  {
    name: 'uses the picked edge index after two cuts without reports',
    code: twoCuts,
    mode: 'indexed',
    body: 'finished',
    ambiguous: false,
  },
  {
    name: 'uses the picked edge index after hollowing with queries enabled',
    code: `${experimental(taggedWalls)}\nfinished = hollow(body, thickness = 2mm)\n`,
    mode: 'indexed',
    body: 'finished',
    ambiguous: false,
  },
  {
    name: 'uses the picked edge index on an untracked clone',
    code: clonedCrossDrill,
    mode: 'indexed',
    body: 'copy',
    ambiguous: true,
  },
] as const) {
  test(`Fillet ${name} @localRenderer @web`, async ({
    page,
    homePage,
    scene,
    editor,
    toolbar,
    modelingDialog,
  }) => {
    const submittedFacePairs: string[][] = []
    const submittedEdgeIds: string[] = []
    page.on('websocket', (socket) => {
      if (!new URL(socket.url()).pathname.endsWith('/ws/modeling/commands'))
        return
      socket.on('framesent', ({ payload }) => {
        if (typeof payload !== 'string') return
        const request = JSON.parse(payload)
        for (const { cmd } of request.requests ?? [request]) {
          if (cmd?.type === 'solid3d_cut_edge_references') {
            for (const reference of cmd.edges_references) {
              submittedFacePairs.push([...reference.side_faces].sort())
            }
          } else if (cmd?.type === 'solid3d_cut_edges') {
            submittedEdgeIds.push(...cmd.edge_ids)
          }
        }
      })
    })

    await page.setBodyDimensions({ width: 1200, height: 800 })
    await homePage.goToModelingScene()
    await scene.settled()
    await scene.waitForExecutionDoneAfter(() => editor.replaceCode('', code))
    await editor.closePane()
    if (ambiguous) {
      await scene.moveCameraTo({ x: 50, y: -25, z: 22 }, { x: 0, y: 0, z: 15 })
    } else {
      await scene.moveCameraTo({ x: 55, y: -45, z: 32 }, { x: 15, y: 10, z: 6 })
    }

    const picked = await page.evaluate(
      async ({ mode, ambiguous }) => {
        const manager = document.querySelector('[data-testid="stream"]')
          ?.playwrightModeling?.behavior.presentation.value?.playwrightModel
        if (!manager) throw new Error('No active modeling view')
        const renderer = manager.sceneInfra.localRenderer
        if (!renderer) throw new Error('Local Renderer is unavailable')
        const projected = await renderer.getProjectedEntities({ kind: 'edge' })
        for (const edge of projected.filter((edge) => edge.visible)) {
          const result = await manager.engineCommandManager.sendSceneCommand({
            type: 'modeling_cmd_req',
            cmd_id: crypto.randomUUID(),
            cmd: { type: 'query_entity_type', entity_id: edge.id },
          })
          const response = Array.isArray(result) ? result[0] : result
          if (
            !response ||
            !('resp' in response) ||
            response.resp.type !== 'modeling'
          )
            continue
          const command = response.resp.data.modeling_response
          if (command.type !== 'query_entity_type') continue
          const reference = command.data.reference
          if (reference.type !== 'edge' || !reference.topology_fallback)
            continue
          const owner = reference.topology_fallback.parent_id
          const edgeIds = renderer.sharedEdgeIds(owner, reference.side_faces)
          if (!edgeIds?.has(edge.id) || edgeIds.size > 1 !== ambiguous) continue
          const rust = manager.rustContext
          const runtime = await rust.runtimeFilletEdge(
            manager.ast,
            owner,
            reference.side_faces
          )
          if (!runtime || (runtime[1] ? 'named' : 'indexed') !== mode) continue

          const lookup = rust.runtimeFilletEdge.bind(rust)
          rust.runtimeFilletEdge = async (...args) => {
            const verified = await lookup(...args)
            if (verified)
              document.documentElement.dataset.filletRuntimeLookup = verified[1]
                ? 'named'
                : 'indexed'
            return verified
          }
          return { id: edge.id, faces: reference.side_faces }
        }
      },
      { mode, ambiguous }
    )
    expect(
      picked,
      `expected a visible edge for the ${mode} selector`
    ).toBeDefined()
    if (!picked) throw new Error('No matching edge')

    const [click] = await scene.findEntity('edge', picked.id)
    await click()
    await expect(toolbar.selectionStatus).toContainText('1 edge')
    await toolbar.filletButton.click()
    await modelingDialog.fillInput('radius', '0.4')
    await modelingDialog.submit()
    await scene.settled()

    await expect(page.locator('html')).toHaveAttribute(
      'data-fillet-runtime-lookup',
      mode
    )
    await editor.expectEditor.toContain('fillet001 = fillet(')
    if (mode === 'named') {
      await editor.expectEditor.toContain('sideFaces = [section.tags.')
      await expect
        .poll(() => submittedFacePairs)
        .toContainEqual([...picked.faces].sort())
    } else {
      await editor.expectEditor.toContain(`edgeId(${body}, index =`)
      await expect.poll(() => submittedEdgeIds).toContain(picked.id)
    }
  })
}

for (const { name, code, rim } of [
  {
    name: 'resolves the clicked edge after two cuts',
    code: `${experimental(twoCuts)}\nhide([baseSketch, toolSketch, wideSketch])\n`,
    rim: false,
  },
  {
    name: 'generates an exact query for a clicked rim fragment',
    code: experimental(crossDrill),
    rim: true,
  },
]) {
  test(`Experimental Fillet ${name} @localRenderer @web`, async ({
    page,
    homePage,
    scene,
    editor,
    toolbar,
    modelingDialog,
  }) => {
    test.skip(
      process.env.ZDS_EXPERIMENTAL_EDGE_QUERY_E2E !== '1',
      'Requires the local Engine with Solid3dResolveEdges and native selection topology.'
    )

    const expectFilletSucceeded = () =>
      expect
        .poll(() =>
          page.evaluate(() => {
            const manager = document.querySelector('[data-testid="stream"]')
              ?.playwrightModeling?.behavior.presentation.value?.playwrightModel
            if (!manager) throw new Error('No active modeling view')
            return {
              type: manager.variables.fillet001?.type,
              errors: manager.errors.map(({ message }) => message),
              current:
                manager.lastSuccessfulCode.trim() === manager.code.trim(),
            }
          })
        )
        .toEqual({ type: 'Solid', errors: [], current: true })

    const cuts: { owner: string; edges: string[] }[] = []
    const resolves: { owner: string; sides: string[][]; ends: string[][] }[] =
      []
    page.on('websocket', (socket) => {
      if (!new URL(socket.url()).pathname.endsWith('/ws/modeling/commands')) {
        return
      }
      socket.on('framesent', ({ payload }) => {
        if (typeof payload !== 'string') {
          return
        }
        const request = JSON.parse(payload)
        for (const { cmd } of request.requests ?? [request]) {
          if (cmd?.type === 'solid3d_resolve_edges') {
            resolves.push({
              owner: cmd.object_id,
              sides: cmd.side_faces,
              ends: cmd.end_faces ?? [],
            })
          } else if (cmd?.type === 'solid3d_cut_edges') {
            cuts.push({ owner: cmd.object_id, edges: cmd.edge_ids })
          }
        }
      })
    })

    await page.setBodyDimensions({ width: 1200, height: 800 })
    await homePage.goToModelingScene()
    await scene.settled()
    await scene.waitForExecutionDoneAfter(() => editor.replaceCode('', code))
    await editor.closePane()
    await scene.moveCameraTo(
      rim ? { x: 50, y: -25, z: 22 } : { x: 55, y: -45, z: 32 },
      rim ? { x: 0, y: 0, z: 15 } : { x: 15, y: 10, z: 6 }
    )

    const picked = await page.evaluate(async (rim) => {
      const manager = document.querySelector('[data-testid="stream"]')
        ?.playwrightModeling?.behavior.presentation.value?.playwrightModel
      if (!manager) throw new Error('No active modeling view')
      const renderer = manager.sceneInfra.localRenderer
      if (!renderer) {
        throw new Error('Local Renderer is unavailable')
      }
      const projected = await renderer.getProjectedEntities({ kind: 'edge' })
      for (const edge of projected.filter((edge) => edge.visible)) {
        const result = await manager.engineCommandManager.sendSceneCommand({
          type: 'modeling_cmd_req',
          cmd_id: crypto.randomUUID(),
          cmd: { type: 'query_entity_type', entity_id: edge.id },
        })
        const response = Array.isArray(result) ? result[0] : result
        if (
          !response ||
          !('resp' in response) ||
          response.resp.type !== 'modeling'
        ) {
          continue
        }
        const cmd = response.resp.data.modeling_response
        if (cmd.type !== 'query_entity_type') {
          continue
        }
        const ref = cmd.data.reference
        if (ref.type !== 'edge' || !ref.topology_fallback) {
          continue
        }
        const { parent_id: owner } = ref.topology_fallback
        const queries = await manager.rustContext.runtimeFilletFaceQueries(
          manager.ast,
          owner,
          ref.side_faces
        )
        const [left, right] = queries?.[1] ?? []
        if (!left || !right) {
          continue
        }
        const sources = JSON.stringify([left[0], right[0]])
        if (
          !rim &&
          (!sources.includes('"side0"') || !sources.includes('"capsOf"'))
        ) {
          continue
        }
        const sides = [left[1], right[1]] as const
        if (
          rim
            ? sides.some((side) => side.length < 2) ||
              sides[0].some((id) => sides[1].includes(id))
            : sides.every((side) => side.length === 1)
        ) {
          continue
        }
        const sendSceneCommand =
          manager.engineCommandManager.sendSceneCommand.bind(
            manager.engineCommandManager
          )
        const request = {
          type: 'modeling_cmd_req',
          cmd_id: crypto.randomUUID(),
          cmd: {
            type: 'solid3d_resolve_edges',
            object_id: owner,
            side_faces: sides,
          },
        } as unknown as Parameters<typeof sendSceneCommand>[0]
        const reply = await sendSceneCommand(request)
        const resolved = Array.isArray(reply) ? reply[0] : reply
        if (
          !resolved ||
          !('resp' in resolved) ||
          resolved.resp.type !== 'modeling'
        ) {
          continue
        }
        const edges = resolved.resp.data.modeling_response as {
          type: string
          data?: { edge_ids?: string[] }
        }
        const candidates =
          edges.type === 'solid3d_resolve_edges'
            ? edges.data?.edge_ids
            : undefined
        if (!candidates?.includes(edge.id) || (rim && candidates.length < 2)) {
          continue
        }

        return {
          id: edge.id,
          owner,
          sides,
          candidates,
        }
      }
    }, rim)
    expect(
      picked,
      'expected a visible edge with verified native candidates'
    ).toBeDefined()
    if (!picked) {
      throw new Error('No matching edge')
    }

    const [click] = await scene.findEntity('edge', picked.id)
    await click()
    await expect(toolbar.selectionStatus).toContainText('1 edge')
    if (rim) {
      await toolbar.selectionStatus.click()
      const references = page.getByTestId('selection-references-popover')
      const copyReference = references.getByRole('button', {
        name: 'Copy Edge KCL reference',
      })
      await copyReference.click()
      await expect
        .poll(() => page.evaluate(() => navigator.clipboard.readText()))
        .toMatch(/^edgesOf\(\n[\s\S]*near =/)
      const copiedReference = await page.evaluate(() =>
        navigator.clipboard.readText()
      )
      expect(copiedReference).toContain('wallsOf(')
      expect(copiedReference).not.toContain('std::')
      await references
        .getByRole('button', { name: 'Close', exact: true })
        .click()

      const query = await page.evaluate(
        async ({ codemodPath, createPath, wasmPath, pickedId }) => {
          const {
            modelingCommandCodemods,
          }: typeof import('@src/lib/commandBarConfigs/modelingCommandCodemods') =
            await import(codemodPath)
          const { createLiteral }: typeof import('@src/lang/create') =
            await import(createPath)
          const { recast }: typeof import('@src/lang/wasm') = await import(
            wasmPath
          )
          const manager = document.querySelector('[data-testid="stream"]')
            ?.playwrightModeling?.behavior.presentation.value?.playwrightModel
          if (!manager) throw new Error('No active modeling view')
          const selection = manager.modelingState?.context.selectionRanges
          if (selection?.graphSelections[0]?.engineEntityId !== pickedId) {
            throw new Error('The viewport selected a different edge')
          }
          const wasmInstance = await manager.wasmInstancePromise
          const result = await modelingCommandCodemods.Fillet.run({
            args: {
              selection,
              radius: {
                valueAst: createLiteral(0.4, wasmInstance, 'Mm'),
                valueText: '0.4mm',
                valueCalculated: '0.4',
              },
            },
            ast: structuredClone(manager.ast),
            kclManager: manager,
            wasmInstance,
          })
          if (result instanceof Error) throw result
          const statement = result.modifiedAst.body.find(
            (item) =>
              item.type === 'VariableDeclaration' &&
              item.declaration.id.name === 'fillet001'
          )
          if (statement?.type !== 'VariableDeclaration') {
            throw new Error('No Fillet codemod was generated')
          }
          const cut = statement.declaration.init
          const edgeQuery =
            cut.type === 'CallExpressionKw'
              ? cut.arguments.find(({ label }) => label?.name === 'edges')?.arg
              : undefined
          if (edgeQuery?.type !== 'CallExpressionKw') {
            throw new Error('No edge query was generated')
          }
          // Exercise the generated selector without asking Fillet to cut it.
          statement.declaration.id.name = 'selectedFragment'
          statement.declaration.init = edgeQuery
          const queryProgram = {
            ...result.modifiedAst,
            body: [statement],
            innerAttrs: [],
            outerAttrs: [],
          }
          const code = recast(queryProgram, wasmInstance)
          if (code instanceof Error) throw code
          return code
        },
        {
          codemodPath: '/src/lib/commandBarConfigs/modelingCommandCodemods.ts',
          createPath: '/src/lang/create.ts',
          wasmPath: '/src/lang/wasm.ts',
          pickedId: picked.id,
        }
      )
      expect(query).not.toContain('std::')
      expect(query).toContain('near = [')
      expect(query).toContain('expectCount = 1')
      expect(query).not.toContain('index =')

      const endpoints = (id?: string) =>
        page.evaluate(async (requestedId) => {
          const manager = document.querySelector('[data-testid="stream"]')
            ?.playwrightModeling?.behavior.presentation.value?.playwrightModel
          if (!manager) throw new Error('No active modeling view')
          const selected = manager.variables.selectedFragment
          const edge =
            selected?.type === 'HomArray' && selected.value.length === 1
              ? selected.value[0]
              : undefined
          const uuid =
            requestedId ?? (edge?.type === 'Uuid' ? edge.value : undefined)
          if (!uuid)
            throw new Error('The query did not resolve exactly one edge')
          const result = await manager.engineCommandManager.sendSceneCommand({
            type: 'modeling_cmd_req',
            cmd_id: crypto.randomUUID(),
            cmd: { type: 'curve_get_end_points', curve_id: uuid },
          })
          const response = Array.isArray(result) ? result[0] : result
          const geometry =
            response && 'resp' in response && response.resp.type === 'modeling'
              ? response.resp.data.modeling_response
              : undefined
          if (geometry?.type !== 'curve_get_end_points') {
            throw new Error('The selected edge has no live curve')
          }
          const signature = [geometry.data.start, geometry.data.end]
            .map(({ x, y, z }) =>
              [x, y, z].map((coordinate) => Math.round(coordinate * 1e5))
            )
            .sort(([ax, ay, az], [bx, by, bz]) => ax - bx || ay - by || az - bz)
          return signature
        }, id)

      const original = await endpoints(picked.id)
      await editor.openPane()
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', `${code}\nselectedFragment = ${copiedReference}`)
      )
      expect(await endpoints()).toEqual(original)

      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', `${code}\nunrelated = 42\n${query}`)
      )
      expect(await endpoints()).toEqual(original)
      await scene.waitForSavedCode(query.trim())
      await page.reload()
      await scene.settled()
      expect(await endpoints()).toEqual(original)

      // A witness exactly at the shared endpoint must not pick either fragment.
      const seam = original[0].map((value) => `${value / 1e5}mm`)
      const ambiguous = query.replace(
        /near\s*=\s*\[[^\]]*\]/,
        `near = [${seam.join(', ')}]`
      )
      expect(ambiguous).not.toBe(query)
      await editor.openPane()
      await editor.replaceCode('', `${code}\n${ambiguous}`)
      await expect(
        page.getByRole('status', {
          name: /The point matches more than one edge/,
        })
      ).toBeVisible()
      expect(cuts).toHaveLength(0)
      return
    }

    await toolbar.filletButton.click()
    await modelingDialog.fillInput('radius', '0.4')
    await modelingDialog.submit()
    await scene.settled()
    await expectFilletSucceeded()

    await editor.expectEditor.toContain('edgesOf(')
    await editor.expectEditor.toContain('expectCount = 1')
    await expect
      .poll(() => cuts.at(-1))
      .toEqual({
        owner: picked.owner,
        edges: [picked.id],
      })
    expect(resolves.at(-1)).toMatchObject({
      owner: picked.owner,
      sides: picked.sides,
    })

    const source = await page.evaluate(
      () =>
        document.querySelector('[data-testid="stream"]')?.playwrightModeling
          ?.behavior.presentation.value?.playwrightModel?.code ?? ''
    )
    const call = source.slice(source.indexOf('fillet001 = fillet('))
    await editor.openPane()
    const replayedFrom = cuts.length
    await scene.waitForExecutionDoneAfter(() =>
      editor.replaceCode('', `${code}\nunrelated = 42\n${call}`)
    )
    await expect.poll(() => cuts.length).toBeGreaterThan(replayedFrom)
    expect(cuts.at(-1)).toEqual({ owner: picked.owner, edges: [picked.id] })
    await expectFilletSucceeded()
    await scene.waitForSavedCode(call.trim())

    await page.reload()
    await scene.settled()
    await expectFilletSucceeded()
    await editor.openPane()

    await editor.selectText('fillet(')
    await toolbar.translateButton.click()
    await modelingDialog.fillInput('x', '7mm')
    await modelingDialog.submit()
    await scene.settled()
    await editor.expectEditor.toContain('translate(')
    await expectFilletSucceeded()

    const removesFrontWall = code.replace(
      /(?<=wideSketch = sketch\(on = XY\) \{\n)[\s\S]*?(?=  coincident)/,
      `  side0 = line(start = [var -5mm, var -5mm], end = [var 45mm, var -5mm])
  side1 = line(start = [var 45mm, var -5mm], end = [var 45mm, var 5mm])
  side2 = line(start = [var 45mm, var 5mm], end = [var -5mm, var 5mm])
  side3 = line(start = [var -5mm, var 5mm], end = [var -5mm, var -5mm])
`
    )
    expect(removesFrontWall).not.toBe(code)
    const cutsBeforeRemoval = cuts.length
    await editor.replaceCode('', `${removesFrontWall}\n${call}`)
    await expect(
      page.getByRole('status', { name: /the query returned 0/ })
    ).toBeVisible()
    expect(cuts).toHaveLength(cutsBeforeRemoval)
  })
}
