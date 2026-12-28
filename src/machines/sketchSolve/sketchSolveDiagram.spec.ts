import type { ApiObject } from '@rust/kcl-lib/bindings/FrontendApi'
import type {
  OnClickCallbackArgs,
  SceneInfra,
} from '@src/clientSideScene/sceneInfra'
import { SKETCH_SOLVE_GROUP } from '@src/clientSideScene/sceneUtils'
import type { KclManager } from '@src/lang/KclManager'
import { Themes } from '@src/lib/theme'
import { toastToolbar, toolbarToastsSignal } from '@src/lib/toolbarToast'
import { sketchSolveMachine } from '@src/machines/sketchSolve/sketchSolveDiagram'
import { CHILD_TOOL_DONE_EVENT } from '@src/machines/sketchSolve/sketchSolveImpl'
import {
  createArcApiObject,
  createCircleApiObject,
  createConstraintApiObject,
  createLineApiObject,
  createMockRustContext,
  createPointApiObject,
  createSceneGraphDelta,
} from '@src/machines/sketchSolve/tools/sketchToolTestUtils'
import { Group, OrthographicCamera, Vector2, Vector3 } from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createActor } from 'xstate'

const startedActors: Array<{ stop: () => void }> = []

afterEach(() => {
  for (const actor of startedActors) {
    actor.stop()
  }
  startedActors.length = 0
  vi.restoreAllMocks()
  toastToolbar.dismiss()
})

function createSketchApiObject({
  id,
  segments,
}: {
  id: number
  segments: number[]
}): ApiObject {
  return {
    id,
    kind: {
      type: 'Sketch',
      args: { on: { default: 'xy' } },
      plane: 0,
      segments,
      constraints: [],
    },
    label: '',
    comments: '',
    artifact_id: '0',
    source: { type: 'Simple', range: [0, 0, 0], node_path: null },
  }
}

function createHorizontalConstraintApiObject(
  id: number,
  line: number
): ApiObject {
  return {
    id,
    kind: {
      type: 'Constraint',
      constraint: { type: 'Horizontal', line },
    },
    label: '',
    comments: '',
    artifact_id: '0',
    source: { type: 'Simple', range: [0, 0, 0], node_path: null },
  }
}

function addConstraintLineHitObject(
  scene: Group,
  constraintId: number,
  line: [[number, number], [number, number]]
) {
  const existingGroup = scene.getObjectByName(String(constraintId))
  const constraintGroup =
    existingGroup instanceof Group ? existingGroup : new Group()
  constraintGroup.name = String(constraintId)
  constraintGroup.visible = true
  const hitObject = new Group()
  hitObject.userData.hitObjects = [{ type: 'line', line }]
  constraintGroup.add(hitObject)
  if (!existingGroup) {
    scene.add(constraintGroup)
  }
}

function createSketchSolveHarness(objects: ApiObject[] = []) {
  const scene = new Group()
  const sketchSolveGroup = new Group()
  sketchSolveGroup.name = SKETCH_SOLVE_GROUP
  scene.add(sketchSolveGroup)

  const getPlaneIntersectPoint = vi.fn<
    () => { twoD: { x: number; y: number } } | null
  >(() => null)
  const camera = new OrthographicCamera(-100, 100, 100, -100, 0.1, 1000)
  camera.position.set(0, 0, 10)
  camera.lookAt(0, 0, 0)
  const sceneInfra = {
    scene,
    camControls: { camera },
    renderer: {
      domElement: { clientWidth: 800, clientHeight: 600 },
    },
    setCallbacks: vi.fn<SceneInfra['setCallbacks']>(),
    setOnBeforeRender: vi.fn(),
    getClientSceneScaleFactor: vi.fn(() => 1),
    getPlaneIntersectPoint,
    isAreaSelectActive: false,
    theme: Themes.Light,
  }
  const rustContext = createMockRustContext()
  const addConstraintMock = vi.fn<typeof rustContext.addConstraint>(
    async () => {
      throw new Error('Unexpected add constraint call')
    }
  )
  rustContext.addConstraint = addConstraintMock
  const pointToUnit = vi.fn(
    (point: string) => JSON.parse(point) as [number, number]
  )
  const kclManager = {
    code: 'sketch001 = startSketchOn(XY)',
    dispatch: vi.fn(),
    editorView: {
      dispatch: vi.fn(),
    },
    fileSettings: {
      defaultLengthUnit: 'Mm',
    },
    sceneInfra,
    sceneEntitiesManager: {
      initSketchSolveEntityOrientation: vi.fn(),
      removeSketchGrid: vi.fn(),
    },
    rustContext,
    setHighlightRange: vi.fn(),
    setSketchSolveDiagnostics: vi.fn(),
    syncSketchSolveOutcome: vi.fn(),
    updateCodeEditor: vi.fn(),
    wasmInstancePromise: Promise.resolve({ point_to_unit: pointToUnit }),
    systemDeps: {
      settings: rustContext.settingsActor,
    },
  }

  const actor = createActor(
    sketchSolveMachine.provide({
      actions: {
        'send tool equipped to parent': () => {},
        'send tool unequipped to parent': () => {},
      },
    }),
    {
      input: {
        kclManager: kclManager as unknown as KclManager,
        initialSketchSolvePlane: null,
        sketchId: 0,
        initialSceneGraphDelta: createSceneGraphDelta(objects),
      },
    }
  ).start()
  startedActors.push(actor)

  return {
    actor,
    addConstraintMock,
    getPlaneIntersectPoint,
    pointToUnit,
    rustContext,
    scene,
    sceneInfra,
    kclManager,
  }
}

