import type { ApiObject } from '@rust/kcl-lib/bindings/FrontendApi'
import type { SketchSolveSelectionId } from '@src/machines/sketchSolve/sketchSolveSelection'
import {
  createArcApiObject,
  createLineApiObject,
  createMockRustContext,
  createMockSceneInfra,
  createPointApiObject,
  createSceneGraphDelta,
} from '@src/machines/sketchSolve/tools/sketchToolTestUtils'
import { describe, expect, it, vi } from 'vitest'

import type { ConstraintToolName } from '@src/machines/sketchSolve/tools/constraintToolModel'
import {
  constraintTools,
  runConstraint,
  type SelectionInput,
} from '@src/lib/kcl/sketch/constraints'
import { startSketchTool } from '@src/lib/kcl/sketch/workflow'
import { scenePicks } from '@src/lib/kcl/sketch/scenePicks'
function createHarness({
  tool,
  selectedIds = [],
  objects = [],
  live = false,
}: {
  tool: ConstraintToolName
  selectedIds?: SketchSolveSelectionId[]
  objects?: ApiObject[]
  live?: boolean
}) {
  const sceneInfra = createMockSceneInfra(),
    rustContext = createMockRustContext()
  const events: unknown[] = []
  const initialObjects = createSceneGraphDelta(objects).new_graph.objects
  const selection = {
    initialSelectionIds: selectedIds,
    initialObjects,
    keepSelection: false,
    initialSelectionCoordinates: {},
    read: () => ({ objects: initialObjects, selectedIds, sketchId: 0 }),
    hover: vi.fn(),
    update: (data: { selectedIds?: SketchSolveSelectionId[] }) => {
      events.push({ type: 'update selected ids', data })
      if (data.selectedIds) selectedIds = data.selectedIds
    },
  }
  const host = {
    sceneInfra,
    rustContext,
    sketchId: 0,
    fileSettings: {},
    report: vi.fn(),
    draft: vi.fn(),
    deleteDraft: vi.fn(),
    clearDraft: vi.fn(),
    selection,
    publish: vi.fn(),
  }
  const done = vi.fn()
  let send: (input: SelectionInput) => void
  const session = startSketchTool(
    live
      ? constraintTools.find((t) => t.id === tool)!
      : {
          id: tool,
          command: { id: tool, displayName: tool, description: '' },
          run: runConstraint(tool, (_scene, _selection, dispatch) => {
            send = dispatch
            return () => {}
          }),
        },
    host,
    scenePicks(host, {}),
    done
  )
  return {
    events,
    session,
    host,
    rustContext,
    done,
    send: (event: SelectionInput) => send(event),
    selected: () => selectedIds,
  }
}

