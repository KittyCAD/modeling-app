import type { ApiObject } from '@rust/kcl-lib/bindings/FrontendApi'
import type { SketchSolveSelectionId } from '@src/machines/sketchSolve/sketchSolveSelection'
import {
  equalLengthConstraintTool,
  fixedConstraintTool,
  horizontalConstraintTool,
  parallelConstraintTool,
  patternTool,
  mirrorConstraintTool,
  tangentConstraintTool,
} from '@src/machines/sketchSolve/tools/constraintToolMachine'
import {
  createArcApiObject,
  createLineApiObject,
  createMockKclManager,
  createMockRustContext,
  createMockSceneInfra,
  createPointApiObject,
  createSceneGraphDelta,
} from '@src/machines/sketchSolve/tools/sketchToolTestUtils'
import { describe, expect, it, vi } from 'vitest'
import { assign, createActor, setup, waitFor } from 'xstate'

type ParentContext = {
  selectedIds: SketchSolveSelectionId[]
  sketchId: number
  sketchExecOutcome: {
    sceneGraphDelta: ReturnType<typeof createSceneGraphDelta>
  }
}

type ParentEvent =
  | {
      type: 'update selected ids'
      data: {
        selectedIds?: SketchSolveSelectionId[]
        duringAreaSelectIds?: number[]
        replaceExistingSelection?: true
      }
    }
  | {
      type: 'update hovered id'
      data: {
        hoveredId: SketchSolveSelectionId | null
      }
    }
  | {
      type: 'update sketch outcome'
      data: {
        sourceDelta: { text: string }
        sceneGraphDelta: ReturnType<typeof createSceneGraphDelta>
        checkpointId: number | null
      }
    }

type ConstraintToolActorLogic = typeof horizontalConstraintTool

function createHarness({
  childMachine,
  selectedIds = [],
  objects = [],
  shiftHeld = false,
}: {
  childMachine: ConstraintToolActorLogic
  selectedIds?: SketchSolveSelectionId[]
  objects?: ApiObject[]
  shiftHeld?: boolean
}) {
  const sceneInfra = createMockSceneInfra()
  const rustContext = createMockRustContext()
  const kclManager = createMockKclManager()
  Object.defineProperty(kclManager, 'isShiftDown', { value: shiftHeld })
  const events: Array<{ type: string; data?: Record<string, unknown> }> = []
  const sceneGraphDelta = createSceneGraphDelta(objects)

  const parentMachine = setup({
    types: {
      context: {} as ParentContext,
      events: {} as ParentEvent,
      input: {},
    },
    actors: {
      childTool: childMachine,
    },
    actions: {
      'record selected ids': assign(({ context, event }) => {
        events.push(event)
        if (event.type !== 'update selected ids') {
          return {}
        }

        return {
          selectedIds: event.data.selectedIds ?? context.selectedIds,
        }
      }),
      'record hovered id': ({ event }) => {
        events.push(event)
      },
      'record sketch outcome': assign(({ event }) => {
        events.push(event)
        if (event.type !== 'update sketch outcome') {
          return {}
        }

        return {
          sketchExecOutcome: {
            sceneGraphDelta: event.data.sceneGraphDelta,
          },
        }
      }),
    },
  }).createMachine({
    context: {
      selectedIds,
      sketchId: 0,
      sketchExecOutcome: {
        sceneGraphDelta,
      },
    },
    initial: 'running',
    on: {
      'update selected ids': {
        actions: 'record selected ids',
      },
      'update hovered id': {
        actions: 'record hovered id',
      },
      'update sketch outcome': {
        actions: 'record sketch outcome',
      },
    },
    states: {
      running: {
        invoke: {
          id: 'childTool',
          src: 'childTool',
          input: {
            sceneInfra,
            rustContext,
            kclManager,
            sketchId: 0,
            initialSelectionIds: selectedIds,
            initialObjects: sceneGraphDelta.new_graph.objects,
          },
        },
      },
    },
  })

  const actor = createActor(parentMachine, { input: {} }).start()
  const child = actor.getSnapshot().children.childTool
  if (!child) {
    throw new Error('Expected child tool actor to be spawned')
  }

  return {
    actor,
    child,
    sceneInfra,
    rustContext,
    events,
  }
}

