import { driveTool } from '@src/lib/kcl/sketch/driveTool.testUtils'
import { SKETCH_SOLVE_GROUP } from '@src/clientSideScene/sceneUtils'

import {
  createControlPointSplineApiObject,
  createMockSceneInfra,
  createMockRustContext,
  createPointApiObject,
  createSceneGraphDelta,
} from '@src/machines/sketchSolve/tools/sketchToolTestUtils'

import { spline } from '@src/lib/kcl/sketch/spline'
import type { PickStage } from '@src/lib/kcl/sketch/workflow'
import { Group } from 'three'
import { expect, it, vi } from 'vitest'
function createSketchApiObject(id: number) {
  return {
    id,
    kind: {
      type: 'Sketch' as const,
      args: { on: { default: 'xy' } },
      plane: 0,
      segments: [],
      constraints: [],
    },
    label: '',
    comments: '',
    artifact_id: '0',
    source: { type: 'Simple' as const, range: [0, 0, 0], node_path: null },
  }
}

function createSplineSceneGraphDeltaAtPositions({
  pointIds,
  positions,
  splineId = 4,
}: {
  pointIds: [number, number, number] | [number, number, number, number]
  positions: Array<[number, number]>
  splineId?: number
}) {
  const points = pointIds.map((id, index) =>
    createPointApiObject({
      id,
      x: positions[index]?.[0] ?? 0,
      y: positions[index]?.[1] ?? 0,
    })
  )
  const spline = createControlPointSplineApiObject({
    id: splineId,
    controls: pointIds,
  })
  return createSceneGraphDelta(
    [createSketchApiObject(0) as any, ...points, spline],
    [0, ...pointIds, splineId]
  )
}

function setup() {
  const sceneInfra = createMockSceneInfra()
  const group = new Group()
  group.name = SKETCH_SOLVE_GROUP
  vi.spyOn(sceneInfra.scene, 'getObjectByName').mockReturnValue(group)
  const rustContext = createMockRustContext()
  const pick = vi.fn<(stage: PickStage) => void>()
  const host = {
    sceneInfra,
    rustContext,
    fileSettings: {},
    sketchId: 0,
    pick,
    signal: new AbortController().signal,
    report: vi.fn(),
    publish: vi.fn(),
    draft: vi.fn(),
    deleteDraft: vi.fn(),
    clearDraft: vi.fn(),
  }
  const steps = driveTool(spline, host)
  const initial = {
    kclSource: { text: 'three' },
    sceneGraphDelta: createSplineSceneGraphDeltaAtPositions({
      pointIds: [1, 2, 3],
      positions: [
        [0, 0],
        [10, 10],
        [20, 0],
      ],
    }),
  }
  vi.spyOn(rustContext, 'addSegment').mockResolvedValue(initial)
  vi.spyOn(rustContext, 'editSegments').mockResolvedValue(initial)
  const first = async () => {
    await steps.next()
    await steps.next({ type: 'add point', data: [0, 0] })
  }
  const draft = async () => {
    await first()
    await steps.next({ type: 'add point', data: [10, 10] })
    expect(vi.spyOn(rustContext, 'addSegment')).not.toHaveBeenCalled()
    await steps.next({ type: 'pointer moved', data: [20, 0] })
    expect(host.publish).toHaveBeenLastCalledWith(initial, false)
  }
  return { first, draft, group, host, rustContext, pick, steps, initial }
}

it('reuses and releases the guide without inserting geometry', async () => {
  const { first, group, rustContext, pick, steps } = setup()
  await first()
  const stage = pick.mock.lastCall?.[0]
  if (stage?.kind !== 'preview') return expect.fail()
  await stage.move([5, 5])
  const line = group.children[0]
  await stage.move([8, 6])
  expect(group.children).toHaveLength(1)
  expect(group.children[0]).toBe(line)
  await steps.next({ type: 'escape' })
  expect(group.children).toHaveLength(0)
  expect(vi.spyOn(rustContext, 'addSegment')).not.toHaveBeenCalled()
  expect((await steps.next({ type: 'escape' })).done).toBe(true)
})

it('discards an unconfirmed first spline on unequip', async () => {
  const { draft, rustContext, steps, initial, host } = setup()
  vi.spyOn(rustContext, 'deleteObjects').mockResolvedValue(initial)
  await draft()
  expect((await steps.next({ type: 'unequip' })).done).toBe(true)
  expect(vi.spyOn(rustContext, 'deleteObjects')).toHaveBeenCalledWith(
    0,
    0,
    [],
    [4],
    expect.anything(),
    false
  )
  expect(host.clearDraft).toHaveBeenCalledOnce()
})

it('appends on movement, follows rebuilt IDs and removes just the pending control on Escape', async () => {
  const { draft, rustContext, steps, initial, host, pick } = setup()
  await draft()
  await steps.next({ type: 'add point', data: [20, 0] })
  expect(host.publish).toHaveBeenLastCalledWith(initial, true)
  expect(vi.spyOn(rustContext, 'editSegments')).toHaveBeenCalledTimes(1)
  expect(host.clearDraft).not.toHaveBeenCalled()
  const appended = {
    kclSource: { text: 'four' },
    sceneGraphDelta: createSplineSceneGraphDeltaAtPositions({
      pointIds: [5, 6, 7, 8],
      splineId: 9,
      positions: [
        [0, 0],
        [10, 11],
        [21, 0],
        [35, 10],
      ],
    }),
  }
  vi.spyOn(rustContext, 'editSegments').mockResolvedValueOnce(appended)
  await steps.next({ type: 'pointer moved', data: [30, 10] })
  expect(pick.mock.lastCall?.[0]).toMatchObject({
    kind: 'preview',
    exclude: [6, 7, 8],
  })
  await steps.next({ type: 'escape' })
  const edit = vi.spyOn(rustContext, 'editSegments').mock.lastCall?.[2][0]
  expect(edit?.id).toBe(9)
  expect(edit?.ctor).toMatchObject({
    type: 'ControlPointSpline',
    points: [{}, {}, { x: { value: 21 } }],
  })
  expect(host.clearDraft).toHaveBeenCalledOnce()
  expect(pick.mock.lastCall?.[0].kind).toBe('point')
})

it('closes with a coincident constraint on the first control', async () => {
  const { draft, steps, host, pick, rustContext, initial } = setup()
  await draft()
  vi.spyOn(rustContext, 'addConstraint').mockResolvedValue(initial)
  await steps.next({
    type: 'add point',
    data: [0, 0],
    snapTarget: { type: 'point', id: 1 },
  })
  expect(vi.spyOn(rustContext, 'addConstraint')).toHaveBeenCalledWith(
    0,
    0,
    { type: 'Coincident', segments: [3, 1] },
    expect.anything(),
    true
  )
  expect(pick.mock.lastCall?.[0].kind).toBe('point')
  expect(host.clearDraft).toHaveBeenCalledOnce()
})