function mouseEvent(
  x: number,
  y: number
): OnClickCallbackArgs & {
  intersectionPoint: NonNullable<OnClickCallbackArgs['intersectionPoint']>
} {
  const event = new MouseEvent('click', { button: 0 })
  Object.defineProperty(event, 'which', { value: 1 })
  return {
    mouseEvent: event,
    intersectionPoint: {
      twoD: new Vector2(x, y),
      threeD: new Vector3(x, y, 0),
    },
    intersects: [],
    wasmInstance: {} as never,
  }
}

describe('sketchSolveMachine duplicate dimensions', () => {
  it('waits for placement before checking a preselected line dimension', async () => {
    const point0 = createPointApiObject({ id: 1, x: 0, y: 0 })
    const point1 = createPointApiObject({ id: 2, x: 4, y: 3 })
    const line = createLineApiObject({ id: 10, start: 1, end: 2 })
    const dimension = createConstraintApiObject({
      id: 20,
      constraint: {
        type: 'Distance',
        segments: [1, 2],
        distance: { value: 5, units: 'Mm' },
        source: { expr: '5', is_literal: true },
      },
    })
    const { actor, addConstraintMock, sceneInfra } = createSketchSolveHarness([
      createSketchApiObject({ id: 0, segments: [1, 2, 10] }),
      point0,
      point1,
      line,
      dimension,
    ])

    actor.send({ type: 'update selected ids', data: { selectedIds: [10] } })
    actor.send({ type: 'Dimension' })

    expect(actor.getSnapshot().context.sketchSolveToolName).toBe(
      'dimensionTool'
    )
    expect(toolbarToastsSignal.value).toEqual([])
    expect(addConstraintMock).not.toHaveBeenCalled()
    const callbacks = sceneInfra.setCallbacks.mock.calls.at(-1)?.[0]
    if (!callbacks?.onClick) throw new Error('Dimension callback missing')
    await callbacks.onClick(mouseEvent(2, 1.5))
    await vi.waitFor(() =>
      expect(actor.getSnapshot().matches('move and select')).toBe(true)
    )
    expect(toolbarToastsSignal.value).toEqual([
      expect.objectContaining({ message: 'That dimension already exists.' }),
    ])
    expect(addConstraintMock).not.toHaveBeenCalled()
  })

  it.each([
    { type: 'HorizontalDistance', position: [2, 5] },
    { type: 'VerticalDistance', position: [6, 1.5] },
  ])(
    'allows placing $type on a preselected line with an existing length',
    async ({ type, position }) => {
      const objects = [
        createSketchApiObject({ id: 0, segments: [1, 2, 10] }),
        createPointApiObject({ id: 1, x: 0, y: 0 }),
        createPointApiObject({ id: 2, x: 4, y: 3 }),
        createLineApiObject({ id: 10, start: 1, end: 2 }),
        createConstraintApiObject({
          id: 20,
          constraint: {
            type: 'Distance',
            segments: [1, 2],
            distance: { value: 5, units: 'Mm' },
            source: { expr: '5', is_literal: true },
          },
        }),
      ]
      const { actor, addConstraintMock, sceneInfra, kclManager } =
        createSketchSolveHarness(objects)
      addConstraintMock.mockImplementation(async (...args) => ({
        kclSource: { text: kclManager.code },
        sceneGraphDelta: createSceneGraphDelta(
          [
            ...objects,
            createConstraintApiObject({ id: 30, constraint: args[2] }),
          ],
          [30]
        ),
        checkpointId: 7,
      }))
      actor.send({ type: 'update selected ids', data: { selectedIds: [10] } })
      actor.send({ type: 'Dimension' })
      expect(toolbarToastsSignal.value).toEqual([])
      const callbacks = sceneInfra.setCallbacks.mock.calls.at(-1)?.[0]
      if (!callbacks?.onClick) throw new Error('Dimension callback missing')
      await callbacks.onClick(mouseEvent(position[0], position[1]))
      await vi.waitFor(() =>
        expect(actor.getSnapshot().matches('move and select')).toBe(true)
      )
      expect(addConstraintMock).toHaveBeenCalledOnce()
      expect(addConstraintMock.mock.calls[0][2]).toMatchObject({
        type,
        segments: [1, 2],
      })
      expect(addConstraintMock.mock.calls[0][4]).toBe(true)
      expect(toolbarToastsSignal.value).toEqual([])
    }
  )

  it('does not add a preselected circle diameter that already exists', async () => {
    const center = createPointApiObject({ id: 1, x: 0, y: 0 })
    const start = createPointApiObject({ id: 2, x: 3, y: 4 })
    const circle = createCircleApiObject({ id: 10, center: 1, start: 2 })
    const dimension = createConstraintApiObject({
      id: 20,
      constraint: {
        type: 'Diameter',
        arc: 10,
        diameter: { value: 10, units: 'Mm' },
        source: { expr: '10', is_literal: true },
      },
    })
    const { actor, addConstraintMock, pointToUnit } = createSketchSolveHarness([
      center,
      start,
      circle,
      dimension,
    ])

    actor.send({ type: 'update selected ids', data: { selectedIds: [10] } })
    actor.send({ type: 'Dimension' })

    await vi.waitFor(() => expect(pointToUnit).toHaveBeenCalledTimes(4))
    expect(addConstraintMock).not.toHaveBeenCalled()
  })
})

