import { expect, test } from '@e2e/playwright/zoo-test'

const settings =
  '@settings(kclVersion = 3.0, defaultLengthUnit = mm, experimentalFeatures = allow)'

const producer = `${settings}
export profile = sketch(on = XY) {
  a = line(start = [var 0mm, var 0mm], end = [var 24mm, var 0mm])
  b = line(start = [var 24mm, var 0mm], end = [var 24mm, var 18mm])
  c = line(start = [var 24mm, var 18mm], end = [var 0mm, var 18mm])
  d = line(start = [var 0mm, var 18mm], end = [var 0mm, var 0mm])
  coincident([a.end, b.start])
  coincident([b.end, c.start])
  coincident([c.end, d.start])
  coincident([d.end, a.start])
}
section = region(segments = [profile.a, profile.b, profile.c, profile.d])
export finished = extrude(section, length = 12mm)
`
const consumer = `${settings}
import finished, profile from "part.kcl"
hide(profile)
`

test('Sketch on an imported wall with tag injection off @localRenderer @web', async ({
  folderSetupFn,
  homePage,
  fs,
  page,
  scene,
  toolbar,
  editor,
}) => {
  let partPath = ''
  await folderSetupFn(async (dir) => {
    const project = await fs.join(dir, 'imported-sketch')
    await fs.mkdir(project, { recursive: true })
    const mainPath = await fs.join(project, 'main.kcl')
    partPath = await fs.join(project, 'part.kcl')
    await fs.writeFile(mainPath, new TextEncoder().encode(consumer))
    await fs.writeFile(partPath, new TextEncoder().encode(producer))
  })
  await page.setBodyDimensions({ width: 1200, height: 800 })
  await homePage.openProject('imported-sketch')
  await page.evaluate(() =>
    localStorage.setItem('selectAnything.useAnchors', 'false')
  )
  await scene.settled()
  await editor.closePane()
  await scene.moveCameraTo({ x: 12, y: -65, z: 28 }, { x: 12, y: 0, z: 6 })

  const face = await page.evaluate(async () => {
    const manager = document.querySelector('[data-testid="stream"]')
      ?.playwrightModeling?.behavior.presentation.value?.playwrightModel
    if (!manager) throw new Error('No active modeling view')
    const renderer = manager.sceneInfra.localRenderer
    const faces = await renderer?.getProjectedEntities({
      kind: 'bodyFace',
      visible: true,
    })
    for (const { id } of faces ?? []) {
      const result = await manager.engineCommandManager.sendSceneCommand({
        type: 'modeling_cmd_req',
        cmd_id: crypto.randomUUID(),
        cmd: { type: 'face_get_center', object_id: id },
      })
      if (
        !result ||
        Array.isArray(result) ||
        !('resp' in result) ||
        result.resp.type !== 'modeling'
      )
        continue
      const response = result.resp.data.modeling_response
      if (response.type !== 'face_get_center') continue
      const { x, y, z } = response.data.pos
      if (Math.hypot(x - 12, y, z - 6) < 1e-6) return id
    }
    return null
  })
  if (!face) throw new Error('The imported wall did not resolve')
  await toolbar.startSketchBtn.click()
  const [click] = await scene.findEntity('bodyFace', face)
  await click()
  await editor.expectEditor.toContain('sketch001 = sketch(')
  await expect(toolbar.exitSketchBtn).toBeEnabled()
  const support = await page.evaluate(() => {
    const state = document.querySelector('[data-testid="stream"]')
      ?.playwrightModeling?.behavior.presentation.value?.playwrightModel
      ?.modelingState?.context
    if (state?.sketchSolveId === undefined) return null
    const objects = state.initialSceneGraphDelta.new_graph.objects
    const sketch = objects[state.sketchSolveId]
    return sketch?.kind.type === 'Sketch'
      ? objects[sketch.kind.plane]?.artifact_id
      : null
  })
  expect(support).toBe(face)
  await editor.expectEditor.toContain(
    'on = wallsOf(finished, from = regionIndex(0)'
  )
  expect(new TextDecoder().decode(await fs.readFile(partPath))).toBe(producer)
})
