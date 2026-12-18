import { readFileSync } from 'node:fs'
import { expect, test } from '@e2e/playwright/zoo-test'
import type { Page } from '@playwright/test'
import { EXPERIMENTAL_POINT_AND_CLICK_FLAG } from '@src/lib/constants'

test.use({ userFeatures: [EXPERIMENTAL_POINT_AND_CLICK_FLAG] })

const joined = readFileSync(
  'rust/kcl-lib/src/execution/topology_sources/joined_faces.kcl',
  'utf8'
).split('// Cut both ends')[0]

const tangentBevel = readFileSync(
  'rust/kcl-lib/src/execution/topology_sources/tangent_bevel.kcl',
  'utf8'
)

const patternedCutters = readFileSync(
  'rust/kcl-lib/src/execution/topology_sources/patterned_cutters.kcl',
  'utf8'
)
  .replace(
    '  circle1 = circle(start = [var 13mm, var 16mm], center = [var 10mm, var 16mm])',
    `  near = line(start = [var 7mm, var 13mm], end = [var 13mm, var 13mm])
  right = line(start = [var 13mm, var 13mm], end = [var 13mm, var 19mm])
  far = line(start = [var 13mm, var 19mm], end = [var 7mm, var 19mm])
  left = line(start = [var 7mm, var 19mm], end = [var 7mm, var 13mm])
  coincident([near.end, right.start])
  coincident([right.end, far.start])
  coincident([far.end, left.start])
  coincident([left.end, near.start])`
  )
  .replace('[hole.circle1]', '[hole.near, hole.right, hole.far, hole.left]')

const splitFace = `@settings(kclVersion = 3.0, defaultLengthUnit = mm, experimentalFeatures = allow)

squareSketch = sketch(on = XY) {
  line1 = line(start = [var 0mm, var 0mm], end = [var 30mm, var 0mm])
  line2 = line(start = [var 30mm, var 0mm], end = [var 30mm, var 30mm])
  line3 = line(start = [var 30mm, var 30mm], end = [var 0mm, var 30mm])
  line4 = line(start = [var 0mm, var 30mm], end = [var 0mm, var 0mm])
  coincident([line1.end, line2.start])
  coincident([line2.end, line3.start])
  coincident([line3.end, line4.start])
  coincident([line4.end, line1.start])
}
squareRegion = region(
  segments = [squareSketch.line1, squareSketch.line2, squareSketch.line3, squareSketch.line4],
  tag = $squareRegion,
)
cube = extrude(squareRegion, length = 30mm, tag = $cubeExtrude)

notchSketch = sketch(on = XY) {
  line1 = line(start = [var 12mm, var -4mm], end = [var 18mm, var -4mm])
  line2 = line(start = [var 18mm, var -4mm], end = [var 18mm, var 34mm])
  line3 = line(start = [var 18mm, var 34mm], end = [var 12mm, var 34mm])
  line4 = line(start = [var 12mm, var 34mm], end = [var 12mm, var -4mm])
  coincident([line1.end, line2.start])
  coincident([line2.end, line3.start])
  coincident([line3.end, line4.start])
  coincident([line4.end, line1.start])
}
notchRegion = region(
  segments = [notchSketch.line1, notchSketch.line2, notchSketch.line3, notchSketch.line4],
  tag = $notchRegion,
)
tool = extrude(notchRegion, length = 10mm) |> translate(z = 24mm)
notched = subtract([cube], tools = [tool], separateBodies = true)
hide([squareSketch, notchSketch])
`

function trackAnnotationTargets(page: Page, label?: string) {
  const targets: string[] = []
  page.on('websocket', (socket) => {
    if (!new URL(socket.url()).pathname.endsWith('/ws/modeling/commands'))
      return
    socket.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string') return
      const request = JSON.parse(payload)
      for (const { cmd } of request.requests ?? [request]) {
        const target = cmd?.options?.feature_control
        if (
          cmd?.type === 'new_annotation' &&
          (label === undefined || target?.prefix === label) &&
          typeof target?.entity_id === 'string'
        ) {
          targets.push(target.entity_id)
        }
      }
    })
  })
  return targets
}

