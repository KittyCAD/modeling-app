import { assertParse } from '@src/lang/wasm'
import { enginelessExecutor } from '@src/lib/testHelpers'
import { buildTheWorldAndNoEngineConnection } from '@src/unitTestUtils'
import { expect, test } from 'vitest'

const source = `@settings(kclVersion = 3.0, defaultLengthUnit = mm)
sketch001 = sketch(on = XY) {
  circle1 = circle(start = [var 10mm, var 0mm], center = [var 0mm, var 0mm])
}
region001 = region(segments = [sketch001.circle1])
extrude001 = extrude(region001, length = 30mm)`

test.each([
  [
    'shell selected face',
    'shell001 = shell(extrude001, faces = [faceId(extrude001, index = 1)], thickness = 1mm)',
  ],
  [
    'fillet selected edge',
    'fillet001 = fillet(extrude001, edges = [{ sideFaces = [faceId(extrude001, index = 1), faceId(extrude001, index = 2)] }], radius = 1mm)',
  ],
  [
    'appearance on selected body',
    'appearance001 = appearance(extrude001, color = "#FFFFFF")',
  ],
  [
    'appearance after an earlier color',
    'appearance001 = appearance(extrude001, color = "#00FF00")\nappearance002 = appearance(extrude001, color = "#FFFFFF")',
  ],
])('%s KCL parses and mock executes', async (_name, appended) => {
  const world = await buildTheWorldAndNoEngineConnection()
  const code = `${source}\n${appended}`
  const ast = assertParse(code, world.instance)
  const result = await enginelessExecutor(ast, world.rustContext)
  expect(result.operations).toBeDefined()
  world.engineCommandManager.tearDown({
    route: 'user-requested',
    initiatedBy: 'client',
  })
  world.commandBarActor.stop()
  world.settingsActor.stop()
})

test('two regions from one sketch can be consumed by separate extrusions', async () => {
  const world = await buildTheWorldAndNoEngineConnection()
  const code = `@settings(kclVersion = 3.0, defaultLengthUnit = mm)
sketch001 = sketch(on = XY) {
  circle1 = circle(start = [var 10mm, var 0mm], center = [var 0mm, var 0mm])
}
region001 = region(segments = [sketch001.circle1])
region002 = region(segments = [sketch001.circle1])
extrude001 = extrude(region001, length = 10mm)
extrude002 = extrude(region002, length = 20mm)`
  const ast = assertParse(code, world.instance)
  const result = await enginelessExecutor(ast, world.rustContext)
  expect(result.operations).toBeDefined()
  world.engineCommandManager.tearDown({
    route: 'user-requested',
    initiatedBy: 'client',
  })
  world.commandBarActor.stop()
  world.settingsActor.stop()
})