describe('constraint workflows', () => {
  it('normalizes the inherited selection when a tool is equipped', async () => {
    const point1 = createPointApiObject({ id: 1 })
    const dimension = {
      id: 3,
      kind: {
        type: 'Constraint',
        constraint: {
          type: 'Distance',
          segments: [1, 2],
          distance: { value: 5, units: 'Mm' },
          source: { expr: '5', is_literal: true },
        },
      },
      label: '',
      comments: '',
      artifact_id: '0',
      source: { type: 'Simple', range: [0, 0, 0], node_path: null },
    } satisfies ApiObject
    const { selected, events } = createHarness({
      tool: 'horizontalConstraintTool',
      selectedIds: [1, 3],
      objects: [point1, dimension],
    })

    await vi.waitFor(() => expect(selected()).toEqual([1]))

    expect(events).toContainEqual({
      type: 'update selected ids',
      data: {
        selectedIds: [1],
        duringAreaSelectIds: [],
        replaceExistingSelection: true,
      },
    })
  })

  it('keeps a partial compatible area selection', async () => {
    const point1 = createPointApiObject({ id: 1 })
    const { selected, send } = createHarness({
      tool: 'horizontalConstraintTool',
      objects: [point1],
    })

    send({
      type: 'commit area selection',
      currentSelectionIds: [],
      candidateSelectionIds: [1],
      objects: createSceneGraphDelta([point1]).new_graph.objects,
      modifierKeepSelection: false,
    })

    await vi.waitFor(() => expect(selected()).toEqual([1]))
  })

  it('applies the full equal-length area selection set', async () => {
    const pointA = createPointApiObject({ id: 1 })
    const pointB = createPointApiObject({ id: 2 })
    const pointC = createPointApiObject({ id: 3 })
    const pointD = createPointApiObject({ id: 4 })
    const pointE = createPointApiObject({ id: 5 })
    const pointF = createPointApiObject({ id: 6 })
    const lineA = createLineApiObject({ id: 10, start: 1, end: 2 })
    const lineB = createLineApiObject({ id: 11, start: 3, end: 4 })
    const lineC = createLineApiObject({ id: 12, start: 5, end: 6 })
    const objects = [
      pointA,
      pointB,
      pointC,
      pointD,
      pointE,
      pointF,
      lineA,
      lineB,
      lineC,
    ]
    const { send, rustContext } = createHarness({
      tool: 'equalLengthConstraintTool',
      objects,
    })
    const addConstraintMock = vi.spyOn(rustContext, 'addConstraint')

    addConstraintMock.mockResolvedValue({
      kclSource: { text: 'next' },
      sceneGraphDelta: createSceneGraphDelta(objects),
      checkpointId: 1,
    })

    send({
      type: 'commit area selection',
      currentSelectionIds: [],
      candidateSelectionIds: [10, 11, 12],
      objects: createSceneGraphDelta(objects).new_graph.objects,
      modifierKeepSelection: false,
    })

    await vi.waitFor(() =>
      expect(addConstraintMock.mock.calls.length > 0).toBe(true)
    )

    expect(addConstraintMock).toHaveBeenCalledWith(
      0,
      0,
      {
        type: 'LinesEqualLength',
        lines: [10, 11, 12],
      },
      expect.anything(),
      true
    )
  })

  it('applies one grouped parallel constraint for an area selection', async () => {
    const pointA = createPointApiObject({ id: 1 })
    const pointB = createPointApiObject({ id: 2 })
    const pointC = createPointApiObject({ id: 3 })
    const pointD = createPointApiObject({ id: 4 })
    const pointE = createPointApiObject({ id: 5 })
    const pointF = createPointApiObject({ id: 6 })
    const lineA = createLineApiObject({ id: 10, start: 1, end: 2 })
    const lineB = createLineApiObject({ id: 11, start: 3, end: 4 })
    const lineC = createLineApiObject({ id: 12, start: 5, end: 6 })
    const objects = [
      pointA,
      pointB,
      pointC,
      pointD,
      pointE,
      pointF,
      lineA,
      lineB,
      lineC,
    ]
    const { send, rustContext } = createHarness({
      tool: 'parallelConstraintTool',
      objects,
    })
    const addConstraintMock = vi.spyOn(rustContext, 'addConstraint')

    addConstraintMock.mockResolvedValue({
      kclSource: { text: 'parallel' },
      sceneGraphDelta: createSceneGraphDelta(objects),
      checkpointId: 1,
    })

    send({
      type: 'commit area selection',
      currentSelectionIds: [],
      candidateSelectionIds: [10, 11, 12],
      objects: createSceneGraphDelta(objects).new_graph.objects,
      modifierKeepSelection: false,
    })

    await vi.waitFor(() =>
      expect(addConstraintMock.mock.calls.length > 0).toBe(true)
    )

    expect(addConstraintMock).toHaveBeenCalledOnce()
    expect(addConstraintMock).toHaveBeenCalledWith(
      0,
      0,
      {
        type: 'Parallel',
        lines: [10, 11, 12],
      },
      expect.anything(),
      true
    )
  })

  it('applies one horizontal constraint per selected line in an area selection', async () => {
    const pointA = createPointApiObject({ id: 1 })
    const pointB = createPointApiObject({ id: 2 })
    const pointC = createPointApiObject({ id: 3 })
    const pointD = createPointApiObject({ id: 4 })
    const lineA = createLineApiObject({ id: 10, start: 1, end: 2 })
    const lineB = createLineApiObject({ id: 11, start: 3, end: 4 })
    const objects = [pointA, pointB, pointC, pointD, lineA, lineB]
    const { send, rustContext } = createHarness({
      tool: 'horizontalConstraintTool',
      objects,
    })
    const addConstraintMock = vi.spyOn(rustContext, 'addConstraint')

    addConstraintMock
      .mockResolvedValueOnce({
        kclSource: { text: 'next-1' },
        sceneGraphDelta: createSceneGraphDelta(objects),
        checkpointId: null,
      })
      .mockResolvedValueOnce({
        kclSource: { text: 'next-2' },
        sceneGraphDelta: createSceneGraphDelta(objects),
        checkpointId: 2,
      })

    send({
      type: 'commit area selection',
      currentSelectionIds: [],
      candidateSelectionIds: [10, 11],
      objects: createSceneGraphDelta(objects).new_graph.objects,
      modifierKeepSelection: false,
    })

    await vi.waitFor(() =>
      expect(addConstraintMock.mock.calls.length === 2).toBe(true)
    )

    expect(addConstraintMock).toHaveBeenNthCalledWith(
      1,
      0,
      0,
      {
        type: 'Horizontal',
        line: 10,
      },
      expect.anything(),
      false
    )
    expect(addConstraintMock).toHaveBeenNthCalledWith(
      2,
      0,
      0,
      {
        type: 'Horizontal',
        line: 11,
      },
      expect.anything(),
      true
    )
  })

  it('applies a fixed constraint for a single clicked point and stays equipped', async () => {
    const point = createPointApiObject({ id: 10, x: 3, y: 4 })
    const objects = [point]
    const { done, send, rustContext } = createHarness({
      tool: 'fixedConstraintTool',
      objects,
    })
    const addConstraintMock = vi.spyOn(rustContext, 'addConstraint')

    addConstraintMock.mockResolvedValue({
      kclSource: { text: 'fixed' },
      sceneGraphDelta: createSceneGraphDelta(objects),
      checkpointId: 3,
    })

    send({
      type: 'click selection',
      currentSelectionIds: [],
      clickedSelectionId: 10,
      objects: createSceneGraphDelta(objects).new_graph.objects,
      modifierKeepSelection: false,
    })

    await vi.waitFor(() =>
      expect(addConstraintMock.mock.calls.length === 1).toBe(true)
    )

    expect(addConstraintMock).toHaveBeenCalledWith(
      0,
      0,
      {
        type: 'Fixed',
        points: [
          {
            point: 10,
            position: {
              x: { value: 3, units: 'Mm' },
              y: { value: 4, units: 'Mm' },
            },
          },
        ],
      },
      expect.anything(),
      true
    )
    expect(done).not.toHaveBeenCalled()
  })

  it('keeps the reusable partial selection while Cmd/Ctrl is held and clears it on release', async () => {
    const pointA = createPointApiObject({ id: 1 })
    const pointB = createPointApiObject({ id: 2 })
    const pointC = createPointApiObject({ id: 3 })
    const pointD = createPointApiObject({ id: 4 })
    const lineA = createLineApiObject({ id: 10, start: 1, end: 2 })
    const lineB = createLineApiObject({ id: 11, start: 3, end: 4 })
    const objects = [pointA, pointB, pointC, pointD, lineA, lineB]
    const { selected, send, rustContext } = createHarness({
      tool: 'parallelConstraintTool',
      objects,
    })
    const addConstraintMock = vi.spyOn(rustContext, 'addConstraint')

    addConstraintMock.mockResolvedValue({
      kclSource: { text: 'parallel' },
      sceneGraphDelta: createSceneGraphDelta(objects),
      checkpointId: 5,
    })

    send({
      type: 'click selection',
      currentSelectionIds: [],
      clickedSelectionId: 10,
      objects: createSceneGraphDelta(objects).new_graph.objects,
      modifierKeepSelection: false,
    })

    await vi.waitFor(() => expect(selected()).toEqual([10]))

    send({
      type: 'click selection',
      currentSelectionIds: [10],
      clickedSelectionId: 11,
      objects: createSceneGraphDelta(objects).new_graph.objects,
      modifierKeepSelection: true,
    })

    await vi.waitFor(() =>
      expect(addConstraintMock.mock.calls.length === 1).toBe(true)
    )
    await vi.waitFor(() => expect(selected()).toEqual([10]))

    send({ type: 'clear modifier-kept selection' })

    await vi.waitFor(() => expect(selected()).toEqual([]))
  })

  it('filters tangent selections through the first valid partial selection path', async () => {
    const center = createPointApiObject({ id: 1 })
    const arcStart = createPointApiObject({ id: 2 })
    const arcEnd = createPointApiObject({ id: 3 })
    const lineStart = createPointApiObject({ id: 4 })
    const lineEnd = createPointApiObject({ id: 5 })
    const otherLineStart = createPointApiObject({ id: 6 })
    const otherLineEnd = createPointApiObject({ id: 7 })
    const arc = createArcApiObject({ id: 10, center: 1, start: 2, end: 3 })
    const line = createLineApiObject({ id: 11, start: 4, end: 5 })
    const otherLine = createLineApiObject({ id: 12, start: 6, end: 7 })
    const objects = [
      center,
      arcStart,
      arcEnd,
      lineStart,
      lineEnd,
      otherLineStart,
      otherLineEnd,
      arc,
      line,
      otherLine,
    ]
    const { selected, send, rustContext } = createHarness({
      tool: 'tangentConstraintTool',
      objects,
    })
    const addConstraintMock = vi.spyOn(rustContext, 'addConstraint')

    addConstraintMock.mockResolvedValue({
      kclSource: { text: 'tangent' },
      sceneGraphDelta: createSceneGraphDelta(objects),
      checkpointId: 4,
    })

    send({
      type: 'click selection',
      currentSelectionIds: [],
      clickedSelectionId: 11,
      objects: createSceneGraphDelta(objects).new_graph.objects,
      modifierKeepSelection: false,
    })

    await vi.waitFor(() => expect(selected()).toEqual([11]))

    send({
      type: 'click selection',
      currentSelectionIds: [11],
      clickedSelectionId: 12,
      objects: createSceneGraphDelta(objects).new_graph.objects,
      modifierKeepSelection: false,
    })

    await vi.waitFor(() => expect(selected()).toEqual([]))

    send({
      type: 'click selection',
      currentSelectionIds: [],
      clickedSelectionId: 11,
      objects: createSceneGraphDelta(objects).new_graph.objects,
      modifierKeepSelection: false,
    })

    await vi.waitFor(() => expect(selected()).toEqual([11]))

    send({
      type: 'click selection',
      currentSelectionIds: [11],
      clickedSelectionId: 10,
      objects: createSceneGraphDelta(objects).new_graph.objects,
      modifierKeepSelection: false,
    })

    await vi.waitFor(() =>
      expect(addConstraintMock.mock.calls.length === 1).toBe(true)
    )

    expect(addConstraintMock).toHaveBeenCalledWith(
      0,
      0,
      {
        type: 'Tangent',
        input: [11, 10],
      },
      expect.anything(),
      true
    )
  })
})