const findFaceAt = (page: Page, center: { x: number; y: number; z: number }) =>
  page.evaluate(async (center) => {
    const manager = document.querySelector('[data-testid="stream"]')
      ?.playwrightModeling?.behavior.presentation.value?.playwrightModel
    if (!manager) throw new Error('No active modeling view')
    const renderer = manager.sceneInfra.localRenderer
    if (!renderer) throw new Error('Local Renderer is unavailable')
    const faces = await renderer.getProjectedEntities({
      kind: 'bodyFace',
      visible: true,
    })
    for (const candidate of faces) {
      const result = await manager.engineCommandManager.sendSceneCommand({
        type: 'modeling_cmd_req',
        cmd_id: crypto.randomUUID(),
        cmd: { type: 'face_get_center', object_id: candidate.id },
      })
      const response = Array.isArray(result) ? result[0] : result
      if (
        !response ||
        !('resp' in response) ||
        response.resp.type !== 'modeling'
      )
        continue
      const command = response.resp.data.modeling_response
      if (command.type !== 'face_get_center') continue
      const { x, y, z } = command.data.pos
      if (Math.hypot(x - center.x, y - center.y, z - center.z) < 1e-6)
        return candidate.id
    }
  }, center)

for (const fixture of [
  {
    name: 'split cap',
    code: splitFace,
    center: { x: 6, y: 15, z: 30 },
    eye: { x: -20, y: -35, z: 66 },
    target: { x: 14, y: 12, z: 22 },
    query: 'faces = adjacentFaces(',
  },
  {
    name: 'merged wall',
    code: `${joined}
hide([leftSketch, rightSketch])
`,
    center: { x: 10, y: 0, z: 5 },
    eye: { x: 31, y: -36, z: 22 },
    target: { x: 10, y: 5, z: 5 },
    query: 'faces = wallsOf(joined,',
  },
  {
    name: 'tangent bevel',
    code: tangentBevel,
    center: { x: 15, y: 0.5, z: 11.5 },
    eye: { x: 15, y: -28, z: 32 },
    target: { x: 15, y: 5, z: 8 },
    query: 'faces = adjacentFaces(',
  },
  {
    name: 'wall made by a consumed patterned cutter',
    code: `${patternedCutters}
plate = subtract([base], tools = row)[0]
hide([outline, hole])
`,
    center: { x: 50, y: 19, z: 4 },
    eye: { x: 50, y: -10, z: 80 },
    target: { x: 50, y: 16, z: 5 },
    query: 'from = row[2].tags.holeRegion',
  },
] as const) {
  test(`Flatness targets the clicked ${fixture.name} @localRenderer @web`, async ({
    page,
    homePage,
    scene,
    editor,
    toolbar,
    modelingDialog,
  }) => {
    const annotationTargets = trackAnnotationTargets(page)

    await page.setBodyDimensions({ width: 1200, height: 800 })
    await homePage.goToModelingScene()
    await scene.settled()
    await scene.waitForExecutionDoneAfter(() =>
      editor.replaceCode('', fixture.code)
    )
    await editor.closePane()
    await scene.moveCameraTo(fixture.eye, fixture.target)

    const face = await findFaceAt(page, fixture.center)
    if (!face) throw new Error(`Could not find the ${fixture.name}`)

    await toolbar.selectGdtFlatness()
    await modelingDialog.selection('Faces').click()
    const [click] = await scene.findEntity('bodyFace', face)
    await click()
    await toolbar.expectSelection('1 face')
    await modelingDialog.fillInput('tolerance', '0.05mm')
    await modelingDialog.submit()
    await scene.settled()

    await editor.expectEditor.toContain('gdt::flatness(')
    await editor.expectEditor.toContain(fixture.query, {
      shouldNormalise: true,
    })
    await editor.expectEditor.toContain('expectCount = 1')
    if (fixture.name === 'tangent bevel') {
      await editor.expectEditor.toContain('edgeCutFacesOf(beveled,')
    }
    await expect.poll(() => annotationTargets).toEqual([face])
    if (fixture.name === 'wall made by a consumed patterned cutter') {
      annotationTargets.length = 0
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCodeByTyping('distance = 20mm', 'distance = 22mm')
      )
      await scene.settled()
      const rebuilt = await findFaceAt(page, { ...fixture.center, x: 54 })
      expect(rebuilt).toBeDefined()
      await expect.poll(() => annotationTargets).toEqual([rebuilt])
    }
    if (fixture.name === 'split cap') {
      annotationTargets.length = 0
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCodeByTyping('length = 30mm', 'length = 31mm')
      )
      const center = { ...fixture.center, z: 31 }
      await expect
        .poll(async () =>
          annotationTargets.includes((await findFaceAt(page, center)) ?? '')
        )
        .toBe(true)
      await scene.waitForSavedCode('length = 31mm')
      annotationTargets.length = 0
      await page.reload()
      await scene.settled()
      await expect
        .poll(async () =>
          annotationTargets.includes((await findFaceAt(page, center)) ?? '')
        )
        .toBe(true)
    }
    if (fixture.name === 'tangent bevel') {
      annotationTargets.length = 0
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCodeByTyping('length = 12mm', 'length = 16mm')
      )
      await scene.settled()
      const rebuilt = await findFaceAt(page, { ...fixture.center, z: 15.5 })
      expect(rebuilt).toBeDefined()
      await expect.poll(() => annotationTargets).toEqual([rebuilt])
    }
  })
}