describe('deleted active sketch', () => {
  it.each([
    'missing',
    'reused by a segment',
    'reused by another sketch',
  ] as const)(
    'exits without persisting old drafts when its object is %s',
    (change) => {
      const sketch = createSketchApiObject({ id: 0, segments: [] })
      const { actor, rustContext, kclManager } = createSketchSolveHarness([
        sketch,
      ])
      const remove = vi.spyOn(rustContext, 'deleteObjects')
      actor.send({ type: 'equip tool', data: { tool: 'dimensionTool' } })
      actor.send({
        type: 'set draft entities',
        data: { segmentIds: [12], constraintIds: [13] },
      })
      const replacement = createSketchApiObject({ id: 0, segments: [] })
      replacement.label = 'another sketch'
      const delta = createSceneGraphDelta(
        change === 'missing'
          ? []
          : change === 'reused by a segment'
            ? [createPointApiObject({ id: 0 })]
            : [replacement]
      )
      delta.invalidates_ids = true
      actor.send({
        type: 'update sketch outcome',
        data: {
          sourceDelta: { text: 'updated contents' },
          sceneGraphDelta: delta,
          updateEditor: false,
          writeToDisk: false,
        },
      })
      expect(actor.getSnapshot().status).toBe('done')
      expect(actor.getSnapshot().context.draftEntities).toBeUndefined()
      expect(remove).not.toHaveBeenCalled()
      expect(kclManager.updateCodeEditor).not.toHaveBeenCalled()
      expect(kclManager.syncSketchSolveOutcome).toHaveBeenCalledWith(
        'updated contents',
        delta
      )
    }
  )

  it.each([true, false])(
    'checks parsed sketch names after execution fails (removed: %s)',
    (removed) => {
      const sketch = createSketchApiObject({ id: 0, segments: [] })
      sketch.label = 'profile'
      const { actor } = createSketchSolveHarness([sketch])
      actor.send({
        type: 'sketch source changed',
        data: { sketchNames: removed ? ['other'] : ['profile', 'other'] },
      })
      expect(actor.getSnapshot().status).toBe(removed ? 'done' : 'active')
    }
  )

  it('stays in sketch mode when another sketch is deleted', () => {
    const sketch = createSketchApiObject({ id: 0, segments: [] })
    const other = createSketchApiObject({ id: 5, segments: [] })
    const { actor } = createSketchSolveHarness([sketch, other])
    actor.send({
      type: 'update sketch outcome',
      data: {
        sourceDelta: { text: 'active sketch remains' },
        sceneGraphDelta: createSceneGraphDelta([sketch]),
        updateEditor: false,
        writeToDisk: false,
      },
    })
    expect(actor.getSnapshot().status).toBe('active')
    expect(actor.getSnapshot().matches('move and select')).toBe(true)
  })
})

