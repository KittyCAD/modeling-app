import type { ApiObject } from '@rust/kcl-lib/bindings/FrontendApi'
import type {
  OnClickCallbackArgs,
  SceneInfra,
} from '@src/clientSideScene/sceneInfra'
import type { Coords2d } from '@src/lang/util'
import type { SketchSolveMachineEvent } from '@src/machines/sketchSolve/sketchSolveImpl'
import {
  buildConstructionSegmentEdits,
  machine as constructionTool,
} from '@src/machines/sketchSolve/tools/constructionTool'
import {
  createArcApiObject,
  createCircleApiObject,
  createControlPointSplineApiObject,
  createLineApiObject,
  createMockKclManager,
  createMockRustContext,
  createMockSceneInfra,
  createPointApiObject,
  createSceneGraphDelta,
} from '@src/machines/sketchSolve/tools/sketchToolTestUtils'
import { Vector2, Vector3 } from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createActor, setup } from 'xstate'

const startedActors: { stop: () => void }[] = []
afterEach(() => {
  startedActors.forEach((actor) => actor.stop())
  startedActors.length = 0
})

function sketch(): ApiObject {
  return {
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
}

const points = () => [
  createPointApiObject({ id: 1, x: 0, y: 0 }),
  createPointApiObject({ id: 2, x: 20, y: 0 }),
  createPointApiObject({ id: 3, x: 0, y: 20 }),
]
const cases: { name: string; segment: ApiObject; click: Coords2d }[] = [
  {
    name: 'line',
    segment: createLineApiObject({ id: 10, start: 1, end: 2 }),
    click: [10, 0],
  },
  {
    name: 'arc',
    segment: createArcApiObject({ id: 10, center: 1, start: 2, end: 3 }),
    click: [Math.SQRT1_2 * 20, Math.SQRT1_2 * 20],
  },
  {
    name: 'circle',
    segment: createCircleApiObject({ id: 10, center: 1, start: 2 }),
    click: [0, -20],
  },
  {
    name: 'spline',
    segment: createControlPointSplineApiObject({ id: 10, controls: [1, 2, 3] }),
    click: [10, 5],
  },
]

function click(
  point: Coords2d,
  button = 0
): OnClickCallbackArgs & {
  intersectionPoint: NonNullable<OnClickCallbackArgs['intersectionPoint']>
} {
  const mouseEvent = new MouseEvent('click', { button })
  Object.defineProperty(mouseEvent, 'which', { value: button + 1 })
  return {
    mouseEvent,
    intersectionPoint: {
      twoD: new Vector2(...point),
      threeD: new Vector3(point[0], point[1], 0),
    },
    intersects: [],
    wasmInstance: {} as never,
  }
}

function createHarness(objects: ApiObject[]) {
  const sceneInfra = createMockSceneInfra()
  const setCallbacks = vi.fn<SceneInfra['setCallbacks']>()
  sceneInfra.setCallbacks = setCallbacks
  sceneInfra.getClientSceneScaleFactor = vi.fn(() => 0.1)
  const rustContext = createMockRustContext()
  let currentObjects = [...objects]
  const edit = vi.fn<typeof rustContext.editSegments>(async (...args) => {
    currentObjects = currentObjects.map((object): ApiObject => {
      const edit = args[2].find((entry) => entry.id === object.id)
      if (
        !edit ||
        edit.ctor.type === 'Point' ||
        object.kind.type !== 'Segment' ||
        object.kind.segment.type === 'Point'
      )
        return object
      return {
        ...object,
        kind: {
          type: 'Segment',
          segment: {
            ...object.kind.segment,
            construction: edit.ctor.construction ?? false,
          },
        },
      }
    })
    return {
      kclSource: { text: 'updated construction geometry' },
      sceneGraphDelta: createSceneGraphDelta(currentObjects),
      checkpointId: 7,
    }
  })
  rustContext.editSegments = edit
  const events: SketchSolveMachineEvent[] = []
  const done = vi.fn()
  const parent = setup({
    types: { events: {} as SketchSolveMachineEvent },
    actors: { constructionTool },
    actions: {
      record: ({ event }) => {
        events.push(event)
      },
    },
  }).createMachine({
    invoke: {
      id: 'tool',
      src: 'constructionTool',
      onDone: { actions: () => done() },
      input: {
        sceneInfra,
        rustContext,
        kclManager: createMockKclManager(),
        sketchId: 0,
        initialObjects: createSceneGraphDelta(objects).new_graph.objects,
      },
    },
    on: {
      'update selected ids': { actions: 'record' },
      'update hovered id': { actions: 'record' },
      'update sketch outcome': { actions: 'record' },
    },
  })
  const actor = createActor(parent).start()
  startedActors.push(actor)
  const callbacks = setCallbacks.mock.calls[0]?.[0]
  if (!callbacks?.onClick || !callbacks.onMove)
    throw new Error('Construction callbacks were not registered')
  return {
    actor,
    edit,
    events,
    done,
    setCallbacks,
    onClick: callbacks.onClick,
    onMove: callbacks.onMove,
  }
}

describe('buildConstructionSegmentEdits', () => {
  it.each(cases)(
    'toggles $name construction in both directions',
    ({ segment }) => {
      const objects = createSceneGraphDelta([sketch(), ...points(), segment])
        .new_graph.objects
      const edits = buildConstructionSegmentEdits([10], objects)
      expect(edits).toHaveLength(1)
      expect(edits[0]).toMatchObject({ id: 10, ctor: { construction: true } })
      const before = objects[10]
      if (
        before.kind.type !== 'Segment' ||
        before.kind.segment.type === 'Point'
      )
        throw new Error('Expected construction target')
      objects[10] = {
        ...before,
        kind: {
          type: 'Segment',
          segment: { ...before.kind.segment, construction: true },
        },
      }
      expect(buildConstructionSegmentEdits([10], objects)).toEqual([
        { id: 10, ctor: { ...edits[0].ctor, construction: false } },
      ])
    }
  )

  it('ignores points, missing targets, and owned control polygon edges', () => {
    const objects = createSceneGraphDelta([
      sketch(),
      ...points(),
      createLineApiObject({ id: 10, start: 1, end: 2, owner: 20 }),
    ]).new_graph.objects
    expect(buildConstructionSegmentEdits([0, 1, 10, 99], objects)).toEqual([])
  })
})

describe('constructionTool', () => {
  it.each(cases)(
    'toggles a clicked $name and stays equipped for the next click',
    async ({ segment, click: location }) => {
      const { edit, events, done, onClick } = createHarness([
        sketch(),
        ...points(),
        segment,
      ])
      await onClick(click(location))
      await vi.waitFor(() =>
        expect(
          events.filter((event) => event.type === 'update sketch outcome')
        ).toHaveLength(1)
      )
      expect(edit.mock.calls[0][2]).toMatchObject([
        { id: 10, ctor: { construction: true } },
      ])
      expect(edit.mock.calls[0][4]).toBe(true)
      expect(events).toContainEqual(
        expect.objectContaining({
          type: 'update sketch outcome',
          data: expect.objectContaining({
            origin: 'constructionTool',
            checkpointId: 7,
          }),
        })
      )
      await onClick(click(location))
      await vi.waitFor(() =>
        expect(
          events.filter((event) => event.type === 'update sketch outcome')
        ).toHaveLength(2)
      )
      expect(edit.mock.calls[1][2]).toMatchObject([
        { id: 10, ctor: { construction: false } },
      ])
      expect(done).not.toHaveBeenCalled()
    }
  )

  it('ignores blank space, points, owned lines, and non-primary clicks', async () => {
    const line = createLineApiObject({ id: 10, start: 1, end: 2 })
    const { edit, onClick } = createHarness([sketch(), ...points(), line])
    await onClick(click([100, 100]))
    await onClick(click([0, 20]))
    await onClick(click([10, 0], 2))
    expect(edit).not.toHaveBeenCalled()
    const owned = createHarness([
      sketch(),
      ...points(),
      createLineApiObject({ id: 10, start: 1, end: 2, owner: 20 }),
    ])
    await owned.onClick(click([10, 0]))
    expect(owned.edit).not.toHaveBeenCalled()
  })

  it.each(['unequip', 'escape', 'invalidate'] as const)(
    'waits for a pending edit when receiving %s',
    async (eventType) => {
      const { actor, edit, events, done, setCallbacks, onClick } =
        createHarness([sketch(), ...points(), cases[0].segment])
      const apply = edit.getMockImplementation()
      if (!apply) throw new Error('Edit mock was not initialized')
      let finish = () => {}
      edit.mockImplementationOnce(async (...args) => {
        await new Promise<void>((resolve) => {
          finish = resolve
        })
        return apply(...args)
      })
      await onClick(click([10, 0]))
      actor.getSnapshot().children.tool?.send({ type: eventType })
      expect(done).not.toHaveBeenCalled()
      expect(setCallbacks).toHaveBeenCalledTimes(2)
      await onClick(click([10, 0]))
      expect(edit).toHaveBeenCalledOnce()
      finish()
      await vi.waitFor(() => expect(done).toHaveBeenCalledOnce())
      expect(
        events.some((event) => event.type === 'update sketch outcome')
      ).toBe(eventType !== 'invalidate')
    }
  )

  it('recovers after a rejected mutation without changing the next toggle', async () => {
    const { edit, onClick, events, done } = createHarness([
      sketch(),
      ...points(),
      cases[0].segment,
    ])
    edit.mockRejectedValueOnce(new Error('Construction edit failed'))
    await onClick(click([10, 0]))
    await vi.waitFor(() => expect(edit).toHaveBeenCalledOnce())
    await onClick(click([10, 0]))
    await vi.waitFor(() =>
      expect(
        events.some((event) => event.type === 'update sketch outcome')
      ).toBe(true)
    )
    expect(edit.mock.calls[1][2]).toMatchObject([
      { id: 10, ctor: { construction: true } },
    ])
    expect(done).not.toHaveBeenCalled()
  })
})