const findLeftEdge = (page: Page, height: number, length = 12, yAt = 0) =>
  page.evaluate(
    async ({ height, length, yAt }) => {
      const manager = document.querySelector('[data-testid="stream"]')
        ?.playwrightModeling?.behavior.presentation.value?.playwrightModel
      if (!manager) throw new Error('No active modeling view')
      const renderer = manager.sceneInfra.localRenderer
      const edges =
        (await renderer?.getProjectedEntities({ kind: 'edge' })) ?? []
      for (const candidate of edges) {
        const result = await manager.engineCommandManager.sendSceneCommand({
          type: 'modeling_cmd_req',
          cmd_id: crypto.randomUUID(),
          cmd: { type: 'curve_get_end_points', curve_id: candidate.id },
        })
        const response = Array.isArray(result) ? result[0] : result
        const command =
          response && 'resp' in response && response.resp.type === 'modeling'
            ? response.resp.data.modeling_response
            : undefined
        if (command?.type !== 'curve_get_end_points') continue
        const ends = [command.data.start, command.data.end].sort(
          (a, b) => a.x - b.x
        )
        if (
          ends.every(
            ({ x, y, z }, i) =>
              Math.hypot(x - (i === 0 ? 0 : length), y - yAt, z - height) < 1e-6
          )
        ) {
          return candidate.id
        }
      }
    },
    { height, length, yAt }
  )

test('Annotation targets the clicked fragment of a split edge @localRenderer @web', async ({
  page,
  homePage,
  scene,
  editor,
  toolbar,
  modelingDialog,
  cmdBar,
}) => {
  const targets = trackAnnotationTargets(page, 'Left edge')
  await page.setBodyDimensions({ width: 1200, height: 800 })
  await homePage.goToModelingScene()
  await scene.settled()
  await scene.waitForExecutionDoneAfter(() => editor.replaceCode('', splitFace))
  await editor.closePane()
  await scene.moveCameraTo({ x: -20, y: -35, z: 66 }, { x: 14, y: 12, z: 22 })

  const edge = await findLeftEdge(page, 30)
  if (!edge) throw new Error('Could not find the front-left edge')
  const [click] = await scene.findEntity('edge', edge)
  await click()
  await toolbar.expectSelection('1 edge')
  await cmdBar.openCmdBar()
  await page.getByPlaceholder('Search commands').fill('GDT Annotation')
  await page.keyboard.press('Enter')
  await modelingDialog.input('annotation').fill('Left edge')
  await modelingDialog.submit()
  await scene.settled()
  await editor.expectEditor.toContain('edges = edgesOf(')
  await editor.expectEditor.toContain('expectCount = 1')
  await expect.poll(() => targets).toEqual([edge])

  targets.length = 0
  await scene.waitForExecutionDoneAfter(() =>
    editor.replaceCodeByTyping('length = 30mm', 'length = 31mm')
  )
  await expect
    .poll(async () => targets.includes((await findLeftEdge(page, 31)) ?? ''))
    .toBe(true)
  await scene.waitForSavedCode('length = 31mm')
  targets.length = 0
  await page.reload()
  await scene.settled()
  await expect
    .poll(async () => targets.includes((await findLeftEdge(page, 31)) ?? ''))
    .toBe(true)
})

test('Chamfer targets the clicked fragment of a split edge @localRenderer @web', async ({
  page,
  homePage,
  scene,
  editor,
  toolbar,
  modelingDialog,
  cmdBar,
}) => {
  const cutEdges: string[] = []
  page.on('websocket', (socket) => {
    if (!new URL(socket.url()).pathname.endsWith('/ws/modeling/commands'))
      return
    socket.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string') return
      const request = JSON.parse(payload)
      for (const { cmd } of request.requests ?? [request]) {
        if (cmd?.type === 'solid3d_cut_edges') cutEdges.push(...cmd.edge_ids)
      }
    })
  })
  await page.setBodyDimensions({ width: 1200, height: 800 })
  await homePage.goToModelingScene()
  await scene.settled()
  await scene.waitForExecutionDoneAfter(() => editor.replaceCode('', splitFace))
  await editor.closePane()
  await scene.moveCameraTo({ x: -20, y: -35, z: 66 }, { x: 14, y: 12, z: 22 })

  const edge = await findLeftEdge(page, 30)
  if (!edge) throw new Error('Could not find the front-left edge')
  const [click] = await scene.findEntity('edge', edge)
  await click()
  await toolbar.expectSelection('1 edge')
  await cmdBar.openCmdBar()
  await page.getByPlaceholder('Search commands').fill('Chamfer')
  await page.keyboard.press('Enter')
  await modelingDialog.fillInput('length', '1mm')
  await modelingDialog.submit()
  await scene.settled()
  await editor.expectEditor.toContain('chamfer(')
  await editor.expectEditor.toContain('edges = edgesOf(')
  await editor.expectEditor.toContain('expectCount = 1')
  await expect.poll(() => cutEdges).toEqual([edge])
})

