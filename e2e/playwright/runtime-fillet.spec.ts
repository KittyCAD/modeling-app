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

const clonedCrossDrill = `@settings(kclVersion = 3.0, defaultLengthUnit = mm)
baseSketch = sketch(on = XY) {
  perimeter = circle(start = [15mm, 0mm], center = [0mm, 0mm])
}
base = extrude(region(point = [0mm, 0mm], sketch = baseSketch), length = 30mm)
toolSketch = sketch(on = YZ) {
  perimeter = circle(start = [4mm, 15mm], center = [0mm, 15mm])
}
tool = extrude(region(point = [0mm, 15mm], sketch = toolSketch), length = 40mm)
  |> translate(x = -20mm)
result = subtract([base], tools = [tool])
copy = clone(result[0])
hide([baseSketch, toolSketch])
hide(result)
`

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
    name: 'uses the picked edge index after hollowing',
    code: taggedWalls + '\nfinished = hollow(body, thickness = 2mm)\n',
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
        const manager = window.app.singletons.kclManager
        const renderer = manager.sceneInfra.localRenderer
        if (!renderer) throw new Error('Local Renderer is unavailable')
        const projected = await renderer.getProjectedEntities({ kind: 'edge' })
        for (const edge of projected.filter((edge) => edge.visible)) {
          const result = await window.engineCommandManager.sendSceneCommand({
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