describe('sketchSolveMachine dimension exit', () => {
  function createDimensionExitHarness(extraObjects: ApiObject[] = []) {
    const objects = [
      createSketchApiObject({ id: 0, segments: [1, 2, 10] }),
      createPointApiObject({ id: 1, x: 0, y: 0 }),
      createPointApiObject({ id: 2, x: 40, y: 30 }),
      createLineApiObject({ id: 10, start: 1, end: 2 }),
      ...extraObjects,
    ]
    const harness = createSketchSolveHarness(objects)
    const { actor, rustContext, addConstraintMock, sceneInfra, kclManager } =
      harness
    let currentObjects = [...objects]
    const result = () => ({
      kclSource: { text: kclManager.code },
      sceneGraphDelta: createSceneGraphDelta(currentObjects),
      checkpointId: null,
    })
    addConstraintMock.mockImplementation(async (...args) => {
      currentObjects = [
        ...currentObjects,
        createConstraintApiObject({ id: 30, constraint: args[2] }),
      ]
      return {
        ...result(),
        sceneGraphDelta: createSceneGraphDelta(currentObjects, [30]),
      }
    })
    const edit = vi.fn<typeof rustContext.editDistanceConstraint>(
      async (...args) => {
        currentObjects = currentObjects.map((object) =>
          object.id === args[2]
            ? createConstraintApiObject({ id: object.id, constraint: args[3] })
            : object
        )
        return result()
      }
    )
    rustContext.editDistanceConstraint = edit
    const remove = vi.fn<typeof rustContext.deleteObjects>(async (...args) => {
      currentObjects = currentObjects.filter(
        (object) => !args[2].includes(object.id)
      )
      const deletion = result()
      deletion.sceneGraphDelta.invalidates_ids = true
      return deletion
    })
    rustContext.deleteObjects = remove
    const exit = vi.fn<typeof rustContext.exitSketch>(
      async () => result().sceneGraphDelta
    )
    rustContext.exitSketch = exit
    actor.send({ type: 'equip tool', data: { tool: 'dimensionTool' } })
    const callbacks = sceneInfra.setCallbacks.mock.calls.at(-1)?.[0]
    if (!callbacks?.onClick || !callbacks.onMove) {
      throw new Error('Dimension callbacks were not registered')
    }
    return { ...harness, callbacks, edit, remove, exit }
  }

  it.each(['creation', 'edit', 'commit'] as const)(
    'waits for pending preview %s before exiting the sketch',
    async (operation) => {
      const { actor, callbacks, addConstraintMock, edit, remove, exit } =
        createDimensionExitHarness()
      let finishOperation = () => {}
      if (operation === 'creation') {
        const add = addConstraintMock.getMockImplementation()
        if (!add) throw new Error('Add constraint mock was not initialized')
        addConstraintMock.mockImplementationOnce(async (...args) => {
          await new Promise<void>((resolve) => {
            finishOperation = resolve
          })
          return add(...args)
        })
      }
      const firstClick = mouseEvent(20, 15)
      await callbacks.onClick?.(firstClick)
      if (operation !== 'creation') {
        await vi.waitFor(() =>
          expect(
            actor.getSnapshot().context.draftEntities?.constraintIds
          ).toEqual([30])
        )
        const editConstraint = edit.getMockImplementation()
        if (!editConstraint)
          throw new Error('Edit constraint mock was not initialized')
        edit.mockImplementationOnce(async (...args) => {
          await new Promise<void>((resolve) => {
            finishOperation = resolve
          })
          return editConstraint(...args)
        })
        const nextEvent = mouseEvent(20, 50)
        if (operation === 'edit') await callbacks.onMove?.(nextEvent)
        else await callbacks.onClick?.(nextEvent)
        await vi.waitFor(() => expect(edit).toHaveBeenCalledOnce())
      }
      actor.send({ type: 'exit' })
      expect(actor.getSnapshot().matches('exiting editing tool')).toBe(true)
      expect(exit).not.toHaveBeenCalled()
      expect(remove).not.toHaveBeenCalled()
      actor.send({ type: 'exit' })
      finishOperation()
      await vi.waitFor(() => expect(actor.getSnapshot().status).toBe('done'))
      expect(exit).toHaveBeenCalledOnce()
      expect(remove).toHaveBeenCalledTimes(operation === 'commit' ? 0 : 1)
      if (operation !== 'commit') {
        expect(remove.mock.calls[0][2]).toEqual([30])
        expect(remove.mock.invocationCallOrder[0]).toBeLessThan(
          exit.mock.invocationCallOrder[0]
        )
      }
    }
  )

  it('retains parent cleanup as fallback when dimension cleanup fails', async () => {
    const { actor, callbacks, remove, exit } = createDimensionExitHarness()
    const click = mouseEvent(20, 15)
    await callbacks.onClick?.(click)
    await vi.waitFor(() =>
      expect(actor.getSnapshot().context.draftEntities?.constraintIds).toEqual([
        30,
      ])
    )
    remove.mockRejectedValueOnce(new Error('First cleanup failed'))
    remove.mockRejectedValueOnce(new Error('Retry cleanup failed'))
    actor.send({ type: 'exit' })
    await vi.waitFor(() => expect(actor.getSnapshot().status).toBe('done'))
    expect(remove).toHaveBeenCalledTimes(3)
    expect(remove.mock.calls.every((call) => call[2][0] === 30)).toBe(true)
    expect(exit).toHaveBeenCalledOnce()
    expect(remove.mock.invocationCallOrder[1]).toBeLessThan(
      exit.mock.invocationCallOrder[0]
    )
    expect(exit.mock.invocationCallOrder[0]).toBeLessThan(
      remove.mock.invocationCallOrder[2]
    )
  })

  it('exits with no draft without deleting anything', async () => {
    const { actor, remove, exit } = createDimensionExitHarness()
    actor.send({ type: 'exit' })
    await vi.waitFor(() => expect(actor.getSnapshot().status).toBe('done'))
    expect(exit).toHaveBeenCalledOnce()
    expect(remove).not.toHaveBeenCalled()
  })

  it('keeps dimension placement active after deleting its own preview', async () => {
    const existing = createConstraintApiObject({
      id: 20,
      constraint: {
        type: 'HorizontalDistance',
        segments: [1, 2],
        distance: { value: 40, units: 'Mm' },
        source: { expr: '40', is_literal: true },
      },
    })
    const { actor, callbacks, addConstraintMock, remove } =
      createDimensionExitHarness([existing])
    await callbacks.onClick?.(mouseEvent(20, 15))
    await vi.waitFor(() =>
      expect(actor.getSnapshot().context.draftEntities?.constraintIds).toEqual([
        30,
      ])
    )
    await callbacks.onMove?.(mouseEvent(20, 50))
    await vi.waitFor(() =>
      expect(actor.getSnapshot().context.hoveredId).toBe(20)
    )
    expect(remove).toHaveBeenCalledOnce()
    expect(actor.getSnapshot().matches('using tool')).toBe(true)
    expect(actor.getSnapshot().context.sketchSolveToolName).toBe(
      'dimensionTool'
    )
    await callbacks.onMove?.(mouseEvent(60, 15))
    await vi.waitFor(() => expect(addConstraintMock).toHaveBeenCalledTimes(2))
    expect(addConstraintMock.mock.calls[1][2].type).toBe('VerticalDistance')
    expect(actor.getSnapshot().matches('using tool')).toBe(true)
  })

  it.each(['published', 'pending'] as const)(
    'abandons a %s draft when a source edit reuses its constraint ID',
    async (draftState) => {
      const { actor, callbacks, addConstraintMock, edit, remove, kclManager } =
        createDimensionExitHarness()
      let finishAdd = () => {}
      if (draftState === 'pending') {
        const add = addConstraintMock.getMockImplementation()
        if (!add) throw new Error('Add constraint mock was not initialized')
        addConstraintMock.mockImplementationOnce(async (...args) => {
          await new Promise<void>((resolve) => {
            finishAdd = resolve
          })
          return add(...args)
        })
      }
      await callbacks.onClick?.(mouseEvent(20, 15))
      if (draftState === 'published') {
        await vi.waitFor(() =>
          expect(
            actor.getSnapshot().context.draftEntities?.constraintIds
          ).toEqual([30])
        )
      }
      kclManager.updateCodeEditor.mockClear()
      const reusedConstraint = createConstraintApiObject({
        id: 30,
        constraint: {
          type: 'Distance',
          segments: [3, 4],
          distance: { value: 50, units: 'Mm' },
          source: { expr: '50', is_literal: true },
        },
      })
      const originalObjects =
        actor
          .getSnapshot()
          .context.sketchExecOutcome?.sceneGraphDelta.new_graph.objects.filter(
            Boolean
          ) ?? []
      const replacement = createSceneGraphDelta([
        ...originalObjects.filter((object) => object.id !== 30),
        createPointApiObject({ id: 3, x: 80, y: 0 }),
        createPointApiObject({ id: 4, x: 120, y: 30 }),
        createLineApiObject({ id: 11, start: 3, end: 4 }),
        reusedConstraint,
      ])
      replacement.invalidates_ids = true
      actor.send({
        type: 'update sketch outcome',
        data: {
          sourceDelta: { text: 'source edit with an existing dimension' },
          sceneGraphDelta: replacement,
          updateEditor: false,
          writeToDisk: false,
        },
      })
      await callbacks.onMove?.(mouseEvent(20, 50))
      finishAdd()
      await vi.waitFor(() =>
        expect(actor.getSnapshot().matches('move and select')).toBe(true)
      )
      expect(edit).not.toHaveBeenCalled()
      expect(remove).not.toHaveBeenCalled()
      expect(actor.getSnapshot().context.draftEntities).toBeUndefined()
      expect(
        actor.getSnapshot().context.sketchExecOutcome?.sceneGraphDelta.new_graph
          .objects[30]
      ).toEqual(reusedConstraint)
      expect(kclManager.updateCodeEditor).not.toHaveBeenCalled()
      expect(kclManager.syncSketchSolveOutcome).toHaveBeenLastCalledWith(
        'source edit with an existing dimension',
        replacement,
        { refreshLintDiagnostics: true }
      )
    }
  )
})

