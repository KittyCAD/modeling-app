import { machine as lineTool } from '@src/machines/sketchSolve/tools/lineToolDiagram'
import { placedPoint } from '@src/lib/rustContext/sketchWriteSettings'
import { isControlPointSplineSegment } from '@src/machines/sketchSolve/constraints/constraintUtils'
import type defaultPrecision from '@rust/kcl-lib/src/frontend/coordinatePrecision.json'
import {
  showingRadiusPreview as arcRadiusPreview,
  machine as centerArcTool,
} from '@src/machines/sketchSolve/tools/centerArcToolDiagram'
import {
  machine as circleTool,
  showingRadiusPreview,
} from '@src/machines/sketchSolve/tools/circleToolDiagram'
import {
  createDraftRectangle,
  updateDraftRectangleAligned,
} from '@src/machines/sketchSolve/tools/rectUtils'
import { createMockSceneInfra } from '@src/machines/sketchSolve/tools/sketchToolTestUtils'
import { machine as threePointArcTool } from '@src/machines/sketchSolve/tools/threePointArcToolDiagram'
import { buildTheWorldAndConnectToEngine } from '@src/unitTestUtils'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createActor, waitFor } from 'xstate'

vi.mock(
  '@rust/kcl-lib/src/frontend/coordinatePrecision.json',
  async (importOriginal) => {
    const { default: precision } = await importOriginal<{
      default: typeof defaultPrecision
    }>()
    return { default: { ...precision, gridSnap: 3, freehand: 1 } }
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

it('keeps both ends of a snapped joint when continuing a line freehand', async () => {
  const input = await newSketch()
  const actor = createActor(lineTool, { input }).start()
  onTestFinished(() => {
    actor.stop()
  })
  actor.send({ type: 'add point', data: [0, 0] })
  const first = await waitFor(actor, (state) => state.matches('ShowDraftLine'))
  actor.send({
    type: 'add point',
    id: first.context.draftPointId,
    data: [1.125, 2.375],
    snapTarget: { type: 'grid' },
  })
  await waitFor(actor, (state) =>
    state.matches('waiting to start next draft line')
  )
  actor.send({ type: 'start next draft line', data: [3, 4] })
  const next = await waitFor(actor, (state) => state.matches('ShowDraftLine'))
  actor.send({
    type: 'add point',
    id: next.context.draftPointId,
    data: [3.246, 4],
  })
  await waitFor(actor, (state) =>
    state.matches('waiting to start next draft line')
  )
  const { kclSource } = await input.rustContext.sketchExecuteMock(
    0,
    input.sketchId
  )
  expect(kclSource.text).toContain('coincident([line1.end, line2.start])')
  expect(kclSource.text).toContain('end = [var 1.125mm, var 2.375mm]')
  expect(kclSource.text).toContain('start = [var 1.125mm, var 2.375mm]')
  expect(kclSource.text).toContain('end = [var 3.2mm, var 4mm]')
})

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

it('keeps a snapped arc center after two freehand clicks', async () => {
  const input = await newSketch()
  const actor = createActor(centerArcTool, { input }).start()
  onTestFinished(() => {
    actor.stop()
  })
  actor.send({
    type: 'add point',
    clickNumber: 1,
    data: [1.25, 0],
    snapTarget: { type: 'grid' },
  })
  await waitFor(actor, (state) => state.matches(arcRadiusPreview))
  actor.send({ type: 'add point', clickNumber: 2, data: [3.246, 0] })
  await waitFor(actor, (state) => state.matches('Animating arc'))
  actor.send({ type: 'add point', clickNumber: 3, data: [1.25, 2] })
  await waitFor(actor, (state) => state.matches('ready for center click'))
  const { kclSource } = await input.rustContext.sketchExecuteMock(
    0,
    input.sketchId
  )
  expect(kclSource.text).toContain('center = [var 1.25mm, var 0mm]')
  expect(kclSource.text).toContain('start = [var 3.2mm, var 0mm]')
})

it('keeps each rectangle axis at the precision of the click that set it', async () => {
  const input = await newSketch()
  const { draft } = await createDraftRectangle({
    ...input,
    mode: 'corner',
    origin: [1.25, 1.25],
    snapTarget: { type: 'grid' },
  })
  const { kclSource } = await updateDraftRectangleAligned({
    ...input,
    draft,
    mode: 'corner',
    startPoint: [1.25, 1.25],
    currentPoint: [3.246, 4.246],
  })
  expect(kclSource.text).toContain('[var 1.25mm, var 1.25mm]')
  expect(kclSource.text).toContain('[var 3.2mm, var 1.25mm]')
  expect(kclSource.text).toContain('[var 3.2mm, var 4.2mm]')
  expect(kclSource.text).toContain('[var 1.25mm, var 4.2mm]')
})

it('reflects the saved freehand corner about the snapped center', async () => {
  const input = await newSketch()
  const origin: [number, number] = [1.25, 1.25]
  const { draft } = await createDraftRectangle({
    ...input,
    mode: 'center',
    origin,
    snapTarget: { type: 'grid' },
  })
  const { kclSource } = await updateDraftRectangleAligned({
    ...input,
    draft,
    mode: 'center',
    startPoint: origin,
    currentPoint: [3.246, -2.25],
  })
  expect(kclSource.text).toContain('[var 1.25mm, var 1.25mm]')
  expect(kclSource.text).toContain('[var 3.2mm, var -2.3mm]')
  expect(kclSource.text).toContain('[var -0.7mm, var 4.8mm]')
})

it('keeps snapped spline controls when appending a freehand point', async () => {
  const { rustContext, sketchId } = await newSketch()
  const { sceneGraphDelta } = await rustContext.addSegment(
    0,
    sketchId,
    {
      type: 'ControlPointSpline',
      points: [
        placedPoint([1.125, 0], 'Mm', { type: 'grid' }),
        placedPoint([2.246, 2], 'Mm', undefined),
        placedPoint([3, 1], 'Mm', undefined),
      ],
    },
    'control-point-spline',
    {}
  )
  const spline = sceneGraphDelta.new_graph.objects.find(
    isControlPointSplineSegment
  )
  const ctor = spline?.kind.segment.ctor
  if (!spline || ctor?.type !== 'ControlPointSpline')
    throw new Error('Expected a spline')
  const { kclSource } = await rustContext.editSegments(
    0,
    sketchId,
    [
      {
        id: spline.id,
        ctor: {
          ...ctor,
          points: [...ctor.points, placedPoint([4.246, 0], 'Mm', undefined)],
        },
      },
    ],
    {}
  )
  expect(kclSource.text).toContain('[var 1.125mm, var 0mm]')
  expect(kclSource.text).toContain('[var 2.2mm, var 2mm]')
  expect(kclSource.text).toContain('[var 4.2mm, var 0mm]')
})