describe('constraintToolMachine', () => {
  it('keeps preselected sources while editing count and applies a guide click in one checkpoint', async () => {
    const objects = [
      createPointApiObject({ id: 1 }),
      createLineApiObject({ id: 10, start: 2, end: 3 }),
    ]
    const { actor, child, rustContext, events } = createHarness({
      childMachine: patternTool,
      selectedIds: [1],
      objects,
    })
    try {
      const apply = vi.spyOn(rustContext, 'patternSegments').mockResolvedValue({
        kclSource: { text: 'pattern' },
        sceneGraphDelta: createSceneGraphDelta(objects),
        checkpointId: 7,
      })
      const click = {
        type: 'click selection' as const,
        currentSelectionIds: [1],
        clickedSelectionId: 10,
        objects: createSceneGraphDelta(objects).new_graph.objects,
        modifierKeepSelection: false,
      }
      child.send({ type: 'set pattern count', value: '' })
      expect(apply).not.toHaveBeenCalled()
      expect(actor.getSnapshot().context.selectedIds).toEqual([1])
      child.send({ type: 'set pattern count', value: '5' })
      expect(actor.getSnapshot().context.selectedIds).toEqual([1])
      child.send(click)
      child.send(click)
      await waitFor(
        child,
        (snapshot) =>
          snapshot.matches('active') &&
          events.some((event) => event.type === 'update sketch outcome')
      )
      expect(apply).toHaveBeenCalledExactlyOnceWith(
        0,
        0,
        [1],
        10,
        5,
        expect.anything(),
        true
      )
      expect(vi.spyOn(rustContext, 'addConstraint')).not.toHaveBeenCalled()
      expect(events).toContainEqual(
        expect.objectContaining({
          type: 'update sketch outcome',
          data: expect.objectContaining({ checkpointId: 7 }),
        })
      )
    } finally {
      actor.stop()
    }
  })

  it('starts empty, accumulates Ctrl-click and area sources like Mirror, then applies a guide', async () => {
    const objects = [
      createPointApiObject({ id: 1 }),
      createPointApiObject({ id: 2 }),
      createLineApiObject({ id: 10, start: 3, end: 4 }),
      createLineApiObject({ id: 20, start: 5, end: 6 }),
    ]
    const { actor, child, rustContext } = createHarness({
      childMachine: patternTool,
      selectedIds: [],
      objects,
    })
    try {
      const apply = vi.spyOn(rustContext, 'patternSegments').mockResolvedValue({
        kclSource: { text: 'pattern' },
        sceneGraphDelta: createSceneGraphDelta(objects),
        checkpointId: 7,
      })
      const currentObjects = createSceneGraphDelta(objects).new_graph.objects
      const click = (id: number, keep = false) =>
        child.send({
          type: 'click selection',
          currentSelectionIds: actor.getSnapshot().context.selectedIds,
          clickedSelectionId: id,
          objects: currentObjects,
          modifierKeepSelection: keep,
        })
      click(1)
      click(10, true)
      expect(actor.getSnapshot().context.selectedIds).toEqual([1, 10])
      child.send({
        type: 'commit area selection',
        currentSelectionIds: [1, 10],
        candidateSelectionIds: [2],
        objects: currentObjects,
        modifierKeepSelection: false,
      })
      expect(actor.getSnapshot().context.selectedIds).toEqual([1, 10, 2])
      expect(apply).not.toHaveBeenCalled()
      click(20)
      await waitFor(child, (snapshot) => snapshot.matches('active'))
      expect(apply).toHaveBeenCalledExactlyOnceWith(
        0,
        0,
        [1, 10, 2],
        20,
        3,
        expect.anything(),
        true
      )
      expect(actor.getSnapshot().context.selectedIds).toEqual([])
    } finally {
      actor.stop()
    }
  })

  it('keeps only sources selected when guide application fails', async () => {
    const objects = [
      createPointApiObject({ id: 1 }),
      createLineApiObject({ id: 10, start: 2, end: 3 }),
    ]
    const { actor, child, rustContext } = createHarness({
      childMachine: patternTool,
      selectedIds: [1],
      objects,
    })
    try {
      vi.spyOn(rustContext, 'patternSegments').mockRejectedValue(
        new Error('Cannot create pattern')
      )
      child.send({
        type: 'click selection',
        currentSelectionIds: [1],
        clickedSelectionId: 10,
        objects: createSceneGraphDelta(objects).new_graph.objects,
        modifierKeepSelection: false,
      })
      await waitFor(child, (snapshot) => snapshot.matches('active'))
      expect(actor.getSnapshot().context.selectedIds).toEqual([1])
    } finally {
      actor.stop()
    }
  })

  it.each([
    ['Mirror', mirrorConstraintTool],
    ['Pattern', patternTool],
  ] as const)(
    '%s collects Shift-clicked axis-shaped sources and applies only after release',
    async (name, machine) => {
      const objects = [
        createPointApiObject({ id: 1 }),
        createLineApiObject({ id: 10, start: 2, end: 3 }),
        createLineApiObject({ id: 20, start: 4, end: 5 }),
        createLineApiObject({ id: 30, start: 6, end: 7 }),
      ]
      const { actor, child, rustContext } = createHarness({
        childMachine: machine,
        selectedIds: [],
        objects,
        shiftHeld: true,
      })
      const currentObjects = createSceneGraphDelta(objects).new_graph.objects
      const click = (id: number) =>
        child.send({
          type: 'click selection',
          currentSelectionIds: actor.getSnapshot().context.selectedIds,
          clickedSelectionId: id,
          objects: currentObjects,
          modifierKeepSelection: false,
        })
      try {
        const apply =
          name === 'Mirror'
            ? vi.spyOn(rustContext, 'mirrorSegments')
            : vi.spyOn(rustContext, 'patternSegments')
        apply.mockResolvedValue({
          kclSource: { text: 'created' },
          sceneGraphDelta: createSceneGraphDelta(objects),
          checkpointId: 9,
        })
        expect(child.getSnapshot().context.shiftHeld).toBe(true)
        click(1)
        click(10)
        expect(actor.getSnapshot().context.selectedIds).toEqual([1, 10])
        expect(apply).not.toHaveBeenCalled()
        window.dispatchEvent(
          new KeyboardEvent('keyup', { key: 'Shift', shiftKey: false })
        )
        expect(child.getSnapshot().context.shiftHeld).toBe(false)
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Shift', shiftKey: true })
        )
        click(20)
        expect(actor.getSnapshot().context.selectedIds).toEqual([1, 10, 20])
        expect(apply).not.toHaveBeenCalled()
        window.dispatchEvent(
          new KeyboardEvent('keyup', { key: 'Shift', shiftKey: false })
        )
        click(30)
        await waitFor(child, (snapshot) => snapshot.matches('active'))
        expect(apply).toHaveBeenCalledOnce()
        expect(apply.mock.calls[0]?.slice(0, 4)).toEqual([
          0,
          0,
          [1, 10, 20],
          30,
        ])
      } finally {
        actor.stop()
      }
    }
  )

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
    const { actor, events } = createHarness({
      childMachine: horizontalConstraintTool,
      selectedIds: [1, 3],
      objects: [point1, dimension],
    })

    await waitFor(
      actor,
      (snapshot) =>
        JSON.stringify(snapshot.context.selectedIds) === JSON.stringify([1])
    )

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
    const { actor, child } = createHarness({
      childMachine: horizontalConstraintTool,
      objects: [point1],
    })

    child.send({
      type: 'commit area selection',
      currentSelectionIds: [],
      candidateSelectionIds: [1],
      objects: createSceneGraphDelta([point1]).new_graph.objects,
      modifierKeepSelection: false,
    })

    await waitFor(
      actor,
      (snapshot) =>
        JSON.stringify(snapshot.context.selectedIds) === JSON.stringify([1])
    )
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
    const { child, rustContext } = createHarness({
      childMachine: equalLengthConstraintTool,
      objects,
    })
    const addConstraintMock = vi.spyOn(rustContext, 'addConstraint')

    addConstraintMock.mockResolvedValue({
      kclSource: { text: 'next' },
      sceneGraphDelta: createSceneGraphDelta(objects),
      checkpointId: 1,
    })

    child.send({
      type: 'commit area selection',
      currentSelectionIds: [],
      candidateSelectionIds: [10, 11, 12],
      objects: createSceneGraphDelta(objects).new_graph.objects,
      modifierKeepSelection: false,
    })

    await waitFor(child, () => addConstraintMock.mock.calls.length > 0)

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
    const { child, rustContext } = createHarness({
      childMachine: parallelConstraintTool,
      objects,
    })
    const addConstraintMock = vi.spyOn(rustContext, 'addConstraint')

    addConstraintMock.mockResolvedValue({
      kclSource: { text: 'parallel' },
      sceneGraphDelta: createSceneGraphDelta(objects),
      checkpointId: 1,
    })

    child.send({
      type: 'commit area selection',
      currentSelectionIds: [],
      candidateSelectionIds: [10, 11, 12],
      objects: createSceneGraphDelta(objects).new_graph.objects,
      modifierKeepSelection: false,
    })

    await waitFor(child, () => addConstraintMock.mock.calls.length > 0)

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
    const { child, rustContext } = createHarness({
      childMachine: horizontalConstraintTool,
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

    child.send({
      type: 'commit area selection',
      currentSelectionIds: [],
      candidateSelectionIds: [10, 11],
      objects: createSceneGraphDelta(objects).new_graph.objects,
      modifierKeepSelection: false,
    })

    await waitFor(child, () => addConstraintMock.mock.calls.length === 2)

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
    const { child, rustContext } = createHarness({
      childMachine: fixedConstraintTool,
      objects,
    })
    const addConstraintMock = vi.spyOn(rustContext, 'addConstraint')

    addConstraintMock.mockResolvedValue({
      kclSource: { text: 'fixed' },
      sceneGraphDelta: createSceneGraphDelta(objects),
      checkpointId: 3,
    })

    child.send({
      type: 'click selection',
      currentSelectionIds: [],
      clickedSelectionId: 10,
      objects: createSceneGraphDelta(objects).new_graph.objects,
      modifierKeepSelection: false,
    })

    await waitFor(child, () => addConstraintMock.mock.calls.length === 1)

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
    expect(child.getSnapshot().status).toBe('active')
  })

  it('keeps the reusable partial selection while Cmd/Ctrl is held and clears it on release', async () => {
    const pointA = createPointApiObject({ id: 1 })
    const pointB = createPointApiObject({ id: 2 })
    const pointC = createPointApiObject({ id: 3 })
    const pointD = createPointApiObject({ id: 4 })
    const lineA = createLineApiObject({ id: 10, start: 1, end: 2 })
    const lineB = createLineApiObject({ id: 11, start: 3, end: 4 })
    const objects = [pointA, pointB, pointC, pointD, lineA, lineB]
    const { actor, child, rustContext } = createHarness({
      childMachine: parallelConstraintTool,
      objects,
    })
    const addConstraintMock = vi.spyOn(rustContext, 'addConstraint')

    addConstraintMock.mockResolvedValue({
      kclSource: { text: 'parallel' },
      sceneGraphDelta: createSceneGraphDelta(objects),
      checkpointId: 5,
    })

    child.send({
      type: 'click selection',
      currentSelectionIds: [],
      clickedSelectionId: 10,
      objects: createSceneGraphDelta(objects).new_graph.objects,
      modifierKeepSelection: false,
    })

    await waitFor(
      actor,
      (snapshot) =>
        JSON.stringify(snapshot.context.selectedIds) === JSON.stringify([10])
    )

    child.send({
      type: 'click selection',
      currentSelectionIds: [10],
      clickedSelectionId: 11,
      objects: createSceneGraphDelta(objects).new_graph.objects,
      modifierKeepSelection: true,
    })

    await waitFor(child, () => addConstraintMock.mock.calls.length === 1)
    await waitFor(
      actor,
      (snapshot) =>
        JSON.stringify(snapshot.context.selectedIds) === JSON.stringify([10])
    )

    child.send({ type: 'clear modifier-kept selection' })

    await waitFor(
      actor,
      (snapshot) =>
        JSON.stringify(snapshot.context.selectedIds) === JSON.stringify([])
    )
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
    const { actor, child, rustContext } = createHarness({
      childMachine: tangentConstraintTool,
      objects,
    })
    const addConstraintMock = vi.spyOn(rustContext, 'addConstraint')

    addConstraintMock.mockResolvedValue({
      kclSource: { text: 'tangent' },
      sceneGraphDelta: createSceneGraphDelta(objects),
      checkpointId: 4,
    })

    child.send({
      type: 'click selection',
      currentSelectionIds: [],
      clickedSelectionId: 11,
      objects: createSceneGraphDelta(objects).new_graph.objects,
      modifierKeepSelection: false,
    })

    await waitFor(
      actor,
      (snapshot) =>
        JSON.stringify(snapshot.context.selectedIds) === JSON.stringify([11])
    )

    child.send({
      type: 'click selection',
      currentSelectionIds: [11],
      clickedSelectionId: 12,
      objects: createSceneGraphDelta(objects).new_graph.objects,
      modifierKeepSelection: false,
    })

    await waitFor(
      actor,
      (snapshot) =>
        JSON.stringify(snapshot.context.selectedIds) === JSON.stringify([])
    )

    child.send({
      type: 'click selection',
      currentSelectionIds: [],
      clickedSelectionId: 11,
      objects: createSceneGraphDelta(objects).new_graph.objects,
      modifierKeepSelection: false,
    })

    await waitFor(
      actor,
      (snapshot) =>
        JSON.stringify(snapshot.context.selectedIds) === JSON.stringify([11])
    )

    child.send({
      type: 'click selection',
      currentSelectionIds: [11],
      clickedSelectionId: 10,
      objects: createSceneGraphDelta(objects).new_graph.objects,
      modifierKeepSelection: false,
    })

    await waitFor(child, () => addConstraintMock.mock.calls.length === 1)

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