test('Annotation falls back when a picked edge has no runtime history @localRenderer @web', async ({
  page,
  homePage,
  scene,
  editor,
  toolbar,
  modelingDialog,
  cmdBar,
}) => {
  const code = `${splitFace.split('notchSketch =')[0]}
finished = hollow(cube, thickness = 2mm)
hide(squareSketch)
`
  const targets = trackAnnotationTargets(page, 'Outside edge')
  await page.setBodyDimensions({ width: 1200, height: 800 })
  await homePage.goToModelingScene()
  await scene.settled()
  await scene.waitForExecutionDoneAfter(() => editor.replaceCode('', code))
  await editor.closePane()
  await scene.moveCameraTo({ x: -20, y: -35, z: 66 }, { x: 14, y: 12, z: 22 })

  const edge = await findLeftEdge(page, 30, 30)
  if (!edge) throw new Error('Could not find the full front edge')
  const [click] = await scene.findEntity('edge', edge)
  await click()
  await toolbar.expectSelection('1 edge')
  await cmdBar.openCmdBar()
  await page.getByPlaceholder('Search commands').fill('GDT Annotation')
  await page.keyboard.press('Enter')
  await modelingDialog.input('annotation').fill('Outside edge')
  await modelingDialog.submit()
  await scene.settled()
  await editor.expectEditor.toContain('gdt::annotation(')
  await editor.expectEditor.toContain('edgeId(finished, index =')
  await expect
    .poll(async () => {
      const rebuilt = await findLeftEdge(page, 30, 30)
      return (
        rebuilt !== undefined && targets.length === 1 && targets[0] === rebuilt
      )
    })
    .toBe(true)
})

for (const operation of ['Helix', 'Revolve'] as const) {
  test(`${operation} uses the clicked split edge as its axis @localRenderer @web`, async ({
    page,
    homePage,
    scene,
    editor,
    toolbar,
    modelingDialog,
  }) => {
    const axisIds: string[] = []
    const command =
      operation === 'Helix'
        ? 'entity_make_helix_from_edge'
        : 'revolve_about_edge'
    page.on('websocket', (socket) => {
      if (!new URL(socket.url()).pathname.endsWith('/ws/modeling/commands'))
        return
      socket.on('framesent', ({ payload }) => {
        if (typeof payload !== 'string') return
        const request = JSON.parse(payload)
        for (const { cmd } of request.requests ?? [request]) {
          if (cmd?.type === command && typeof cmd.edge_id === 'string') {
            axisIds.push(cmd.edge_id)
          }
        }
      })
    })
    const code =
      operation === 'Helix'
        ? splitFace
        : `${splitFace}
revolveSketch = sketch(on = XZ) {
  outline = circle(start = [var 47mm, var 38mm], center = [var 45mm, var 38mm])
}
profile = region(point = [45mm, 38mm], sketch = revolveSketch)
`
    await page.setBodyDimensions({ width: 1200, height: 800 })
    await homePage.goToModelingScene()
    await scene.settled()
    await scene.waitForExecutionDoneAfter(() => editor.replaceCode('', code))
    if (operation === 'Revolve') await editor.selectText('region(point = [45mm')
    await editor.closePane()
    await scene.moveCameraTo({ x: -20, y: -35, z: 66 }, { x: 14, y: 12, z: 22 })

    const edge = await findLeftEdge(page, 30)
    if (!edge) throw new Error('Could not find the front-left edge')
    if (operation === 'Helix') {
      await toolbar.helixButton.click()
      await modelingDialog.options(/^mode\b/i).selectOption({ label: 'Edge' })
    } else {
      await toolbar.revolveButton.click()
      await modelingDialog
        .options(/axis or edge/i)
        .selectOption({ label: 'Edge' })
      await modelingDialog.fillInput('angle', '90deg')
    }
    await modelingDialog.selection('Edge').click()
    const [click] = await scene.findEntity('edge', edge)
    await click()
    await modelingDialog.submit()
    await scene.settled()
    await editor.expectEditor.toContain('axis = edgesOf(')
    await editor.expectEditor.toContain('expectCount = 1')
    await editor.expectEditor.toContain(')[0]')
    await expect.poll(() => axisIds).toEqual([edge])

    axisIds.length = 0
    await scene.waitForExecutionDoneAfter(() =>
      editor.replaceCodeByTyping('length = 30mm', 'length = 31mm')
    )
    await expect
      .poll(async () => {
        const rebuilt = await findLeftEdge(page, 31)
        return rebuilt !== undefined && axisIds.includes(rebuilt)
      })
      .toBe(true)

    axisIds.length = 0
    await toolbar.openFeatureTreePane()
    await (
      await toolbar.getFeatureTreeOperation(`${operation.toLowerCase()}001`, 0)
    ).dblclick()
    if (operation === 'Helix') {
      await modelingDialog.fillInput('revolutions', '2')
    } else {
      await modelingDialog.fillInput('angle', '135deg')
    }
    await modelingDialog.submit()
    await scene.settled()
    await editor.expectEditor.toContain('axis = edgesOf(')
    await expect
      .poll(async () => {
        const rebuilt = await findLeftEdge(page, 31)
        return rebuilt !== undefined && axisIds.includes(rebuilt)
      })
      .toBe(true)
  })
}