describe('sketchSolveMachine construction', () => {
  function createConstructionHarness(
    segment = createLineApiObject({ id: 10, start: 1, end: 2 })
  ) {
    const objects = [
      createSketchApiObject({ id: 0, segments: [1, 2, 3, 10] }),
      createPointApiObject({ id: 1, x: 0, y: 0 }),
      createPointApiObject({ id: 2, x: 40, y: 0 }),
      createPointApiObject({ id: 3, x: 0, y: 40 }),
      segment,
    ]
    const harness = createSketchSolveHarness(objects)
    let currentObjects = objects
    const edit = vi.fn<typeof harness.rustContext.editSegments>(
      async (...args) => {
        currentObjects = currentObjects.map((object): ApiObject => {
          const edit = args[2].find(({ id }) => id === object.id)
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
        const sceneGraphDelta = createSceneGraphDelta(currentObjects)
        sceneGraphDelta.invalidates_ids = true
        return {
          kclSource: { text: 'updated construction geometry' },
          sceneGraphDelta,
          checkpointId: 7,
        }
      }
    )
    const exit = vi.fn<typeof harness.rustContext.exitSketch>(async () =>
      createSceneGraphDelta(currentObjects)
    )
    harness.rustContext.editSegments = edit
    harness.rustContext.exitSketch = exit
    return { ...harness, edit, exit }
  }

  function equipConstruction(
    harness: ReturnType<typeof createConstructionHarness>
  ) {
    harness.actor.send({ type: 'construction' })
    expect(harness.actor.getSnapshot().context.sketchSolveToolName).toBe(
      'constructionTool'
    )
    const callbacks = harness.sceneInfra.setCallbacks.mock.calls.at(-1)?.[0]
    if (!callbacks?.onClick)
      throw new Error('Construction click not registered')
    return callbacks.onClick
  }

  it.each([
    {
      name: 'line',
      segment: createLineApiObject({ id: 10, start: 1, end: 2 }),
      point: [20, 0],
    },
    {
      name: 'arc',
      segment: createArcApiObject({ id: 10, center: 1, start: 2, end: 3 }),
      point: [40 * Math.SQRT1_2, 40 * Math.SQRT1_2],
    },
    {
      name: 'circle',
      segment: createCircleApiObject({ id: 10, center: 1, start: 2 }),
      point: [0, -40],
    },
  ])(
    'equips Construction before clicking a $name',
    async ({ segment, point }) => {
      const harness = createConstructionHarness(segment)
      const onClick = equipConstruction(harness)
      await onClick(mouseEvent(point[0], point[1]))
      await vi.waitFor(() =>
        expect(harness.kclManager.updateCodeEditor).toHaveBeenCalledWith(
          'updated construction geometry',
          expect.objectContaining({ shouldAddToHistory: true }),
          expect.objectContaining({ sketchCheckpointId: 7 })
        )
      )
      expect(harness.edit.mock.calls[0][2]).toMatchObject([
        { id: 10, ctor: { construction: true } },
      ])
      expect(harness.actor.getSnapshot().context.sketchSolveToolName).toBe(
        'constructionTool'
      )
      await onClick(mouseEvent(point[0], point[1]))
      await vi.waitFor(() => expect(harness.edit).toHaveBeenCalledTimes(2))
      expect(harness.edit.mock.calls[1][2]).toMatchObject([
        { id: 10, ctor: { construction: false } },
      ])
    }
  )

  it.each([false, true])(
    'preserves selected-first conversion (keep selection: %s)',
    async (keepSelection) => {
      const { actor, edit } = createConstructionHarness()
      actor.send({ type: 'update selected ids', data: { selectedIds: [10] } })
      actor.send({ type: 'construction', keepSelection })
      await vi.waitFor(() => expect(edit).toHaveBeenCalledOnce())
      expect(edit.mock.calls[0][2]).toMatchObject([
        { id: 10, ctor: { construction: true } },
      ])
      await vi.waitFor(() =>
        expect(actor.getSnapshot().context.selectedIds).toEqual(
          keepSelection ? [10] : []
        )
      )
      expect(actor.getSnapshot().matches('move and select')).toBe(true)
    }
  )

  it.each(['switch', 'button', 'escape', 'exit'] as const)(
    'finishes a pending conversion before %s',
    async (action) => {
      const harness = createConstructionHarness()
      const { actor, edit, exit } = harness
      const apply = edit.getMockImplementation()
      if (!apply) throw new Error('Construction mock not initialized')
      let finish = () => {}
      edit.mockImplementationOnce(async (...args) => {
        await new Promise<void>((resolve) => {
          finish = resolve
        })
        return apply(...args)
      })
      const onClick = equipConstruction(harness)
      await onClick(mouseEvent(20, 0))
      if (action === 'switch') {
        actor.send({ type: 'equip tool', data: { tool: 'dimensionTool' } })
      } else {
        actor.send({ type: action === 'button' ? 'construction' : action })
      }
      expect(actor.getSnapshot().context.sketchSolveToolName).toBe(
        'constructionTool'
      )
      expect(exit).not.toHaveBeenCalled()
      await onClick(mouseEvent(20, 0))
      expect(edit).toHaveBeenCalledOnce()
      finish()
      await vi.waitFor(() => {
        if (action === 'exit') {
          expect(actor.getSnapshot().status).toBe('done')
          expect(exit).toHaveBeenCalledOnce()
        } else {
          expect(actor.getSnapshot().context.sketchSolveToolName).toBe(
            action === 'switch' ? 'dimensionTool' : null
          )
        }
      })
      expect(harness.kclManager.updateCodeEditor).toHaveBeenCalledWith(
        'updated construction geometry',
        expect.objectContaining({ shouldAddToHistory: true }),
        expect.objectContaining({ sketchCheckpointId: 7 })
      )
    }
  )

  it('abandons a pending conversion when a source edit replaces object IDs', async () => {
    const harness = createConstructionHarness()
    const { actor, edit, kclManager } = harness
    const apply = edit.getMockImplementation()
    if (!apply) throw new Error('Construction mock not initialized')
    let finish = () => {}
    edit.mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => {
        finish = resolve
      })
      return apply(...args)
    })
    const onClick = equipConstruction(harness)
    await onClick(mouseEvent(20, 0))
    const replacement = createSceneGraphDelta([
      createSketchApiObject({ id: 0, segments: [1] }),
      createPointApiObject({ id: 1, x: 500, y: 500 }),
    ])
    replacement.invalidates_ids = true
    actor.send({
      type: 'update sketch outcome',
      data: {
        sourceDelta: { text: 'external source edit' },
        sceneGraphDelta: replacement,
        updateEditor: false,
        writeToDisk: false,
      },
    })
    finish()
    await vi.waitFor(() =>
      expect(actor.getSnapshot().matches('move and select')).toBe(true)
    )
    expect(kclManager.updateCodeEditor).not.toHaveBeenCalled()
    expect(
      actor.getSnapshot().context.sketchExecOutcome?.sceneGraphDelta
    ).toEqual(replacement)
  })
})