it('applies Fixed through the active scene callbacks and retires stale clicks', async () => {
  const sketch: ApiObject = {
    id: 0,
    kind: {
      type: 'Sketch',
      args: { on: { default: 'xy' } },
      plane: 0,
      segments: [],
      constraints: [],
    },
    label: '',
    comments: '',
    artifact_id: '0',
    source: { type: 'Simple', range: [0, 0, 0], node_path: null },
  }
  const objects = [sketch, createPointApiObject({ id: 1, x: 30, y: 40 })]
  const { host, session, done } = createHarness({
    tool: 'fixedConstraintTool',
    objects,
    live: true,
  })
  const add = vi.spyOn(host.rustContext, 'addConstraint').mockResolvedValue({
    kclSource: { text: 'fixed' },
    sceneGraphDelta: createSceneGraphDelta(objects),
    checkpointId: 3,
  })
  const click = vi.mocked(host.sceneInfra.setCallbacks).mock.lastCall?.[0]
    .onClick as (arg: unknown) => void
  const event = {
    mouseEvent: { which: 1 },
    intersectionPoint: { twoD: { x: 30, y: 40 } },
  }
  click(event)
  await vi.waitFor(() =>
    expect(host.publish).toHaveBeenCalledWith(
      expect.objectContaining({ checkpointId: 3 }),
      true
    )
  )
  session.send({ type: 'escape' })
  await vi.waitFor(() => expect(done).toHaveBeenCalledOnce())
  click(event)
  expect(add).toHaveBeenCalledOnce()
})