test('Mirror uses the clicked split edge @localRenderer @web', async ({
  page,
  homePage,
  scene,
  editor,
  toolbar,
  modelingDialog,
}) => {
  const axisIds: string[] = []
  page.on('websocket', (socket) => {
    if (!new URL(socket.url()).pathname.endsWith('/ws/modeling/commands'))
      return
    socket.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string') return
      const request = JSON.parse(payload)
      for (const { cmd } of request.requests ?? [request]) {
        const id = cmd?.across?.edge?.id
        if (cmd?.type === 'entity_mirror_across' && typeof id === 'string') {
          axisIds.push(id)
        }
      }
    })
  })
  const code = `${splitFace}
mirrorSketch = sketch(on = XY) {
  outline = circle(start = [var 47mm, var 10mm], center = [var 45mm, var 10mm])
}
mirrorRegion = region(segments = [mirrorSketch.outline])
mirrorTarget = extrude(mirrorRegion, length = 4mm)
hide(mirrorSketch)
`
  await page.setBodyDimensions({ width: 1200, height: 800 })
  await homePage.goToModelingScene()
  await scene.settled()
  await scene.waitForExecutionDoneAfter(() => editor.replaceCode('', code))
  await scene.moveCameraTo({ x: -20, y: -35, z: 66 }, { x: 14, y: 12, z: 22 })

  const edge = await findLeftEdge(page, 30)
  if (!edge) throw new Error('Could not find the front-left edge')
  await toolbar.selectTransform('mirror3d')
  await modelingDialog.selection('Bodies').click()
  await editor.selectText('mirrorTarget = extrude(')
  await editor.closePane()
  await modelingDialog.selection('Across').click()
  const [click] = await scene.findEntity('edge', edge)
  await click()
  await modelingDialog.submit()
  await scene.settled()
  await editor.expectEditor.toContain('mirror3d(mirrorTarget,', {
    shouldNormalise: true,
  })
  await editor.expectEditor.toContain('across = edgesOf(')
  await editor.expectEditor.toContain('expectCount = 1')
  await editor.openPane()
  await expect(page.locator('.cm-lint-marker-error')).toHaveCount(0)
  await expect.poll(() => axisIds).toEqual([edge])
})

const holeFaceCenters = (page: Page) =>
  page.evaluate(async () => {
    const manager = document.querySelector('[data-testid="stream"]')
      ?.playwrightModeling?.behavior.presentation.value?.playwrightModel
    if (!manager) throw new Error('No active modeling view')
    const value = manager.variables.hole001
    const solid = value?.type === 'HomArray' ? value.value[0] : value
    if (solid?.type !== 'Solid') throw new Error('Hole did not return a solid')
    const engine = manager.engineCommandManager
    const reply = await engine.sendSceneCommand({
      type: 'modeling_cmd_req',
      cmd_id: crypto.randomUUID(),
      cmd: { type: 'entity_get_all_child_uuids', entity_id: solid.value.id },
    })
    const response = Array.isArray(reply) ? reply[0] : reply
    const command =
      response && 'resp' in response && response.resp.type === 'modeling'
        ? response.resp.data.modeling_response
        : undefined
    if (command?.type !== 'entity_get_all_child_uuids')
      throw new Error('Could not query the hole solid')
    const faceIds = command.data.entity_ids
    const centers = []
    for (const id of faceIds) {
      const result = await engine.sendSceneCommand({
        type: 'modeling_cmd_req',
        cmd_id: crypto.randomUUID(),
        cmd: { type: 'face_get_center', object_id: id },
      })
      const response = Array.isArray(result) ? result[0] : result
      const command =
        response && 'resp' in response && response.resp.type === 'modeling'
          ? response.resp.data.modeling_response
          : undefined
      if (command?.type === 'face_get_center')
        centers.push({ id, ...command.data.pos })
    }
    return centers
  })