describe('sketchSolveMachine selection clearing', () => {
  it('clears the selection when an equipped child tool completes', () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const { actor } = createSketchSolveHarness()

    actor.send({ type: 'equip tool', data: { tool: 'dimensionTool' } })
    expect(actor.getSnapshot().matches('using tool')).toBe(true)

    actor.send({
      type: 'update selected ids',
      data: { selectedIds: [10], duringAreaSelectIds: [11] },
    })
    expect(actor.getSnapshot().context.selectedIds).toEqual([10])
    expect(actor.getSnapshot().context.duringAreaSelectIds).toEqual([11])

    actor.send({ type: CHILD_TOOL_DONE_EVENT })

    expect(actor.getSnapshot().matches('move and select')).toBe(true)
    expect(actor.getSnapshot().context.selectedIds).toEqual([])
    expect(actor.getSnapshot().context.duringAreaSelectIds).toEqual([])
  })

  it('keeps the selection when the equipped child tool requests it', () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const { actor } = createSketchSolveHarness()

    actor.send({
      type: 'equip tool',
      data: { tool: 'dimensionTool' },
      keepSelection: true,
    })
    actor.send({
      type: 'update selected ids',
      data: { selectedIds: [10], duringAreaSelectIds: [11] },
    })

    actor.send({ type: CHILD_TOOL_DONE_EVENT })

    expect(actor.getSnapshot().matches('move and select')).toBe(true)
    expect(actor.getSnapshot().context.selectedIds).toEqual([10])
    expect(actor.getSnapshot().context.duringAreaSelectIds).toEqual([])
  })

  it('clears the selection when constraint editing stops', () => {
    const { actor } = createSketchSolveHarness()

    actor.send({
      type: 'update selected ids',
      data: { selectedIds: [12], duringAreaSelectIds: [13] },
    })
    actor.send({
      type: 'start editing constraint',
      data: { constraintId: 12 },
    })

    actor.send({ type: 'stop editing constraint' })

    expect(actor.getSnapshot().context.editingConstraintId).toBeUndefined()
    expect(actor.getSnapshot().context.selectedIds).toEqual([])
    expect(actor.getSnapshot().context.duringAreaSelectIds).toEqual([])
  })
})

