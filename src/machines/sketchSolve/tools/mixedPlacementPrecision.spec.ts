import type defaultPrecision from '@rust/kcl-lib/src/frontend/coordinatePrecision.json'
import { buildTheWorldAndConnectToEngine } from '@src/unitTestUtils'
import {
  machine as circleTool,
  showingRadiusPreview,
} from '@src/machines/sketchSolve/tools/circleToolDiagram'
import { machine as threePointArcTool } from '@src/machines/sketchSolve/tools/threePointArcToolDiagram'
import { createMockSceneInfra } from '@src/machines/sketchSolve/tools/sketchToolTestUtils'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createActor, waitFor } from 'xstate'

vi.mock(
  '@rust/kcl-lib/src/frontend/coordinatePrecision.json',
  async (importOriginal) => {
    const { default: precision } = await importOriginal<{
      default: typeof defaultPrecision
    }>()
    return { default: { ...precision, gridSnap: 2, freehand: 1 } }
  }
)

async function newSketch() {
  const world = await buildTheWorldAndConnectToEngine({
    webrtc: false,
    geometryOnly: true,
  })
  onTestFinished(world.dispose)
  const { rustContext, kclManager } = world
  const { sketchId } = await rustContext.newSketch(0, 0, 0, {
    on: { default: 'xy' },
  })
  return {
    sketchId,
    rustContext,
    kclManager,
    sceneInfra: createMockSceneInfra(),
  }
}

it.each(['center', 'rim'])(
  'keeps the snapped circle %s and rounds the freehand click in saved KCL',
  async (snapped) => {
    const input = await newSketch()
    const actor = createActor(circleTool, { input }).start()
    onTestFinished(() => {
      actor.stop()
    })
    const snappedCenter = snapped === 'center'
    actor.send({
      type: 'add point',
      clickNumber: 1,
      data: [snappedCenter ? 1.25 : 3.246, 0],
      snapTarget: snappedCenter ? { type: 'grid' } : undefined,
    })
    await waitFor(actor, (state) => state.matches(showingRadiusPreview))
    actor.send({
      type: 'add point',
      clickNumber: 2,
      data: [snappedCenter ? 3.246 : 1.25, 0],
      snapTarget: snappedCenter ? undefined : { type: 'grid' },
    })
    await waitFor(actor, (state) => state.matches('ready for center click'))
    const { kclSource } = await input.rustContext.sketchExecuteMock(
      0,
      input.sketchId
    )
    expect(kclSource.text).toContain(
      `center = [var ${snappedCenter ? 1.25 : 3.2}mm, var 0mm]`
    )
    expect(kclSource.text).toContain(
      `start = [var ${snappedCenter ? 3.2 : 1.25}mm, var 0mm]`
    )
  }
)

it('keeps the first snapped arc endpoint when the last click is freehand', async () => {
  const input = await newSketch()
  const actor = createActor(threePointArcTool, { input }).start()
  onTestFinished(() => {
    actor.stop()
  })
  actor.send({
    type: 'add point',
    clickNumber: 1,
    data: [1.24, 0],
    snapTarget: { type: 'grid' },
  })
  await waitFor(actor, (state) => state.matches('ready for second point click'))
  actor.send({
    type: 'add point',
    clickNumber: 2,
    data: [2.27, 1.03],
    snapTarget: { type: 'grid' },
  })
  await waitFor(actor, (state) => state.matches('Animating arc'))
  actor.send({ type: 'add point', clickNumber: 3, data: [3.304, 0] })
  await waitFor(actor, (state) => state.matches('ready for first point click'))
  const { kclSource } = await input.rustContext.sketchExecuteMock(
    0,
    input.sketchId
  )
  expect(kclSource.text).toContain('start = [var 1.24mm, var 0mm]')
  expect(kclSource.text).toContain('end = [var 3.3mm, var 0mm]')
})