for (const operation of ['Hole', 'Offset Plane'] as const) {
  test(`${operation} uses the clicked split cap @localRenderer @web`, async ({
    page,
    homePage,
    scene,
    editor,
    toolbar,
    modelingDialog,
  }) => {
    const supportIds: string[] = []
    const planeHeights: number[] = []
    page.on('websocket', (socket) => {
      if (!new URL(socket.url()).pathname.endsWith('/ws/modeling/commands'))
        return
      socket.on('framesent', ({ payload }) => {
        if (typeof payload !== 'string') return
        const request = JSON.parse(payload)
        for (const { cmd } of request.requests ?? [request]) {
          if (cmd?.type === 'face_is_planar') supportIds.push(cmd.object_id)
          if (cmd?.type === 'make_plane') planeHeights.push(cmd.origin.z)
        }
      })
    })
    await page.setBodyDimensions({ width: 1200, height: 800 })
    await homePage.goToModelingScene()
    await scene.settled()
    await scene.waitForExecutionDoneAfter(() =>
      editor.replaceCode('', splitFace)
    )
    await editor.closePane()
    await scene.moveCameraTo({ x: -20, y: -35, z: 66 }, { x: 14, y: 12, z: 22 })

    const drilling = operation === 'Hole'
    const center = { x: 6, y: 15, z: 30 }
    const face = await findFaceAt(page, center)
    if (!face) throw new Error('Could not find the front-left top face')
    if (drilling) {
      await toolbar.holeButton.click()
      await modelingDialog.selection('Face').click()
    } else {
      await toolbar.offsetPlaneButton.click()
      await modelingDialog.selection('Plane').click()
    }
    const [click] = await scene.findEntity('bodyFace', face)
    await click()
    await toolbar.expectSelection('1 face')
    if (drilling) {
      await modelingDialog.fillInput('cut at', '[6mm, 6mm]')
      await modelingDialog.fillInput('blind diameter', '4mm')
      await modelingDialog.options('hole body').selectOption({ label: 'Blind' })
      await modelingDialog
        .options('hole type')
        .selectOption({ label: 'Simple' })
      await modelingDialog
        .options('hole bottom')
        .selectOption({ label: 'Flat' })
    } else {
      await modelingDialog.fillInput('offset', '5mm')
    }
    supportIds.length = 0
    planeHeights.length = 0
    await modelingDialog.submit()
    await scene.settled()

    await editor.expectEditor.toContain(
      drilling ? 'hole::hole(' : 'offsetPlane(planeOf(',
      {
        shouldNormalise: true,
      }
    )
    await editor.expectEditor.toContain('face = adjacentFaces(')
    await editor.expectEditor.toContain('expectCount = 1')
    await expect.poll(() => [...new Set(supportIds)]).toEqual([face])
    if (drilling) {
      const centers = await holeFaceCenters(page)
      expect(centers).toContainEqual(
        expect.objectContaining({ z: expect.closeTo(28, 1) })
      )
    } else {
      expect(planeHeights).toContain(35)
    }

    supportIds.length = 0
    planeHeights.length = 0
    await scene.waitForExecutionDoneAfter(() =>
      editor.replaceCodeByTyping('length = 30mm', 'length = 31mm')
    )
    await scene.settled()
    await expect
      .poll(async () => {
        if (drilling) {
          const centers = await holeFaceCenters(page)
          return centers.some(
            ({ id, x, y, z }) =>
              supportIds.includes(id) &&
              Math.hypot(x - center.x, y - center.y, z - 31) < 0.5
          )
        }
        const rebuilt = await findFaceAt(page, { ...center, z: 31 })
        return rebuilt && supportIds.includes(rebuilt)
      })
      .toBe(true)
    if (drilling) {
      const centers = await holeFaceCenters(page)
      expect(centers).toContainEqual(
        expect.objectContaining({ z: expect.closeTo(29, 1) })
      )
    } else {
      expect(planeHeights).toContain(36)
    }
  })
}