describe('sketchSolveMachine hovered tool picker', () => {
  it('equips the point tool over a standalone point', () => {
    const objects = [
      createSketchApiObject({ id: 0, segments: [1] }),
      createPointApiObject({ id: 1, x: 10, y: 10 }),
    ]
    const { actor, getPlaneIntersectPoint } = createSketchSolveHarness(objects)
    getPlaneIntersectPoint.mockReturnValue({ twoD: { x: 10, y: 10 } })

    actor.send({ type: 'pick hovered tool' })

    expect(actor.getSnapshot().matches('using tool')).toBe(true)
    expect(actor.getSnapshot().context.sketchSolveToolName).toBe('pointTool')
  })

  it('equips the line under the cursor and leaves the active line tool alone', () => {
    const objects = [
      createSketchApiObject({ id: 0, segments: [1, 2, 3] }),
      createPointApiObject({ id: 1, x: -20, y: 0, owner: 3 }),
      createPointApiObject({ id: 2, x: 20, y: 0, owner: 3 }),
      createLineApiObject({ id: 3, start: 1, end: 2 }),
    ]
    const { actor, getPlaneIntersectPoint } = createSketchSolveHarness(objects)
    getPlaneIntersectPoint.mockReturnValue({ twoD: { x: 0, y: 0 } })

    actor.send({ type: 'pick hovered tool' })

    expect(actor.getSnapshot().matches('using tool')).toBe(true)
    expect(actor.getSnapshot().context.sketchSolveToolName).toBe('lineTool')
    const childTool = actor.getSnapshot().context.childTool

    actor.send({ type: 'pick hovered tool' })

    expect(actor.getSnapshot().context.childTool).toBe(childTool)
  })

  it('equips the circle under the cursor', () => {
    const objects = [
      createSketchApiObject({ id: 0, segments: [1, 2, 3] }),
      createPointApiObject({ id: 1, x: 0, y: 0, owner: 3 }),
      createPointApiObject({ id: 2, x: 10, y: 0, owner: 3 }),
      createCircleApiObject({ id: 3, center: 1, start: 2 }),
    ]
    const { actor, getPlaneIntersectPoint } = createSketchSolveHarness(objects)
    getPlaneIntersectPoint.mockReturnValue({ twoD: { x: 0, y: 10 } })

    actor.send({ type: 'pick hovered tool' })

    expect(actor.getSnapshot().matches('using tool')).toBe(true)
    expect(actor.getSnapshot().context.sketchSolveToolName).toBe('circleTool')
  })

  it('equips the center arc tool over an arc', () => {
    const objects = [
      createSketchApiObject({ id: 0, segments: [1, 2, 3, 4] }),
      createPointApiObject({ id: 1, x: 0, y: 0, owner: 4 }),
      createPointApiObject({ id: 2, x: 10, y: 0, owner: 4 }),
      createPointApiObject({ id: 3, x: 0, y: 10, owner: 4 }),
      createArcApiObject({ id: 4, center: 1, start: 2, end: 3 }),
    ]
    const { actor, getPlaneIntersectPoint } = createSketchSolveHarness(objects)
    getPlaneIntersectPoint.mockReturnValue({
      twoD: { x: Math.SQRT1_2 * 10, y: Math.SQRT1_2 * 10 },
    })

    actor.send({ type: 'pick hovered tool' })

    expect(actor.getSnapshot().matches('using tool')).toBe(true)
    expect(actor.getSnapshot().context.sketchSolveToolName).toBe(
      'centerArcTool'
    )
  })

  it('unequips at a draft endpoint after excluding draft geometry', async () => {
    const objects = [
      createSketchApiObject({ id: 0, segments: [1, 2, 3] }),
      createPointApiObject({ id: 1, x: -20, y: 0, owner: 3 }),
      createPointApiObject({ id: 2, x: 20, y: 0, owner: 3 }),
      createLineApiObject({ id: 3, start: 1, end: 2 }),
    ]
    const { actor, getPlaneIntersectPoint } = createSketchSolveHarness(objects)
    getPlaneIntersectPoint.mockReturnValue({ twoD: { x: 20, y: 0 } })
    actor.send({ type: 'pick hovered tool' })
    actor.send({
      type: 'set draft entities',
      data: { segmentIds: [3], constraintIds: [] },
    })

    actor.send({ type: 'pick hovered tool' })

    await vi.waitFor(() => {
      expect(actor.getSnapshot().matches('move and select')).toBe(true)
    })
    expect(actor.getSnapshot().context.sketchSolveToolName).toBeNull()
  })

  it('force-equips a hovered constraint tool instead of constraining a draft line', async () => {
    const objects = [
      createSketchApiObject({ id: 0, segments: [1, 2, 3, 4, 5, 6] }),
      createPointApiObject({ id: 1, x: -20, y: 20, owner: 3 }),
      createPointApiObject({ id: 2, x: 20, y: 20, owner: 3 }),
      createLineApiObject({ id: 3, start: 1, end: 2 }),
      createPointApiObject({ id: 4, x: -20, y: 0, owner: 6 }),
      createPointApiObject({ id: 5, x: 20, y: 0, owner: 6 }),
      createLineApiObject({ id: 6, start: 4, end: 5 }),
      createHorizontalConstraintApiObject(7, 6),
    ]
    const { actor, getPlaneIntersectPoint, rustContext, scene } =
      createSketchSolveHarness(objects)
    const addConstraintSpy = vi.spyOn(rustContext, 'addConstraint')
    const deleteObjectsSpy = vi.spyOn(rustContext, 'deleteObjects')
    getPlaneIntersectPoint.mockReturnValue({ twoD: { x: 0, y: 0 } })
    actor.send({ type: 'equip tool', data: { tool: 'lineTool' } })
    actor.send({
      type: 'set draft entities',
      data: { segmentIds: [3], constraintIds: [] },
    })
    addConstraintLineHitObject(scene, 7, [
      [-20, 0],
      [20, 0],
    ])

    actor.send({ type: 'pick hovered tool' })

    await vi.waitFor(() => {
      expect(actor.getSnapshot().context.sketchSolveToolName).toBe(
        'horizontalConstraintTool'
      )
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(actor.getSnapshot().matches('using tool')).toBe(true)
    expect(addConstraintSpy).not.toHaveBeenCalled()
    expect(deleteObjectsSpy).not.toHaveBeenCalled()
  })

  it('picks a constraint tool without applying it to the current selection', async () => {
    const objects = [
      createSketchApiObject({ id: 0, segments: [1, 2, 3] }),
      createPointApiObject({ id: 1, x: -20, y: 0, owner: 3 }),
      createPointApiObject({ id: 2, x: 20, y: 0, owner: 3 }),
      createLineApiObject({ id: 3, start: 1, end: 2 }),
      createHorizontalConstraintApiObject(4, 3),
    ]
    const { actor, getPlaneIntersectPoint, rustContext, scene } =
      createSketchSolveHarness(objects)
    const addConstraintSpy = vi.spyOn(rustContext, 'addConstraint')
    const deleteObjectsSpy = vi.spyOn(rustContext, 'deleteObjects')
    getPlaneIntersectPoint.mockReturnValue({ twoD: { x: 0, y: 0 } })
    actor.send({
      type: 'update selected ids',
      data: { selectedIds: [3], duringAreaSelectIds: [] },
    })
    addConstraintLineHitObject(scene, 4, [
      [-20, 0],
      [20, 0],
    ])

    actor.send({ type: 'pick hovered tool' })

    expect(actor.getSnapshot().context.sketchSolveToolName).toBe(
      'horizontalConstraintTool'
    )
    expect(actor.getSnapshot().context.selectedIds).toEqual([])
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(addConstraintSpy).not.toHaveBeenCalled()
    expect(deleteObjectsSpy).not.toHaveBeenCalled()
  })
})
