import { partialFixture } from '@src/test-setup/partialFixture'
import * as Effect from 'effect/Effect'
import { sketchCapabilities, nativeEdit } from '@src/lib/kcl/sketch/interaction'
import { signal } from '@preact/signals-core'
import type { SketchTool, SketchCatalog } from '@src/lib/kcl/sketch/workflow'
import type { ApiObject } from '@rust/kcl-lib/bindings/FrontendApi'
import { SKETCH_SOLVE_GROUP } from '@src/clientSideScene/sceneUtils'
import type { SketchSolveInput } from '@src/lib/kcl/sketch/session'
import { Themes } from '@src/lib/theme'
import { startSketchSession } from '@src/lib/kcl/sketch/session'
import {
  createArcApiObject,
  createCircleApiObject,
  createLineApiObject,
  createMockRustContext,
  createPointApiObject,
  createSceneGraphDelta,
} from '@src/machines/sketchSolve/tools/sketchToolTestUtils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { Scene, Group, OrthographicCamera, Vector2, Vector3 } from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'

const startedSessions: Array<{ stop: () => void }> = []

afterEach(() => {
  for (const actor of startedSessions) {
    actor.stop()
  }
  startedSessions.length = 0
  vi.restoreAllMocks()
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
  scene: Scene,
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

function createSketchSolveHarness(
  objects: ApiObject[] = [],
  sketchTools?: SketchCatalog
) {
  const scene = new Scene()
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
    setCallbacks: vi.fn(),
    setOnBeforeRender: vi.fn(),
    getClientSceneScaleFactor: vi.fn(() => 1),
    getPlaneIntersectPoint() {
      const hit = getPlaneIntersectPoint()
      if (!hit) return null
      const { x, y } = hit.twoD
      return {
        twoD: new Vector2(x, y),
        intersection: {
          distance: 0,
          point: new Vector3(x, y, 0),
          object: sketchSolveGroup,
        },
      }
    },
    isAreaSelectActive: false,
    theme: Themes.Light,
  }
  const rustContext = createMockRustContext()
  const kclManager = {
    code: 'sketch001 = startSketchOn(XY)',
    source: {
      dispatch: vi.fn(),
      setHighlightRange: vi.fn(),
      updateCodeEditor: vi.fn(),
    },
    fileSettings: {
      defaultLengthUnit: 'mm' as const,
    },
    sceneInfra,
    sceneEntitiesManager: {
      initSketchSolveEntityOrientation: vi.fn(),
      removeSketchGrid: vi.fn(),
    },
    rustContext,

    setSketchSolveDiagnostics: vi.fn(),
    syncSketchSolveOutcome: vi.fn(),

    wasmInstancePromise: Promise.resolve(partialFixture<ModuleType>({})),
  }

  const actor = startSketchSession({
    document: partialFixture<SketchSolveInput['document']>(kclManager),
    sceneInfra: partialFixture<SketchSolveInput['sceneInfra']>(sceneInfra),
    rustContext,
    sceneEntitiesManager: partialFixture<
      SketchSolveInput['sceneEntitiesManager']
    >(kclManager.sceneEntitiesManager),
    sketchTools,
    initialSketchSolvePlane: null,
    sketchId: 0,
    initialSceneGraphDelta: createSceneGraphDelta(objects),
  })
  startedSessions.push(actor)

  return { actor, getPlaneIntersectPoint, rustContext, scene, kclManager }
}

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
      expect(kclManager.source.updateCodeEditor).not.toHaveBeenCalled()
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

describe('sketch selection clearing', () => {
  it('clears the selection when an equipped tool completes', async () => {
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

    actor.send({ type: 'escape' })
    await vi.waitFor(() =>
      expect(actor.getSnapshot().matches('move and select')).toBe(true)
    )

    expect(actor.getSnapshot().matches('move and select')).toBe(true)
    expect(actor.getSnapshot().context.selectedIds).toEqual([])
    expect(actor.getSnapshot().context.duringAreaSelectIds).toEqual([])
  })

  it('keeps the selection when the equipped tool requests it', async () => {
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

    actor.send({ type: 'escape' })
    await vi.waitFor(() =>
      expect(actor.getSnapshot().matches('move and select')).toBe(true)
    )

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

describe('sketch session hovered tool picker', () => {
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
    const activeTool = actor.getSnapshot().context.activeTool

    actor.send({ type: 'pick hovered tool' })

    expect(actor.getSnapshot().context.activeTool).toBe(activeTool)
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

it('ignores a stale constraint shortcut without changing the selected line', async () => {
  const { actor, rustContext } = createSketchSolveHarness(
    [
      createSketchApiObject({ id: 0, segments: [1, 2, 3] }),
      createPointApiObject({ id: 1, x: 0, y: 0, owner: 3 }),
      createPointApiObject({ id: 2, x: 20, y: 10, owner: 3 }),
      createLineApiObject({ id: 3, start: 1, end: 2 }),
    ],
    signal<readonly SketchTool[]>([])
  )
  const add = vi.spyOn(rustContext, 'addConstraint')
  actor.send({
    type: 'update selected ids',
    data: { selectedIds: [3], duringAreaSelectIds: [] },
  })
  actor.send({ type: 'equip tool', data: { tool: 'horizontalConstraintTool' } })
  await Promise.resolve()
  expect(add).not.toHaveBeenCalled()
  expect(actor.getSnapshot().context.selectedIds).toEqual([3])
  expect(actor.getSnapshot().matches('move and select')).toBe(true)
  actor.stop()
})

it('withdraws a contributed workflow when its provider is removed', async () => {
  const released = vi.fn()
  const tool: SketchTool = {
    id: 'sketch.example',
    command: {
      id: 'example',
      displayName: 'Example',
      description: 'Test input',
    },
    run: Effect.gen(function* () {
      const session = yield* sketchCapabilities('pick')
      yield* session.pick({ kind: 'point' })
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          released()
        })
      )
    ),
  }
  const catalog = signal<readonly SketchTool[]>([tool])
  const { actor } = createSketchSolveHarness([], catalog)
  actor.send({ type: 'equip tool', data: { tool: tool.id } })
  expect(actor.getSnapshot().context.sketchSolveToolName).toBe(tool.id)
  catalog.value = []
  await vi.waitFor(() =>
    expect(actor.getSnapshot().context.sketchSolveToolName).toBeNull()
  )
  expect(released).toHaveBeenCalledOnce()
  actor.stop()
})

it('drains the active edit before exiting and ignores repeated exit requests', async () => {
  const edit = Promise.withResolvers<undefined>()
  const publish = vi.fn()
  const tool: SketchTool = {
    id: 'sketch.slow',
    command: {
      id: 'slow',
      displayName: 'Slow',
      description: 'Wait for an edit',
    },
    run: Effect.gen(function* () {
      yield* nativeEdit(() => edit.promise)
      publish()
    }),
  }
  const { actor, rustContext } = createSketchSolveHarness([], signal([tool]))
  const exit = vi.fn(async () => createSceneGraphDelta([]))
  rustContext.exitSketch = exit
  actor.send({ type: 'equip tool', data: { tool: tool.id } })
  actor.send({ type: 'exit' })
  actor.send({ type: 'exit' })
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(exit).not.toHaveBeenCalled()
  edit.resolve(undefined)
  await vi.waitFor(() => expect(actor.getSnapshot().status).toBe('done'))
  expect(exit).toHaveBeenCalledOnce()
  expect(publish).toHaveBeenCalledOnce()
})

it('releases an active listener when the view stops without an exit event', async () => {
  const release = vi.fn()
  const tool: SketchTool = {
    id: 'sketch.listener',
    command: {
      id: 'listener',
      displayName: 'Listener',
      description: 'Collect scene input',
    },
    run: Effect.gen(function* () {
      const session = yield* sketchCapabilities('pick')
      yield* session.pick({ kind: 'interaction', listen: () => release })
    }),
  }
  const { actor } = createSketchSolveHarness([], signal([tool]))
  actor.send({ type: 'equip tool', data: { tool: tool.id } })
  actor.stop()
  await vi.waitFor(() => expect(release).toHaveBeenCalledOnce())
})

it('finishes a pending draft deletion before handing the scene to another tool', async () => {
  const removed = Promise.withResolvers<undefined>()
  const tool: SketchTool = {
    id: 'sketch.draft',
    command: { id: 'draft', displayName: 'Draft', description: 'Own a draft' },
    run: Effect.gen(function* () {
      const session = yield* sketchCapabilities('pick', 'draft', 'discardDraft')
      session.draft({ segmentIds: [4], constraintIds: [] })
      yield* session.pick({ kind: 'point' })
      yield* session.discardDraft
    }),
  }
  const next = { ...tool, id: 'sketch.next' as const }
  const { actor, rustContext } = createSketchSolveHarness(
    [],
    signal([tool, next])
  )
  const remove = vi
    .spyOn(rustContext, 'deleteObjects')
    .mockImplementation(async () => {
      await removed.promise
      return {
        kclSource: { text: '' },
        sceneGraphDelta: createSceneGraphDelta([]),
        checkpointId: null,
      }
    })
  actor.send({ type: 'equip tool', data: { tool: tool.id } })
  actor.send({ type: 'equip tool', data: { tool: next.id } })
  await vi.waitFor(() => expect(remove).toHaveBeenCalledOnce())
  expect(actor.getSnapshot().context.sketchSolveToolName).toBe(tool.id)
  removed.resolve(undefined)
  await vi.waitFor(() =>
    expect(actor.getSnapshot().context.sketchSolveToolName).toBe(next.id)
  )
  expect(actor.getSnapshot().context.draftEntities?.segmentIds).toEqual([4])
})

it('exits during a tool switch without activating the replacement', async () => {
  const pending = Promise.withResolvers<undefined>()
  const activate = vi.fn()
  const current: SketchTool = {
    id: 'sketch.current',
    command: {
      id: 'current',
      displayName: 'Current',
      description: 'Wait for an edit',
    },
    run: nativeEdit(() => pending.promise),
  }
  const next: SketchTool = {
    ...current,
    id: 'sketch.next',
    run: Effect.sync(() => {
      activate()
    }),
  }
  const { actor, rustContext } = createSketchSolveHarness(
    [],
    signal([current, next])
  )
  const exit = vi.fn(async () => createSceneGraphDelta([]))
  rustContext.exitSketch = exit
  actor.send({ type: 'equip tool', data: { tool: current.id } })
  actor.send({ type: 'equip tool', data: { tool: next.id } })
  actor.send({ type: 'exit' })
  expect(exit).not.toHaveBeenCalled()
  pending.resolve(undefined)
  await vi.waitFor(() => expect(actor.getSnapshot().status).toBe('done'))
  expect(exit).toHaveBeenCalledOnce()
  expect(activate).not.toHaveBeenCalled()
})