for (const command of ['GDT Datum', 'GDT Straightness'] as const) {
  test(`${command} sends the exact split-geometry target @localRenderer @web`, async ({
    page,
    homePage,
    scene,
    editor,
    toolbar,
    cmdBar,
    modelingDialog,
  }) => {
    const targets = trackAnnotationTargets(page)
    await page.setBodyDimensions({ width: 1200, height: 800 })
    await homePage.goToModelingScene()
    await scene.settled()
    await scene.waitForExecutionDoneAfter(() =>
      editor.replaceCode('', splitFace)
    )
    await editor.closePane()
    await scene.moveCameraTo({ x: -20, y: -35, z: 66 }, { x: 14, y: 12, z: 22 })

    const isDatum = command === 'GDT Datum'
    const faceCenter = { x: 6, y: 15, z: 30 }
    const selected = isDatum
      ? await findFaceAt(page, faceCenter)
      : await findLeftEdge(page, 30)
    if (!selected) throw new Error('Could not find the split target')
    const [click] = await scene.findEntity(
      isDatum ? 'bodyFace' : 'edge',
      selected
    )
    await click()
    await toolbar.expectSelection(isDatum ? '1 face' : '1 edge')
    await cmdBar.openCmdBar()
    await page.getByPlaceholder('Search commands').fill(command)
    await page.keyboard.press('Enter')
    if (!isDatum) await modelingDialog.fillInput('tolerance', '0.05mm')
    await modelingDialog.submit()
    await scene.settled()

    await editor.expectEditor.toContain(
      isDatum ? 'face = adjacentFaces(' : 'edges = [edgesOf(',
      { shouldNormalise: true }
    )
    await editor.expectEditor.toContain('expectCount = 1')
    await expect.poll(() => targets).toEqual([selected])

    targets.length = 0
    await scene.waitForExecutionDoneAfter(() =>
      editor.replaceCodeByTyping('length = 30mm', 'length = 31mm')
    )
    await scene.settled()
    const rebuilt = isDatum
      ? await findFaceAt(page, { ...faceCenter, z: 31 })
      : await findLeftEdge(page, 31)
    expect(rebuilt).toBeDefined()
    await expect.poll(() => targets).toEqual([rebuilt])
  })
}

for (const command of ['Shell', 'Delete Face'] as const) {
  test(`${command} sends only the picked face UUIDs @localRenderer @web`, async ({
    page,
    homePage,
    scene,
    editor,
    toolbar,
    modelingDialog,
  }) => {
    const shelling = command === 'Shell'
    const code = shelling
      ? `${splitFace.split('notchSketch =')[0]}hide(squareSketch)`
      : `@settings(kclVersion = 3.0, defaultLengthUnit = mm, experimentalFeatures = allow)
round = sketch(on = XY) {
  outer = circle(start = [var 25mm, var 15mm], center = [var 15mm, var 15mm])
}
cube = extrude(region(segments = [round.outer]), length = 30mm, tag = $roundExtrude)
hide(round)
`
    const faceBatches: string[][] = []
    page.on('websocket', (socket) => {
      if (!new URL(socket.url()).pathname.endsWith('/ws/modeling/commands'))
        return
      socket.on('framesent', ({ payload }) => {
        if (typeof payload !== 'string') return
        const request = JSON.parse(payload)
        for (const { cmd } of request.requests ?? [request]) {
          if (shelling && cmd?.type === 'solid3d_shell_face') {
            faceBatches.push(cmd.face_ids)
          }
          if (!shelling && cmd?.type === 'entity_delete_children') {
            faceBatches.push(cmd.child_entity_ids)
          }
        }
      })
    })
    await page.setBodyDimensions({ width: 1200, height: 800 })
    await homePage.goToModelingScene()
    await scene.settled()
    await scene.waitForExecutionDoneAfter(() => editor.replaceCode('', code))
    await editor.closePane()
    await scene.moveCameraTo({ x: -20, y: -35, z: 66 }, { x: 14, y: 12, z: 22 })

    const cap = await findFaceAt(page, { x: 15, y: 15, z: 30 })
    if (!cap) throw new Error('Could not find the cap')
    if (shelling) {
      await toolbar.shellButton.click()
    } else {
      await toolbar.selectSurface('delete-face')
    }
    await modelingDialog.selection('Faces').click()
    const [clickCap] = await scene.findEntity('bodyFace', cap)
    await clickCap()
    await toolbar.expectSelection('1 face')
    const pickedFaces = [cap]
    if (shelling) {
      const wall = await findFaceAt(page, { x: 15, y: 0, z: 15 })
      if (!wall) throw new Error('Could not find the front wall')
      const [clickWall] = await scene.findEntity('bodyFace', wall)
      await page.keyboard.down('Shift')
      await clickWall()
      await toolbar.expectSelection('2 faces')
      await page.keyboard.up('Shift')
      pickedFaces.push(wall)
    }
    if (shelling) await modelingDialog.fillInput('thickness', '2mm')
    await modelingDialog.submit()

    await editor.expectEditor.toContain(
      shelling ? 'shell(cube,' : 'deleteFace(cube,',
      { shouldNormalise: true }
    )
    await editor.expectEditor.toContain('capsOf(cube,', {
      shouldNormalise: true,
    })
    if (shelling) {
      await editor.expectEditor.toContain('wallsOf(cube,', {
        shouldNormalise: true,
      })
    }
    await expect
      .poll(() => faceBatches.at(-1)?.slice().sort())
      .toEqual(pickedFaces.sort())
  })
}

test('Blend passes the exact selected sheet boundaries @localRenderer @web', async ({
  page,
  homePage,
  scene,
  editor,
  toolbar,
  modelingDialog,
}) => {
  const code = `@settings(kclVersion = 3.0, defaultLengthUnit = mm, experimentalFeatures = allow)
paths = sketch(on = XY) {
  near = line(start = [var 0mm, var 0mm], end = [var 20mm, var 0mm])
  far = line(start = [var 0mm, var 12mm], end = [var 20mm, var 12mm])
}
nearSheet = extrude(paths.near, length = 12mm, bodyType = SURFACE)
farSheet = extrude(paths.far, length = 12mm, bodyType = SURFACE)
hide(paths)
`
  const targets: string[][] = []
  page.on('websocket', (socket) => {
    if (!new URL(socket.url()).pathname.endsWith('/ws/modeling/commands'))
      return
    socket.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string') return
      const request = JSON.parse(payload)
      for (const { cmd } of request.requests ?? [request]) {
        if (cmd?.type === 'surface_blend') {
          targets.push(
            cmd.surfaces.flatMap((surface: { edges: { edge_id: string }[] }) =>
              surface.edges.map(({ edge_id }) => edge_id)
            )
          )
        }
      }
    })
  })
  await page.setBodyDimensions({ width: 1200, height: 800 })
  await homePage.goToModelingScene()
  await scene.settled()
  await scene.waitForExecutionDoneAfter(() => editor.replaceCode('', code))
  await editor.closePane()
  await scene.moveCameraTo({ x: 10, y: -12, z: 65 }, { x: 10, y: 6, z: 11 })

  const near = await findLeftEdge(page, 12, 20, 0)
  const far = await findLeftEdge(page, 12, 20, 12)
  if (!near || !far) throw new Error('Could not find both sheet boundaries')
  await toolbar.selectSurface('blend-surface')
  await modelingDialog.selection('Edges').click()
  const [clickNear] = await scene.findEntity('edge', near)
  await clickNear()
  await toolbar.expectSelection('1 edge')
  const [clickFar] = await scene.findEntity('edge', far)
  await page.keyboard.down('Shift')
  await clickFar()
  await toolbar.expectSelection('2 edges')
  await page.keyboard.up('Shift')
  await modelingDialog.submit()
  await scene.settled()
  await editor.expectEditor.toContain('getBoundedEdge(nearSheet,', {
    shouldNormalise: true,
  })
  await editor.expectEditor.toContain('getBoundedEdge(farSheet,', {
    shouldNormalise: true,
  })
  await editor.expectEditor.toContain('edgesOf(boundaryOf =', {
    shouldNormalise: true,
  })
  await expect.poll(() => targets.at(-1)).toEqual([near, far])
})

test('Sweep uses the clicked split cap as its profile @localRenderer @web', async ({
  page,
  homePage,
  scene,
  editor,
  toolbar,
  modelingDialog,
}) => {
  const profileIds: string[] = []
  page.on('websocket', (socket) => {
    if (!new URL(socket.url()).pathname.endsWith('/ws/modeling/commands'))
      return
    socket.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string') return
      const request = JSON.parse(payload)
      for (const { cmd } of request.requests ?? [request]) {
        if (cmd?.type === 'sweep') profileIds.push(cmd.target)
      }
    })
  })
  const code = `${splitFace}
rail = sketch(on = XZ) {
  rise = line(start = [var 6mm, var 30mm], end = [var 6mm, var 42mm])
}
`
  await page.setBodyDimensions({ width: 1200, height: 800 })
  await homePage.goToModelingScene()
  await scene.settled()
  await scene.waitForExecutionDoneAfter(() => editor.replaceCode('', code))
  await editor.closePane()
  await scene.moveCameraTo({ x: -20, y: -35, z: 66 }, { x: 14, y: 12, z: 22 })

  const cap = await findFaceAt(page, { x: 6, y: 15, z: 30 })
  if (!cap) throw new Error('Could not find the left cap fragment')
  await toolbar.sweepButton.click()
  await modelingDialog.selection('Profiles').click()
  const [click] = await scene.findEntity('bodyFace', cap)
  await click()
  await toolbar.expectSelection('1 face')
  await modelingDialog.selection('Path').click()
  await editor.openPane()
  await editor.selectText('rise = line(')
  await modelingDialog.submit()
  await scene.settled()

  await editor.expectEditor.toContain('sweep(adjacentFaces(', {
    shouldNormalise: true,
  })
  await editor.expectEditor.toContain('expectCount = 1')
  await expect.poll(() => profileIds.at(-1)).toBe(cap)
  await expect
    .poll(() => findFaceAt(page, { x: 6, y: 15, z: 42 }))
    .toBeDefined()
})
