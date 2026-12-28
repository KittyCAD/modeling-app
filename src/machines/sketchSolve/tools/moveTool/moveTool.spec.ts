import type {
  ApiConstraint,
  ApiObject,
  ExistingSegmentCtor,
  SceneGraphDelta,
  SourceDelta,
} from '@rust/kcl-lib/bindings/FrontendApi'
import type { UnitLength } from '@rust/kcl-lib/bindings/ModelingCmd'
import { InfiniteGridRenderer } from '@src/clientSideScene/InfiniteGridRenderer'
import { DISTANCE_CONSTRAINT_LABEL } from '@src/clientSideScene/sceneConstants'
import type { GridSnapOptions } from '@src/clientSideScene/gridUtils'
import type {
  OnMouseEnterLeaveArgs,
  SceneInfra,
} from '@src/clientSideScene/sceneInfra'
import { SKETCH_SOLVE_GROUP } from '@src/clientSideScene/sceneUtils'
import { emptyOperationsByModule } from '@src/lang/wasm'
import { createSettings } from '@src/lib/settings/initialSettings'
import type { Themes } from '@src/lib/theme'
import { isArray } from '@src/lib/utils'
import { segmentUtilsMap } from '@src/machines/sketchSolve/segments'
import {
  ORIGIN_TARGET,
  type SketchSolveSelectionId,
  updateSelectedIds,
} from '@src/machines/sketchSolve/sketchSolveImpl'
import {
  createOnClickCallback,
  createOnDragCallback,
  createOnDragEndCallback,
  createOnDragStartCallback,
  isPointerWithinConstraintPopupBridge,
  setUpOnDragAndSelectionClickCallbacks,
} from '@src/machines/sketchSolve/tools/moveTool/moveTool'
import type { ReadClickBindings } from '@src/registry/contracts/keymap'
import { Group, OrthographicCamera, Vector2, Vector3 } from 'three'
import type { Object3D } from 'three'
import { describe, expect, it, vi } from 'vitest'

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })

  return { promise, resolve, reject }
}

describe('constraint popup pointer ownership', () => {
  it('keeps icons reachable through their gap and dismisses outside their bounds', () => {
    const camera = new OrthographicCamera(-50, 50, 50, -50, 0.1, 100)
    camera.position.set(0, 0, 10)
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld(true)
    const scene = new Group()
    const sketchSolveGroup = new Group()
    scene.add(sketchSolveGroup)
    const icons = new Group()
    const popup = { segmentId: 3, position: [0, 0] satisfies [number, number] }
    icons.userData.constraintHoverPopup = popup
    icons.userData.hitObjects = [
      { type: 'screenRect', center: [20, 10, 0], sizePx: [12, 12] },
    ]
    sketchSolveGroup.add(icons)
    const view = {
      scene,
      camera,
      viewportSize: new Vector2(200, 200),
      sketchSolveGroup,
    }

    expect(
      isPointerWithinConstraintPopupBridge(popup, [0, 0], [10, 5], view)
    ).toBe(true)
    expect(
      isPointerWithinConstraintPopupBridge(popup, [0, 0], [20, 10], view)
    ).toBe(true)
    expect(
      isPointerWithinConstraintPopupBridge(popup, [0, 0], [35, 25], view)
    ).toBe(false)
    expect(
      isPointerWithinConstraintPopupBridge(popup, [0, 0], [-10, 0], view)
    ).toBe(false)

    // Rendered icons belonging to another segment cannot keep this popup alive.
    icons.userData.constraintHoverPopup = { segmentId: 4, position: [0, 0] }
    expect(
      isPointerWithinConstraintPopupBridge(popup, [0, 0], [10, 5], view)
    ).toBe(false)
  })
})

function createTestMouseEvent(detail = 1, shiftKey = false): MouseEvent {
  return new MouseEvent('click', {
    bubbles: true,
    cancelable: true,
    detail,
    shiftKey,
  })
}

function createOnClickDeps(objects: ApiObject[] = []) {
  return {
    getApiObjects: () => createSceneGraphDelta(objects).new_graph.objects,
    sceneInfra: {
      scene: {
        getObjectByName: vi.fn(() => null),
      },
      getClientSceneScaleFactor: vi.fn(() => 1),
    } as unknown as SceneInfra,
  }
}

function createConstraintApiObject({
  id,
  type,
  line = 3,
  arc = 3,
  segments,
  points,
  labelPosition,
}: {
  id: number
  type:
    | 'Distance'
    | 'HorizontalDistance'
    | 'VerticalDistance'
    | 'Horizontal'
    | 'Vertical'
    | 'Radius'
    | 'Diameter'
    | 'Angle'
  line?: number
  arc?: number
  segments?: Array<number | 'ORIGIN'>
  points?: Array<number | 'ORIGIN'>
  labelPosition?: {
    x: { value: number; units: 'Mm' }
    y: { value: number; units: 'Mm' }
  }
}): ApiObject {
  let constraint: ApiConstraint
  if (
    type === 'Distance' ||
    type === 'HorizontalDistance' ||
    type === 'VerticalDistance'
  ) {
    constraint = {
      type,
      segments: segments ?? [1, 2],
      distance: { value: 10, units: 'Mm' },
      ...(labelPosition ? { labelPosition } : {}),
      source: {
        expr: '10',
        is_literal: true,
      },
    }
  } else if (type === 'Radius') {
    constraint = {
      type,
      arc,
      radius: { value: 5, units: 'Mm' },
      ...(labelPosition ? { labelPosition } : {}),
      source: {
        expr: '5',
        is_literal: true,
      },
    }
  } else if (type === 'Diameter') {
    constraint = {
      type,
      arc,
      diameter: { value: 10, units: 'Mm' },
      ...(labelPosition ? { labelPosition } : {}),
      source: {
        expr: '10',
        is_literal: true,
      },
    }
  } else if (type === 'Angle') {
    constraint = {
      type,
      lines: [3, 4],
      angle: { value: 60, units: 'Deg' },
      ...(labelPosition ? { labelPosition } : {}),
      source: {
        expr: '60',
        is_literal: true,
      },
    }
  } else if (points) {
    constraint = {
      type,
      points,
    } as ApiConstraint
  } else {
    constraint = {
      type,
      line,
    } as ApiConstraint
  }

  return {
    id,
    kind: {
      type: 'Constraint',
      constraint,
    },
    label: '',
    comments: '',
    artifact_id: '0',
    source: { type: 'Simple', range: [0, 0, 0], node_path: { steps: [] } },
  }
}

function createDraggedEntityIdGetter(entityId: number | null = null) {
  return vi.fn(() => entityId)
}

function createDragSnappingDeps() {
  return {
    sceneInfra: {
      scene: {
        getObjectByName: vi.fn(() => null),
      },
      getClientSceneScaleFactor: vi.fn(() => 1),
    } as unknown as SceneInfra,
    onUpdateDragSnapping: vi.fn(),
    getIsDragActive: vi.fn(() => true),
    getActiveDragSessionId: vi.fn(() => 1),
    getLastGoodPreview: vi.fn(() => null),
    setLastGoodPreview: vi.fn(),
    getDragStartOutcome: vi.fn(() => null),
    onClearDragSnapping: vi.fn(),
    getGridSnapOptions: vi.fn<() => GridSnapOptions | undefined>(
      () => undefined
    ),
  }
}

function setUpMoveToolCallbacks({
  apiObjects = [],
  hoveredId = null,
  selectedIds = [],
  isAreaSelectActive = false,
  sketchId = 0,
  showNonVisualConstraints = false,
  constraintHoverPopups = [],
  snapToGrid = false,
  getSceneObjectByName,
  selectionKeymap,
}: {
  apiObjects?: ApiObject[]
  hoveredId?: number | null
  selectedIds?: Array<SketchSolveSelectionId>
  isAreaSelectActive?: boolean
  sketchId?: number
  showNonVisualConstraints?: boolean
  constraintHoverPopups?: Array<{
    segmentId: number
    position: [number, number]
  }>
  snapToGrid?: boolean
  getSceneObjectByName?: (name: string) => Object3D | null
  selectionKeymap?: ReadClickBindings
}) {
  let callbacks: Record<string, unknown> = {}
  const gridRenderer = snapToGrid ? new InfiniteGridRenderer() : null
  if (gridRenderer) {
    vi.spyOn(gridRenderer, 'getPixelsPerBaseUnit').mockReturnValue(100)
  }
  const scene = new Group()
  const getObjectByName = vi
    .spyOn(scene, 'getObjectByName')
    .mockImplementation(
      (name: string) =>
        getSceneObjectByName?.(name) ??
        (name === 'InfiniteGridRenderer'
          ? (gridRenderer ?? undefined)
          : undefined)
    )
  let planeIntersectPoint = {
    twoD: new Vector2(0, 0),
    threeD: new Vector3(0, 0, 0),
  }
  const camera = new OrthographicCamera(-50, 50, 50, -50, 0.1, 1000)
  camera.position.z = 10
  camera.lookAt(0, 0, 0)
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()

  const sceneInfra = {
    setCallbacks: vi.fn((nextCallbacks) => {
      callbacks = nextCallbacks as Record<string, unknown>
    }),
    scene,
    camControls: { camera },
    renderer: {
      domElement: {
        clientWidth: 100,
        clientHeight: 100,
      },
      getDrawingBufferSize: vi.fn((target: Vector2) => target.set(1_000, 800)),
    },
    getPlaneIntersectPoint: vi.fn(() => planeIntersectPoint),
    getClientSceneScaleFactor: vi.fn(() => 1),
    baseUnitMultiplier: 1,
    isAreaSelectActive,
  } as unknown as SceneInfra

  const sceneGraphObjects = apiObjects.some(
    (obj) => obj.kind.type === 'Sketch' && obj.id === sketchId
  )
    ? apiObjects
    : [createSketchApiObject({ id: sketchId }), ...apiObjects]

  const snapshot = {
    context: {
      hoveredId,
      constraintHoverPopups,
      showNonVisualConstraints,
      selectedIds,
      duringAreaSelectIds: [],
      sketchId,
      draftEntities: undefined,
      sketchExecOutcome: {
        sourceDelta: { text: 'baseline' },
        sceneGraphDelta: createSceneGraphDelta(sceneGraphObjects),
      },
    },
  }

  const self = {
    getSnapshot: vi.fn(() => snapshot),
    send: vi.fn((event: any) => {
      if (event.type === 'update hovered id') {
        snapshot.context.hoveredId = event.data.hoveredId
        if ('constraintHoverPopups' in event.data) {
          snapshot.context.constraintHoverPopups =
            event.data.constraintHoverPopups
        }
      }
      if (event.type === 'update selected ids') {
        Object.assign(
          snapshot.context,
          updateSelectedIds({
            context: snapshot.context,
            event,
          } as any)
        )
      }
      if (event.type === 'update sketch outcome') {
        snapshot.context.sketchExecOutcome = {
          sourceDelta: event.data.sourceDelta,
          sceneGraphDelta: event.data.sceneGraphDelta,
        }
      }
    }),
  }

  const settings = createSettings()
  settings.modeling.snapToGrid.user = snapToGrid
  settings.modeling.fixedSizeGrid.user = true
  settings.modeling.majorGridSpacing.user = 2
  settings.modeling.minorGridsPerMajor.user = 4
  settings.modeling.snapsPerMinor.user = 2
  const context = {
    sceneInfra,
    selectionKeymap,
    rustContext: {
      previewSketchDrag: vi.fn(),
      previewConstraintLabelDrag: vi.fn().mockResolvedValue(null),
      editSegments: vi.fn(),
      editDistanceConstraintLabelPosition: vi.fn(),
      addConstraint: vi.fn(),
      deleteObjects: vi.fn(),
      restoreSketchCheckpoint: vi.fn(),
      sketchExecuteMock: vi.fn(),
      settingsActor: {
        send: vi.fn(),
        getSnapshot: vi.fn(() => ({
          context: settings,
        })),
      },
    },
    document: {
      fileSettings: {
        defaultLengthUnit: 'mm' as UnitLength,
      },
      source: { currentSketchCheckpointId: 99 },
    },
  }

  setUpOnDragAndSelectionClickCallbacks({ self, context } as any)

  if (typeof callbacks.onMove !== 'function') {
    throw new Error('Move tool did not register an onMove callback')
  }
  if (typeof callbacks.onDragStart !== 'function') {
    throw new Error('Move tool did not register an onDragStart callback')
  }
  if (typeof callbacks.onDragEnd !== 'function') {
    throw new Error('Move tool did not register an onDragEnd callback')
  }
  if (typeof callbacks.onDrag !== 'function') {
    throw new Error('Move tool did not register an onDrag callback')
  }
  if (typeof callbacks.onAreaSelect !== 'function') {
    throw new Error('Move tool did not register an onAreaSelect callback')
  }
  if (typeof callbacks.onClick !== 'function') {
    throw new Error('Move tool did not register an onClick callback')
  }
  if (typeof callbacks.onMouseDownSelection !== 'function') {
    throw new Error(
      'Move tool did not register an onMouseDownSelection callback'
    )
  }

  return {
    onMouseLeave: callbacks.onMouseLeave as (
      args: OnMouseEnterLeaveArgs
    ) => void,
    onMouseDownSelection: callbacks.onMouseDownSelection as () => boolean,
    onClick: callbacks.onClick as (args: {
      mouseEvent: MouseEvent
      intersectionPoint?: { twoD: Vector2; threeD: Vector3 }
      intersects: Array<unknown>
      selected?: Group
    }) => Promise<void>,
    onMove: callbacks.onMove as (args: {
      intersectionPoint: { twoD: Vector2; threeD: Vector3 }
    }) => void,
    onDragStart: callbacks.onDragStart as (args: {
      intersectionPoint: { twoD: Vector2; threeD: Vector3 }
      mouseEvent: MouseEvent
      intersects: Array<unknown>
      selected?: Group
    }) => void,
    onDrag: callbacks.onDrag as (args: {
      intersectionPoint: { twoD: Vector2; threeD: Vector3 }
      mouseEvent: MouseEvent
      intersects: Array<unknown>
      selected?: Group
    }) => Promise<void>,
    onDragEnd: callbacks.onDragEnd as (args: {
      intersectionPoint?: Partial<{ twoD: Vector2; threeD: Vector3 }>
      mouseEvent: MouseEvent
      intersects: Array<unknown>
      selected?: Group
    }) => Promise<void>,
    onAreaSelect: callbacks.onAreaSelect as (args: {
      mouseEvent?: MouseEvent
      startPoint: { twoD: Vector2; threeD: Vector3 }
      currentPoint: { twoD: Vector2; threeD: Vector3 }
    }) => void,
    setPlaneIntersectPoint: (twoD: Vector2) => {
      planeIntersectPoint = {
        twoD,
        threeD: new Vector3(twoD.x, twoD.y, 0),
      }
    },
    sceneInfra,
    getObjectByName,
    rustContext: context.rustContext,
    send: self.send,
  }
}

/**
 * Helper function to create a point segment group for testing.
 * Uses the same function that creates point segments in production,
 * ensuring tests match the actual runtime structure.
 */
function createPointSegmentGroup({
  segmentId,
}: {
  segmentId: number
  theme?: Themes
  scale?: number
}): Group {
  const result = segmentUtilsMap.PointSegment.init({
    apiObject: {
      id: segmentId,
      kind: {
        type: 'Segment',
        segment: {
          type: 'Point',
          position: {
            x: { value: 0, units: 'Mm' },
            y: { value: 0, units: 'Mm' },
          },
          ctor: null,
          owner: null,
          freedom: 'Free',
          constraints: [],
        },
      },
      label: '',
      comments: '',
      artifact_id: '0',
      source: { type: 'Simple', range: [0, 0, 0], node_path: null },
    },
    input: {
      type: 'Point',
      position: {
        x: { type: 'Var', value: 0, units: 'Mm' },
        y: { type: 'Var', value: 0, units: 'Mm' },
      },
    },
    id: segmentId,
    isConstruction: false,
  })
  if (result instanceof Group) {
    return result
  }
  throw new Error('Failed to create point segment group')
}

function createControlPointSplineSegmentGroup({
  segmentId,
  pointCount,
}: {
  segmentId: number
  pointCount: number
}): Group {
  const result = segmentUtilsMap.ControlPointSplineSegment.init({
    apiObject: {
      id: segmentId,
      kind: {
        type: 'Segment',
        segment: {
          type: 'ControlPointSpline',
          controls: Array.from({ length: pointCount }, (_, index) => index + 1),
          degree: Math.min(3, Math.max(1, pointCount - 1)),
          ctor: {
            type: 'ControlPointSpline',
            points: Array.from({ length: pointCount }, () => ({
              x: { type: 'Var', value: 0, units: 'Mm' },
              y: { type: 'Var', value: 0, units: 'Mm' },
            })),
            construction: false,
          },
          ctor_applicable: false,
          construction: false,
        },
      },
      label: '',
      comments: '',
      artifact_id: '0',
      source: { type: 'Simple', range: [0, 0, 0], node_path: null },
    },
    input: {
      type: 'ControlPointSpline',
      points: Array.from({ length: pointCount }, () => ({
        x: { type: 'Var', value: 0, units: 'Mm' },
        y: { type: 'Var', value: 0, units: 'Mm' },
      })),
      construction: false,
    },
    id: segmentId,
    isConstruction: false,
  })
  if (result instanceof Group) {
    return result
  }
  throw new Error('Failed to create control point spline segment group')
}

describe('createOnDragStartCallback', () => {
  it('captures the sketch and checkpoint and dismisses the constraint hover popup', () => {
    const setLastGoodPreview = vi.fn()
    const setDragStartOutcome = vi.fn()
    const setPreDragCheckpointId = vi.fn()
    const beginDragSession = vi.fn()
    const getCurrentSketchOutcome = vi.fn(() => ({
      kclSource: { text: 'baseline' },
      sceneGraphDelta: createSceneGraphDelta([]),
    }))
    const getCurrentCommittedCheckpointId = vi.fn(() => 12)
    const dismissConstraintHoverPopup = vi.fn()
    const getDraggedEntityId = vi.fn(() => null)
    const onUpdateHoveredId = vi.fn()

    const callback = createOnDragStartCallback({
      setLastGoodPreview,
      setDragStartOutcome,
      setPreDragCheckpointId,
      beginDragSession,
      getCurrentSketchOutcome,
      getCurrentCommittedCheckpointId,
      dismissConstraintHoverPopup,
      getDraggedEntityId,
      onUpdateHoveredId,
    })

    callback()

    expect(dismissConstraintHoverPopup).toHaveBeenCalledOnce()
    expect(beginDragSession).toHaveBeenCalledOnce()
    expect(setLastGoodPreview).toHaveBeenCalledWith(null)
    expect(setDragStartOutcome).toHaveBeenCalledWith({
      kclSource: { text: 'baseline' },
      sceneGraphDelta: createSceneGraphDelta([]),
    })
    expect(setPreDragCheckpointId).toHaveBeenCalledWith(12)
  })
})

/**
 * Helper function to create an ApiObject representing a point segment for testing.
 * Uses the same structure as production code to ensure tests match runtime behavior.
 */
function createPointApiObject({
  id,
  x = 0,
  y = 0,
  owner = null,
}: {
  id: number
  x?: number
  y?: number
  owner?: number | null
}): ApiObject {
  return {
    id,
    kind: {
      type: 'Segment',
      segment: {
        type: 'Point',
        position: {
          x: { value: x, units: 'Mm' },
          y: { value: y, units: 'Mm' },
        },
        ctor: null,
        owner,
        freedom: 'Free',
        constraints: [],
      },
    },
    label: '',
    comments: '',
    artifact_id: '0',
    source: { type: 'Simple', range: [0, 0, 0], node_path: null },
  }
}

function createArcApiObject({
  id,
  center,
  start,
  end,
}: {
  id: number
  center: number
  start: number
  end: number
}): ApiObject {
  return {
    id,
    kind: {
      type: 'Segment',
      segment: {
        type: 'Arc',
        center,
        start,
        end,
        ctor: {
          type: 'Arc',
          center: {
            x: { type: 'Var', value: 0, units: 'Mm' },
            y: { type: 'Var', value: 0, units: 'Mm' },
          },
          start: {
            x: { type: 'Var', value: 0, units: 'Mm' },
            y: { type: 'Var', value: 0, units: 'Mm' },
          },
          end: {
            x: { type: 'Var', value: 0, units: 'Mm' },
            y: { type: 'Var', value: 0, units: 'Mm' },
          },
        },
        ctor_applicable: false,
        construction: false,
      },
    },
    label: '',
    comments: '',
    artifact_id: '0',
    source: { type: 'Simple', range: [0, 0, 0], node_path: null },
  }
}

function createCircleApiObject({
  id,
  center,
  start,
}: {
  id: number
  center: number
  start: number
}): ApiObject {
  return {
    id,
    kind: {
      type: 'Segment',
      segment: {
        type: 'Circle',
        center,
        start,
        ctor: {
          type: 'Circle',
          center: {
            x: { type: 'Var', value: 0, units: 'Mm' },
            y: { type: 'Var', value: 0, units: 'Mm' },
          },
          start: {
            x: { type: 'Var', value: 0, units: 'Mm' },
            y: { type: 'Var', value: 0, units: 'Mm' },
          },
          construction: false,
        },
        ctor_applicable: false,
        construction: false,
      },
    },
    label: '',
    comments: '',
    artifact_id: '0',
    source: { type: 'Simple', range: [0, 0, 0], node_path: null },
  }
}

function createSketchApiObject({ id }: { id: number }): ApiObject {
  return {
    id,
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

function createLineApiObject({
  id,
  start,
  end,
  owner,
}: {
  id: number
  start: number
  end: number
  owner?: number
}): ApiObject {
  return {
    id,
    kind: {
      type: 'Segment',
      segment: {
        type: 'Line',
        start,
        end,
        owner,
        ctor: {
          type: 'Line',
          start: {
            x: { type: 'Var', value: 0, units: 'Mm' },
            y: { type: 'Var', value: 0, units: 'Mm' },
          },
          end: {
            x: { type: 'Var', value: 0, units: 'Mm' },
            y: { type: 'Var', value: 0, units: 'Mm' },
          },
        },
        ctor_applicable: false,
        construction: false,
      },
    },
    label: '',
    comments: '',
    artifact_id: '0',
    source: { type: 'Simple', range: [0, 0, 0], node_path: null },
  }
}

function createControlPointSplineApiObject({
  id,
  controls,
}: {
  id: number
  controls: number[]
}): ApiObject {
  return {
    id,
    kind: {
      type: 'Segment',
      segment: {
        type: 'ControlPointSpline',
        controls,
        degree: Math.min(3, Math.max(1, controls.length - 1)),
        ctor: {
          type: 'ControlPointSpline',
          points: controls.map(() => ({
            x: { type: 'Var', value: 0, units: 'Mm' },
            y: { type: 'Var', value: 0, units: 'Mm' },
          })),
          construction: false,
        },
        ctor_applicable: false,
        construction: false,
      },
    },
    label: '',
    comments: '',
    artifact_id: '0',
    source: { type: 'Simple', range: [0, 0, 0], node_path: null },
  }
}

/**
 * Helper function to create a SceneGraphDelta for testing.
 */
// Helper to create a minimal valid SceneGraphDelta for testing
// In tests, we only care about the objects array, so we provide minimal valid values for other fields
// The objects array is indexed by object ID, so we need to create a sparse array
function createSceneGraphDelta(objects: Array<ApiObject>): SceneGraphDelta {
  // Create a sparse array where objects are placed at their ID index
  // This matches how the real code accesses objects: objects[id]
  const objectsArray: Array<ApiObject> = []
  for (const obj of objects) {
    objectsArray[obj.id] = obj
  }

  return {
    new_graph: {
      project: 0,
      file: 0,
      version: 0,
      objects: objectsArray,
      settings: {
        highlight_edges: false,
        enable_ssao: false,
        show_grid: false,
        replay: null,
        project_directory: null,
        current_file: null,
        fixed_size_grid: true,
        geometry_only: false,
      },
      sketch_mode: null,
    },
    new_objects: [],
    invalidates_ids: false,
    exec_outcome: {
      issues: [],
      variables: {},
      operations: emptyOperationsByModule(),
      artifactGraph: { map: {}, itemCount: 0 },
      namedViews: null,
      filenames: {},
      defaultPlanes: null,
      refactorMetadata: [],
      engineSceneGeneration: 0,
    },
  }
}

describe('createOnDragCallback', () => {
  it.each([
    'Distance',
    'HorizontalDistance',
    'VerticalDistance',
    'Radius',
    'Diameter',
    'Angle',
  ] as const)(
    'should edit a dragged %s constraint label instead of editing segments',
    async (constraintType) => {
      const setIsSolveInProgress = vi.fn()
      const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
      const setLastSuccessfulDragFromPoint = vi.fn()
      const getDraggedEntityId = createDraggedEntityIdGetter(8)
      const distanceConstraint = createConstraintApiObject({
        id: 8,
        type: constraintType,
      })
      const sceneGraphDelta = createSceneGraphDelta([distanceConstraint])
      const getContextData = vi.fn(() => ({
        selectedIds: [],
        sketchId: 2,
        sketchExecOutcome: { sceneGraphDelta },
      }))
      const editSegments = vi.fn()
      const editDistanceConstraintLabelPosition = vi.fn(async () => ({
        kclSource: { text: 'updated' },
        sceneGraphDelta,
      }))
      const onNewSketchOutcome = vi.fn()
      const getDefaultLengthUnit = vi.fn((): UnitLength => 'mm')
      const getJsAppSettings = vi.fn(() => Promise.resolve({}))

      const callback = createOnDragCallback({
        getIsSolveInProgress: vi.fn(() => false),
        setIsSolveInProgress,
        getLastSuccessfulDragFromPoint,
        setLastSuccessfulDragFromPoint,
        getDraggedEntityId,
        getContextData,
        editSegments,
        editDistanceConstraintLabelPosition,
        onNewSketchOutcome,
        getDefaultLengthUnit,
        getJsAppSettings,
        ...createDragSnappingDeps(),
      })

      await callback({
        intersectionPoint: {
          twoD: new Vector2(12.3456, 20.1234),
          threeD: new Vector3(12.3456, 20.1234, 0),
        },
        selected: undefined,
        mouseEvent: createTestMouseEvent(),
        intersects: [],
      })

      expect(editSegments).not.toHaveBeenCalled()
      expect(editDistanceConstraintLabelPosition).toHaveBeenCalledWith(
        0,
        2,
        8,
        {
          x: { value: 12.35, units: 'Mm' },
          y: { value: 20.12, units: 'Mm' },
        },
        {}
      )
      expect(onNewSketchOutcome).toHaveBeenCalledWith({
        kclSource: { text: 'updated' },
        sceneGraphDelta,
        writeToDisk: false,
        suppressExecOutcomeIssues: true,
      })
      expect(setIsSolveInProgress).toHaveBeenCalledWith(true)
      expect(setIsSolveInProgress).toHaveBeenCalledWith(false)
    }
  )

  it.each(['Distance', 'HorizontalDistance', 'VerticalDistance'] as const)(
    'should move explicit %s constraint labels in the transient drag preview',
    async (constraintType) => {
      const setIsSolveInProgress = vi.fn()
      const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
      const setLastSuccessfulDragFromPoint = vi.fn()
      const getDraggedEntityId = createDraggedEntityIdGetter(3)
      const point1 = createPointApiObject({ id: 1, x: 0, y: 0, owner: 3 })
      const point2 = createPointApiObject({ id: 2, x: 10, y: 0, owner: 3 })
      const line = createLineApiObject({ id: 3, start: 1, end: 2 })
      const distanceConstraint = createConstraintApiObject({
        id: 8,
        type: constraintType,
        segments: [1, 2],
        labelPosition: {
          x: { value: 5, units: 'Mm' },
          y: { value: 4, units: 'Mm' },
        },
      })
      const sceneGraphDelta = createSceneGraphDelta([
        point1,
        point2,
        line,
        distanceConstraint,
      ])
      const updatedPoint1 = createPointApiObject({
        id: 1,
        x: 2,
        y: 3,
        owner: 3,
      })
      const updatedPoint2 = createPointApiObject({
        id: 2,
        x: 12,
        y: 3,
        owner: 3,
      })
      const updatedSceneGraphDelta = createSceneGraphDelta([
        updatedPoint1,
        updatedPoint2,
        line,
        distanceConstraint,
      ])
      const getContextData = vi.fn(() => ({
        selectedIds: [3],
        sketchId: 2,
        sketchExecOutcome: { sceneGraphDelta },
      }))
      const editSegments = vi.fn(async () => ({
        kclSource: { text: 'segments updated' },
        sceneGraphDelta: updatedSceneGraphDelta,
      }))
      const editDistanceConstraintLabelPosition = vi.fn()
      const onNewSketchOutcome = vi.fn()

      const callback = createOnDragCallback({
        getIsSolveInProgress: vi.fn(() => false),
        setIsSolveInProgress,
        getLastSuccessfulDragFromPoint,
        setLastSuccessfulDragFromPoint,
        getDraggedEntityId,
        getContextData,
        editSegments,
        editDistanceConstraintLabelPosition,
        onNewSketchOutcome,
        getDefaultLengthUnit: vi.fn((): UnitLength => 'mm'),
        getJsAppSettings: vi.fn(() => Promise.resolve({})),
        ...createDragSnappingDeps(),
      })

      await callback({
        intersectionPoint: {
          twoD: new Vector2(2, 3),
          threeD: new Vector3(2, 3, 0),
        },
        selected: undefined,
        mouseEvent: createTestMouseEvent(),
        intersects: [],
      })

      const lineBodyDragAnchors = [
        {
          segmentId: 3,
          target: {
            x: { value: 2, units: 'Mm' },
            y: { value: 3, units: 'Mm' },
          },
        },
      ]

      expect(editSegments).toHaveBeenCalledWith(
        0,
        2,
        [
          {
            id: 3,
            ctor: {
              type: 'Line',
              start: {
                x: { type: 'Var', value: 2, units: 'Mm' },
                y: { type: 'Var', value: 3, units: 'Mm' },
              },
              end: {
                x: { type: 'Var', value: 12, units: 'Mm' },
                y: { type: 'Var', value: 3, units: 'Mm' },
              },
            },
          },
        ],
        {},
        [],
        lineBodyDragAnchors
      )
      expect(editDistanceConstraintLabelPosition).not.toHaveBeenCalled()
      const previewOutcome = onNewSketchOutcome.mock.calls[0]?.[0]
      expect(previewOutcome.kclSource).toEqual({ text: 'segments updated' })
      expect(previewOutcome.sceneGraphDelta.new_graph.objects[8]).toMatchObject(
        {
          kind: {
            type: 'Constraint',
            constraint: {
              type: constraintType,
              labelPosition: {
                x: { value: 7, units: 'Mm' },
                y: { value: 7, units: 'Mm' },
              },
            },
          },
        }
      )
      expect(previewOutcome).toMatchObject({
        writeToDisk: false,
        suppressExecOutcomeIssues: true,
      })
      expect(updatedSceneGraphDelta.new_graph.objects[8]).toMatchObject({
        kind: {
          constraint: {
            labelPosition: {
              x: { value: 5, units: 'Mm' },
              y: { value: 4, units: 'Mm' },
            },
          },
        },
      })
    }
  )

  it.each([
    ['Arc', 'Radius'],
    ['Arc', 'Diameter'],
    ['Circle', 'Radius'],
    ['Circle', 'Diameter'],
  ] as const)(
    'should move a circular label with a dragged %s body and %s constraint',
    async (segmentType, constraintType) => {
      const setIsSolveInProgress = vi.fn()
      const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
      const setLastSuccessfulDragFromPoint = vi.fn()
      const getDraggedEntityId = createDraggedEntityIdGetter(3)
      const center = createPointApiObject({ id: 1, x: 0, y: 0, owner: 3 })
      const start = createPointApiObject({ id: 2, x: 10, y: 0, owner: 3 })
      const end = createPointApiObject({ id: 4, x: 0, y: 10, owner: 3 })
      const circularSegment =
        segmentType === 'Arc'
          ? createArcApiObject({ id: 3, center: 1, start: 2, end: 4 })
          : createCircleApiObject({ id: 3, center: 1, start: 2 })
      const circularConstraint = createConstraintApiObject({
        id: 8,
        type: constraintType,
        arc: 3,
        labelPosition: {
          x: { value: 5, units: 'Mm' },
          y: { value: 4, units: 'Mm' },
        },
      })
      const circularPoints =
        segmentType === 'Arc' ? [center, start, end] : [center, start]
      const sceneGraphDelta = createSceneGraphDelta([
        ...circularPoints,
        circularSegment,
        circularConstraint,
      ])
      const updatedCenter = createPointApiObject({
        id: 1,
        x: 2,
        y: 3,
        owner: 3,
      })
      const updatedStart = createPointApiObject({
        id: 2,
        x: 12,
        y: 3,
        owner: 3,
      })
      const updatedEnd = createPointApiObject({
        id: 4,
        x: 2,
        y: 13,
        owner: 3,
      })
      const updatedCircularPoints =
        segmentType === 'Arc'
          ? [updatedCenter, updatedStart, updatedEnd]
          : [updatedCenter, updatedStart]
      const updatedSceneGraphDelta = createSceneGraphDelta([
        ...updatedCircularPoints,
        circularSegment,
        circularConstraint,
      ])
      const getContextData = vi.fn(() => ({
        selectedIds: [3],
        sketchId: 2,
        sketchExecOutcome: { sceneGraphDelta },
      }))
      const editSegments = vi.fn(async () => ({
        kclSource: { text: 'segments updated' },
        sceneGraphDelta: updatedSceneGraphDelta,
      }))
      const editDistanceConstraintLabelPosition = vi.fn(async () => ({
        kclSource: { text: 'label updated' },
        sceneGraphDelta: updatedSceneGraphDelta,
      }))
      const onNewSketchOutcome = vi.fn()

      const callback = createOnDragCallback({
        getIsSolveInProgress: vi.fn(() => false),
        setIsSolveInProgress,
        getLastSuccessfulDragFromPoint,
        setLastSuccessfulDragFromPoint,
        getDraggedEntityId,
        getContextData,
        editSegments,
        editDistanceConstraintLabelPosition,
        onNewSketchOutcome,
        getDefaultLengthUnit: vi.fn((): UnitLength => 'mm'),
        getJsAppSettings: vi.fn(() => Promise.resolve({})),
        ...createDragSnappingDeps(),
      })

      await callback({
        intersectionPoint: {
          twoD: new Vector2(2, 3),
          threeD: new Vector3(2, 3, 0),
        },
        selected: undefined,
        mouseEvent: createTestMouseEvent(),
        intersects: [],
      })

      expect(editDistanceConstraintLabelPosition).not.toHaveBeenCalled()
      expect((editSegments as any).mock.calls[0]?.[5]).toEqual([
        {
          segmentId: 3,
          target: {
            x: { value: 2, units: 'Mm' },
            y: { value: 3, units: 'Mm' },
          },
        },
      ])
      const previewOutcome = onNewSketchOutcome.mock.calls[0]?.[0]
      expect(previewOutcome).toMatchObject({
        kclSource: { text: 'segments updated' },
        writeToDisk: false,
        suppressExecOutcomeIssues: true,
      })
      expect(previewOutcome.sceneGraphDelta.new_graph.objects[8]).toMatchObject(
        {
          kind: {
            type: 'Constraint',
            constraint: {
              type: constraintType,
              labelPosition: {
                x: { value: 7, units: 'Mm' },
                y: { value: 7, units: 'Mm' },
              },
            },
          },
        }
      )
      expect(updatedSceneGraphDelta.new_graph.objects[8]).toMatchObject({
        kind: {
          constraint: {
            labelPosition: {
              x: { value: 5, units: 'Mm' },
              y: { value: 4, units: 'Mm' },
            },
          },
        },
      })
    }
  )

  it('should move a diameter label when a dragged line moves its coincident circle center', async () => {
    const lineStart = createPointApiObject({ id: 1, x: 0, y: 0, owner: 3 })
    const lineEnd = createPointApiObject({ id: 2, x: 10, y: 0, owner: 3 })
    const line = createLineApiObject({ id: 3, start: 1, end: 2 })
    const center = createPointApiObject({ id: 4, x: 10, y: 0, owner: 6 })
    const circleStart = createPointApiObject({
      id: 5,
      x: 15,
      y: 0,
      owner: 6,
    })
    const circle = createCircleApiObject({ id: 6, center: 4, start: 5 })
    const diameterConstraint = createConstraintApiObject({
      id: 8,
      type: 'Diameter',
      arc: 6,
      labelPosition: {
        x: { value: 10, units: 'Mm' },
        y: { value: 6, units: 'Mm' },
      },
    })
    const coincidentConstraint = {
      id: 9,
      kind: {
        type: 'Constraint',
        constraint: {
          type: 'Coincident',
          segments: [2, 4],
        },
      },
      label: '',
      comments: '',
      artifact_id: '0',
      source: { type: 'Simple', range: [0, 0, 0], node_path: null },
    } as ApiObject
    const sceneGraphDelta = createSceneGraphDelta([
      lineStart,
      lineEnd,
      line,
      center,
      circleStart,
      circle,
      diameterConstraint,
      coincidentConstraint,
    ])
    const updatedSceneGraphDelta = createSceneGraphDelta([
      createPointApiObject({ id: 1, x: 2, y: 3, owner: 3 }),
      createPointApiObject({ id: 2, x: 12, y: 3, owner: 3 }),
      line,
      createPointApiObject({ id: 4, x: 12, y: 3, owner: 6 }),
      createPointApiObject({ id: 5, x: 17, y: 3, owner: 6 }),
      circle,
      diameterConstraint,
      coincidentConstraint,
    ])
    const editSegments = vi.fn(async () => ({
      kclSource: { text: 'segments updated' },
      sceneGraphDelta: updatedSceneGraphDelta,
    }))
    const editDistanceConstraintLabelPosition = vi.fn()
    const onNewSketchOutcome = vi.fn()

    const callback = createOnDragCallback({
      getIsSolveInProgress: vi.fn(() => false),
      setIsSolveInProgress: vi.fn(),
      getLastSuccessfulDragFromPoint: vi.fn(() => new Vector2(0, 0)),
      setLastSuccessfulDragFromPoint: vi.fn(),
      getDraggedEntityId: createDraggedEntityIdGetter(3),
      getContextData: vi.fn(() => ({
        selectedIds: [3],
        sketchId: 2,
        sketchExecOutcome: { sceneGraphDelta },
      })),
      editSegments,
      editDistanceConstraintLabelPosition,
      onNewSketchOutcome,
      getDefaultLengthUnit: vi.fn((): UnitLength => 'mm'),
      getJsAppSettings: vi.fn(() => Promise.resolve({})),
      ...createDragSnappingDeps(),
    })

    await callback({
      intersectionPoint: {
        twoD: new Vector2(2, 3),
        threeD: new Vector3(2, 3, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    expect(editDistanceConstraintLabelPosition).not.toHaveBeenCalled()
    const previewOutcome = onNewSketchOutcome.mock.calls[0]?.[0]
    expect(previewOutcome.sceneGraphDelta.new_graph.objects[8]).toMatchObject({
      kind: {
        constraint: {
          type: 'Diameter',
          labelPosition: {
            x: { value: 12, units: 'Mm' },
            y: { value: 9, units: 'Mm' },
          },
        },
      },
    })
    expect(updatedSceneGraphDelta.new_graph.objects[8]).toMatchObject({
      kind: {
        constraint: {
          labelPosition: {
            x: { value: 10, units: 'Mm' },
            y: { value: 6, units: 'Mm' },
          },
        },
      },
    })
  })

  it('should prevent concurrent drag operations to avoid race conditions', async () => {
    const getIsSolveInProgress = vi.fn(() => true) // Already in progress
    const setIsSolveInProgress = vi.fn()
    const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
    const setLastSuccessfulDragFromPoint = vi.fn()
    const getDraggedEntityId = createDraggedEntityIdGetter()
    const getContextData = vi.fn(() => ({
      selectedIds: [],
      sketchId: 0,
      sketchExecOutcome: undefined,
    }))
    const editSegments = vi.fn()
    const onNewSketchOutcome = vi.fn()
    const getDefaultLengthUnit = vi.fn((): UnitLength => 'mm')
    const getJsAppSettings = vi.fn(() => Promise.resolve({}))

    const callback = createOnDragCallback({
      getIsSolveInProgress,
      setIsSolveInProgress,
      getLastSuccessfulDragFromPoint,
      setLastSuccessfulDragFromPoint,
      getDraggedEntityId,
      getContextData,
      editSegments,
      onNewSketchOutcome,
      getDefaultLengthUnit,
      getJsAppSettings,
      ...createDragSnappingDeps(),
    })

    await callback({
      intersectionPoint: {
        twoD: new Vector2(10, 20),
        threeD: new Vector3(10, 20, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    // Should return early without calling editSegments
    expect(editSegments).not.toHaveBeenCalled()
    expect(setIsSolveInProgress).not.toHaveBeenCalled()
  })

  it('should ignore drag updates after the drag has been invalidated', async () => {
    const setIsSolveInProgress = vi.fn()
    const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
    const setLastSuccessfulDragFromPoint = vi.fn()
    const getDraggedEntityId = createDraggedEntityIdGetter(5)
    const pointObject = createPointApiObject({ id: 5 })
    const sceneGraphDelta = createSceneGraphDelta([pointObject])
    const getContextData = vi.fn(() => ({
      selectedIds: [5],
      sketchId: 0,
      sketchExecOutcome: { sceneGraphDelta },
    }))
    const editSegments = vi.fn()
    const onNewSketchOutcome = vi.fn()
    const getDefaultLengthUnit = vi.fn((): UnitLength => 'mm')
    const getJsAppSettings = vi.fn(() => Promise.resolve({}))
    const dragSnappingDeps = createDragSnappingDeps()
    dragSnappingDeps.getIsDragActive.mockReturnValue(false)

    const callback = createOnDragCallback({
      getIsSolveInProgress: vi.fn(() => false),
      setIsSolveInProgress,
      getLastSuccessfulDragFromPoint,
      setLastSuccessfulDragFromPoint,
      getDraggedEntityId,
      getContextData,
      editSegments,
      onNewSketchOutcome,
      getDefaultLengthUnit,
      getJsAppSettings,
      ...dragSnappingDeps,
    })

    await callback({
      intersectionPoint: {
        twoD: new Vector2(10, 20),
        threeD: new Vector3(10, 20, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    expect(editSegments).not.toHaveBeenCalled()
    expect(onNewSketchOutcome).not.toHaveBeenCalled()
    expect(setIsSolveInProgress).not.toHaveBeenCalled()
  })

  it('should clear dragged entity id and call onComplete once', async () => {
    const getDraggedEntityId = vi.fn(() => 5)
    const setDraggedEntityId = vi.fn()
    const invalidateDragSession = vi.fn()
    const onComplete = vi.fn(async () => {})

    const callback = createOnDragEndCallback({
      getDraggedEntityId,
      setDraggedEntityId,
      invalidateDragSession,
      onComplete,
    })

    await callback({
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    expect(invalidateDragSession).toHaveBeenCalledTimes(1)
    expect(setDraggedEntityId).toHaveBeenCalledWith(null)
    expect(onComplete).toHaveBeenCalledTimes(1)
  })
  it('should clear dragging state even when no element is currently being dragged', async () => {
    const getDraggedEntityId = vi.fn(() => null)
    const setDraggedEntityId = vi.fn()
    const invalidateDragSession = vi.fn()

    const callback = createOnDragEndCallback({
      getDraggedEntityId,
      setDraggedEntityId,
      invalidateDragSession,
      onComplete: async () => {},
    })

    await callback({
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    // Should still clear the dragging state even if no element was being dragged
    // This ensures state is always clean after drag ends
    expect(invalidateDragSession).toHaveBeenCalledTimes(1)
    expect(setDraggedEntityId).toHaveBeenCalledWith(null)
  })

  it('does not add a duplicate coincident constraint when re-snapping near the same line midpoint', async () => {
    const lineTargetStart = createPointApiObject({
      id: 1,
      x: 60,
      y: 30,
      owner: 10,
    })
    const lineTargetEnd = createPointApiObject({
      id: 2,
      x: 60,
      y: 70,
      owner: 10,
    })
    const lineTarget = createLineApiObject({ id: 10, start: 1, end: 2 })
    const draggedStart = createPointApiObject({
      id: 3,
      x: 20,
      y: 50,
      owner: 11,
    })
    const draggedPoint = createPointApiObject({
      id: 4,
      x: 50,
      y: 55,
      owner: 11,
    })
    const draggedLine = createLineApiObject({ id: 11, start: 3, end: 4 })
    const coincidentConstraint = {
      id: 20,
      kind: {
        type: 'Constraint',
        constraint: {
          type: 'Coincident',
          segments: [4, 10],
        },
      },
      label: '',
      comments: '',
      artifact_id: '0',
      source: { type: 'Simple', range: [0, 0, 0] },
    } as ApiObject

    const {
      onMouseDownSelection,
      setPlaneIntersectPoint,
      onDragStart,
      onDragEnd,
      rustContext,
      send,
    } = setUpMoveToolCallbacks({
      apiObjects: [
        lineTargetStart,
        lineTargetEnd,
        lineTarget,
        draggedStart,
        draggedPoint,
        draggedLine,
        coincidentConstraint,
      ],
      hoveredId: 4,
      selectedIds: [4],
    })

    const editResult = {
      kclSource: { text: 'edited' },
      sceneGraphDelta: createSceneGraphDelta([
        lineTargetStart,
        lineTargetEnd,
        lineTarget,
        draggedStart,
        draggedPoint,
        draggedLine,
        coincidentConstraint,
      ]),
      checkpointId: 123,
    }
    ;(rustContext.editSegments as any).mockResolvedValue(editResult)
    ;(rustContext.addConstraint as any).mockResolvedValue({
      kclSource: { text: 'midpoint' },
      sceneGraphDelta: editResult.sceneGraphDelta,
      checkpointId: 124,
    })

    setPlaneIntersectPoint(new Vector2(50, 55))
    expect(onMouseDownSelection()).toBe(true)

    onDragStart({
      intersectionPoint: {
        twoD: new Vector2(50, 55),
        threeD: new Vector3(50, 55, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    await onDragEnd({
      intersectionPoint: {
        twoD: new Vector2(58, 55),
        threeD: new Vector3(58, 55, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    expect(rustContext.editSegments).toHaveBeenCalledOnce()
    expect(rustContext.editSegments.mock.calls[0]?.[4]).toBe(true)
    expect(rustContext.addConstraint).toHaveBeenCalledOnce()
    expect(rustContext.addConstraint.mock.calls[0]?.[2]).toEqual({
      type: 'Midpoint',
      point: 4,
      segment: 10,
    })
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'update sketch outcome',
        data: expect.objectContaining({
          sourceDelta: { text: 'midpoint' },
          sceneGraphDelta: editResult.sceneGraphDelta,
          checkpointId: 124,
        }),
      })
    )
  })

  it('commits a line drag and its cross-line distance label in one segment edit', async () => {
    const line1Start = createPointApiObject({ id: 1, x: 0, y: 0, owner: 3 })
    const line1End = createPointApiObject({ id: 2, x: 10, y: 0, owner: 3 })
    const line1 = createLineApiObject({ id: 3, start: 1, end: 2 })
    const line3Start = createPointApiObject({ id: 4, x: 20, y: 0, owner: 6 })
    const line3End = createPointApiObject({ id: 5, x: 0, y: 10, owner: 6 })
    const line3 = createLineApiObject({ id: 6, start: 4, end: 5 })
    const distanceConstraint = createConstraintApiObject({
      id: 8,
      type: 'Distance',
      segments: [1, 5],
      labelPosition: {
        x: { value: 5, units: 'Mm' },
        y: { value: 5, units: 'Mm' },
      },
    })
    const previewDelta = createSceneGraphDelta([
      createPointApiObject({ id: 1, x: 2, y: 3, owner: 3 }),
      createPointApiObject({ id: 2, x: 12, y: 3, owner: 3 }),
      line1,
      line3Start,
      createPointApiObject({ id: 5, x: 2, y: 13, owner: 6 }),
      line3,
      distanceConstraint,
    ])
    const secondPreviewDelta = createSceneGraphDelta([
      createPointApiObject({ id: 1, x: 4, y: 6, owner: 3 }),
      createPointApiObject({ id: 2, x: 14, y: 6, owner: 3 }),
      line1,
      line3Start,
      createPointApiObject({ id: 5, x: 4, y: 16, owner: 6 }),
      line3,
      distanceConstraint,
    ])
    const slowPreviewDelta = createSceneGraphDelta([
      createPointApiObject({ id: 1, x: 4.00001, y: 6.00001, owner: 3 }),
      createPointApiObject({ id: 2, x: 14.00001, y: 6.00001, owner: 3 }),
      line1,
      line3Start,
      createPointApiObject({ id: 5, x: 4.00001, y: 16.00001, owner: 6 }),
      line3,
      distanceConstraint,
    ])
    const committedConstraint = createConstraintApiObject({
      id: 8,
      type: 'Distance',
      segments: [1, 5],
      labelPosition: {
        x: { value: 9, units: 'Mm' },
        y: { value: 11, units: 'Mm' },
      },
    })
    const committedDelta = createSceneGraphDelta([
      createPointApiObject({ id: 1, x: 4, y: 6, owner: 3 }),
      createPointApiObject({ id: 2, x: 14, y: 6, owner: 3 }),
      line1,
      line3Start,
      createPointApiObject({ id: 5, x: 4, y: 16, owner: 6 }),
      line3,
      committedConstraint,
    ])
    const {
      onMouseDownSelection,
      setPlaneIntersectPoint,
      sceneInfra,
      onDragStart,
      onDrag,
      onDragEnd,
      rustContext,
    } = setUpMoveToolCallbacks({
      apiObjects: [
        line1Start,
        line1End,
        line1,
        line3Start,
        line3End,
        line3,
        distanceConstraint,
      ],
      hoveredId: 3,
      selectedIds: [3],
    })
    ;(rustContext.previewSketchDrag as any)
      .mockResolvedValueOnce({
        kclSource: { text: 'preview geometry' },
        sceneGraphDelta: previewDelta,
        checkpointId: null,
      })
      .mockResolvedValueOnce({
        kclSource: { text: 'second preview geometry' },
        sceneGraphDelta: secondPreviewDelta,
        checkpointId: null,
      })
      .mockResolvedValueOnce({
        kclSource: { text: 'slow preview geometry' },
        sceneGraphDelta: slowPreviewDelta,
        checkpointId: null,
      })
    ;(rustContext.editSegments as any).mockResolvedValueOnce({
      kclSource: { text: 'committed geometry and label' },
      sceneGraphDelta: committedDelta,
      checkpointId: 123,
    })

    vi.spyOn(sceneInfra, 'getClientSceneScaleFactor').mockReturnValue(0.1)
    setPlaneIntersectPoint(new Vector2(5, 0))
    expect(onMouseDownSelection()).toBe(true)
    onDragStart({
      intersectionPoint: {
        twoD: new Vector2(0, 0),
        threeD: new Vector3(0, 0, 0),
      },
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })
    await onDrag({
      intersectionPoint: {
        twoD: new Vector2(2, 3),
        threeD: new Vector3(2, 3, 0),
      },
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })
    await onDrag({
      intersectionPoint: {
        twoD: new Vector2(4, 6),
        threeD: new Vector3(4, 6, 0),
      },
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })
    await onDrag({
      intersectionPoint: {
        twoD: new Vector2(4.00001, 6.00001),
        threeD: new Vector3(4.00001, 6.00001, 0),
      },
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })
    await onDragEnd({
      intersectionPoint: {
        twoD: new Vector2(4.00001, 6.00001),
        threeD: new Vector3(4.00001, 6.00001, 0),
      },
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    expect(rustContext.previewSketchDrag).toHaveBeenCalledTimes(3)
    expect(rustContext.editSegments).toHaveBeenCalledOnce()
    expect(rustContext.editSegments.mock.calls[0]?.[4]).toBe(true)
    expect(rustContext.editSegments.mock.calls[0]?.[6]).toBe(true)
    expect(rustContext.editSegments.mock.calls[0]?.[8]).toEqual([
      {
        constraintId: 8,
        labelPosition: {
          x: { value: 9, units: 'Mm' },
          y: { value: 11, units: 'Mm' },
        },
      },
    ])
    expect(
      rustContext.editDistanceConstraintLabelPosition
    ).not.toHaveBeenCalled()
  })

  it('restores the pre-drag checkpoint before committing the last good preview after an invalid release', async () => {
    const draggedPoint = createPointApiObject({
      id: 4,
      x: 20,
      y: 10,
      owner: 11,
    })
    const draggedStart = createPointApiObject({
      id: 3,
      x: 10,
      y: 0,
      owner: 11,
    })
    const draggedLine = createLineApiObject({ id: 11, start: 3, end: 4 })

    const { onDragStart, onDrag, onDragEnd, rustContext, send } =
      setUpMoveToolCallbacks({
        apiObjects: [draggedStart, draggedPoint, draggedLine],
        hoveredId: 4,
        selectedIds: [4],
      })

    const validPreviewDelta = createSceneGraphDelta([
      draggedStart,
      createPointApiObject({ id: 4, x: 30, y: 10, owner: 11 }),
      draggedLine,
    ])
    const invalidPreviewDelta = createSceneGraphDelta([
      draggedStart,
      createPointApiObject({ id: 4, x: 500, y: 500, owner: 11 }),
      draggedLine,
    ])
    invalidPreviewDelta.exec_outcome.issues = [
      {
        message: 'Sketch solver failed to find a solution',
        severity: 'Warning',
        sourceRange: [0, 0, 0],
      } as any,
    ]
    const restoreResult = {
      kclSource: { text: 'baseline' },
      sceneGraphDelta: createSceneGraphDelta([
        draggedStart,
        draggedPoint,
        draggedLine,
      ]),
    }
    const committedResult = {
      kclSource: { text: 'committed' },
      sceneGraphDelta: validPreviewDelta,
      checkpointId: 123,
    }
    ;(rustContext.previewSketchDrag as any)
      .mockResolvedValueOnce({
        kclSource: { text: 'valid preview' },
        sceneGraphDelta: validPreviewDelta,
        checkpointId: null,
      })
      .mockResolvedValueOnce({
        kclSource: { text: 'invalid preview' },
        sceneGraphDelta: invalidPreviewDelta,
        checkpointId: null,
      })
    ;(rustContext.editSegments as any).mockResolvedValueOnce(committedResult)
    ;(rustContext.restoreSketchCheckpoint as any).mockResolvedValue(
      restoreResult
    )

    onDragStart({
      intersectionPoint: {
        twoD: new Vector2(20, 10),
        threeD: new Vector3(20, 10, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    await onDrag({
      intersectionPoint: {
        twoD: new Vector2(30, 10),
        threeD: new Vector3(30, 10, 0),
      },
      selected: undefined,
      mouseEvent: new MouseEvent('click', { shiftKey: true }),
      intersects: [],
    })

    await onDrag({
      intersectionPoint: {
        twoD: new Vector2(40, 10),
        threeD: new Vector3(40, 10, 0),
      },
      selected: undefined,
      mouseEvent: new MouseEvent('click', { shiftKey: true }),
      intersects: [],
    })

    await onDragEnd({
      intersectionPoint: {
        twoD: new Vector2(40, 10),
        threeD: new Vector3(40, 10, 0),
      },
      selected: undefined,
      mouseEvent: new MouseEvent('click', { shiftKey: true }),
      intersects: [],
    })

    expect(rustContext.restoreSketchCheckpoint).toHaveBeenCalledWith(99)
    expect(rustContext.previewSketchDrag).toHaveBeenCalledTimes(2)
    expect(rustContext.editSegments).toHaveBeenCalledOnce()
    expect(rustContext.editSegments.mock.calls[0]?.[2]).toEqual(
      rustContext.previewSketchDrag.mock.calls[0]?.[1]
    )
    expect(rustContext.editSegments.mock.calls[0]?.[4]).toBe(true)
    expect(rustContext.editSegments.mock.calls[0]?.[6]).toBe(true)
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'update sketch outcome',
        data: expect.objectContaining({
          sourceDelta: committedResult.kclSource,
          sceneGraphDelta: committedResult.sceneGraphDelta,
          checkpointId: 123,
        }),
      })
    )
  })

  it('restores the baseline instead of committing a snapped invalid release when there is no last good preview', async () => {
    const draggedPoint = createPointApiObject({
      id: 4,
      x: 20,
      y: 10,
      owner: 11,
    })
    const draggedStart = createPointApiObject({
      id: 3,
      x: 10,
      y: 0,
      owner: 11,
    })
    const draggedLine = createLineApiObject({ id: 11, start: 3, end: 4 })

    const { onDragStart, onDrag, onDragEnd, rustContext, send } =
      setUpMoveToolCallbacks({
        apiObjects: [draggedStart, draggedPoint, draggedLine],
        hoveredId: 4,
        selectedIds: [4],
      })

    const invalidPreviewDelta = createSceneGraphDelta([
      draggedStart,
      createPointApiObject({ id: 4, x: 500, y: 500, owner: 11 }),
      draggedLine,
    ])
    invalidPreviewDelta.exec_outcome.issues = [
      {
        message: 'Sketch solver failed to find a solution',
        severity: 'Warning',
        sourceRange: [0, 0, 0],
      } as any,
    ]
    const restoreResult = {
      kclSource: { text: 'baseline' },
      sceneGraphDelta: createSceneGraphDelta([
        draggedStart,
        draggedPoint,
        draggedLine,
      ]),
    }
    ;(rustContext.previewSketchDrag as any).mockResolvedValueOnce({
      kclSource: { text: 'invalid preview' },
      sceneGraphDelta: invalidPreviewDelta,
      checkpointId: null,
    })
    ;(rustContext.restoreSketchCheckpoint as any).mockResolvedValue(
      restoreResult
    )

    onDragStart({
      intersectionPoint: {
        twoD: new Vector2(20, 10),
        threeD: new Vector3(20, 10, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    await onDrag({
      intersectionPoint: {
        twoD: new Vector2(20, 2),
        threeD: new Vector3(20, 2, 0),
      },
      selected: undefined,
      mouseEvent: new MouseEvent('click', { shiftKey: true }),
      intersects: [],
    })

    await onDragEnd({
      intersectionPoint: {
        twoD: new Vector2(20, 0),
        threeD: new Vector3(20, 0, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    expect(rustContext.restoreSketchCheckpoint).toHaveBeenCalledWith(99)
    expect(rustContext.previewSketchDrag).toHaveBeenCalledOnce()
    expect(rustContext.editSegments).not.toHaveBeenCalled()
    expect(rustContext.addConstraint).not.toHaveBeenCalled()
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'update sketch outcome',
        data: expect.objectContaining({
          sourceDelta: restoreResult.kclSource,
          sceneGraphDelta: restoreResult.sceneGraphDelta,
          checkpointId: 99,
        }),
      })
    )
  })

  it('recommits the last good preview when the final drag-end commit returns issues', async () => {
    const draggedPoint = createPointApiObject({
      id: 4,
      x: 20,
      y: 10,
      owner: 11,
    })
    const draggedStart = createPointApiObject({
      id: 3,
      x: 10,
      y: 0,
      owner: 11,
    })
    const draggedLine = createLineApiObject({ id: 11, start: 3, end: 4 })

    const { onDragStart, onDrag, onDragEnd, rustContext, send } =
      setUpMoveToolCallbacks({
        apiObjects: [draggedStart, draggedPoint, draggedLine],
        hoveredId: 4,
        selectedIds: [4],
      })

    const validPreviewDelta = createSceneGraphDelta([
      draggedStart,
      createPointApiObject({ id: 4, x: 30, y: 10, owner: 11 }),
      draggedLine,
    ])
    const invalidCommittedDelta = createSceneGraphDelta([
      draggedStart,
      createPointApiObject({ id: 4, x: 500, y: 500, owner: 11 }),
      draggedLine,
    ])
    invalidCommittedDelta.exec_outcome.issues = [
      {
        message: 'Sketch solver failed to find a solution',
        severity: 'Warning',
        sourceRange: [0, 0, 0],
      } as any,
    ]
    const restoreResult = {
      kclSource: { text: 'baseline' },
      sceneGraphDelta: createSceneGraphDelta([
        draggedStart,
        draggedPoint,
        draggedLine,
      ]),
    }
    const recoveredCommit = {
      kclSource: { text: 'recovered commit' },
      sceneGraphDelta: validPreviewDelta,
      checkpointId: 123,
    }
    ;(rustContext.previewSketchDrag as any).mockResolvedValueOnce({
      kclSource: { text: 'valid preview' },
      sceneGraphDelta: validPreviewDelta,
      checkpointId: null,
    })
    ;(rustContext.editSegments as any)
      .mockResolvedValueOnce({
        kclSource: { text: 'invalid final' },
        sceneGraphDelta: invalidCommittedDelta,
        checkpointId: null,
      })
      .mockResolvedValueOnce(recoveredCommit)
    ;(rustContext.restoreSketchCheckpoint as any).mockResolvedValue(
      restoreResult
    )

    onDragStart({
      intersectionPoint: {
        twoD: new Vector2(20, 10),
        threeD: new Vector3(20, 10, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    await onDrag({
      intersectionPoint: {
        twoD: new Vector2(30, 10),
        threeD: new Vector3(30, 10, 0),
      },
      selected: undefined,
      mouseEvent: new MouseEvent('click', { shiftKey: true }),
      intersects: [],
    })

    await onDragEnd({
      intersectionPoint: {
        twoD: new Vector2(30, 10),
        threeD: new Vector3(30, 10, 0),
      },
      selected: undefined,
      mouseEvent: new MouseEvent('click', { shiftKey: true }),
      intersects: [],
    })

    expect(rustContext.restoreSketchCheckpoint).toHaveBeenCalledWith(99)
    expect(rustContext.previewSketchDrag).toHaveBeenCalledOnce()
    expect(rustContext.editSegments).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'update sketch outcome',
        data: expect.objectContaining({
          sourceDelta: recoveredCommit.kclSource,
          sceneGraphDelta: recoveredCommit.sceneGraphDelta,
          checkpointId: 123,
        }),
      })
    )
  })

  it('recommits the last good preview when the final drag-end commit is missing a checkpoint', async () => {
    const draggedPoint = createPointApiObject({
      id: 4,
      x: 20,
      y: 10,
      owner: 11,
    })
    const draggedStart = createPointApiObject({
      id: 3,
      x: 10,
      y: 0,
      owner: 11,
    })
    const draggedLine = createLineApiObject({ id: 11, start: 3, end: 4 })

    const { onDragStart, onDrag, onDragEnd, rustContext, send } =
      setUpMoveToolCallbacks({
        apiObjects: [draggedStart, draggedPoint, draggedLine],
        hoveredId: 4,
        selectedIds: [4],
      })

    const validPreviewDelta = createSceneGraphDelta([
      draggedStart,
      createPointApiObject({ id: 4, x: 30, y: 10, owner: 11 }),
      draggedLine,
    ])
    const restoreResult = {
      kclSource: { text: 'baseline' },
      sceneGraphDelta: createSceneGraphDelta([
        draggedStart,
        draggedPoint,
        draggedLine,
      ]),
    }
    const recoveredCommit = {
      kclSource: { text: 'recovered commit' },
      sceneGraphDelta: validPreviewDelta,
      checkpointId: 123,
    }
    ;(rustContext.previewSketchDrag as any).mockResolvedValueOnce({
      kclSource: { text: 'valid preview' },
      sceneGraphDelta: validPreviewDelta,
      checkpointId: null,
    })
    ;(rustContext.editSegments as any)
      .mockResolvedValueOnce({
        kclSource: { text: 'missing checkpoint final' },
        sceneGraphDelta: validPreviewDelta,
        checkpointId: null,
      })
      .mockResolvedValueOnce(recoveredCommit)
    ;(rustContext.restoreSketchCheckpoint as any).mockResolvedValue(
      restoreResult
    )

    onDragStart({
      intersectionPoint: {
        twoD: new Vector2(20, 10),
        threeD: new Vector3(20, 10, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    await onDrag({
      intersectionPoint: {
        twoD: new Vector2(30, 10),
        threeD: new Vector3(30, 10, 0),
      },
      selected: undefined,
      mouseEvent: new MouseEvent('click', { shiftKey: true }),
      intersects: [],
    })

    await onDragEnd({
      intersectionPoint: {
        twoD: new Vector2(30, 10),
        threeD: new Vector3(30, 10, 0),
      },
      selected: undefined,
      mouseEvent: new MouseEvent('click', { shiftKey: true }),
      intersects: [],
    })

    expect(rustContext.restoreSketchCheckpoint).toHaveBeenCalledWith(99)
    expect(rustContext.previewSketchDrag).toHaveBeenCalledOnce()
    expect(rustContext.editSegments).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'update sketch outcome',
        data: expect.objectContaining({
          sourceDelta: recoveredCommit.kclSource,
          sceneGraphDelta: recoveredCommit.sceneGraphDelta,
          checkpointId: 123,
        }),
      })
    )
  })

  it('waits for an in-flight preview solve to settle before finalizing drag end', async () => {
    const draggedPoint = createPointApiObject({
      id: 4,
      x: 20,
      y: 10,
      owner: 11,
    })
    const draggedStart = createPointApiObject({
      id: 3,
      x: 10,
      y: 0,
      owner: 11,
    })
    const draggedLine = createLineApiObject({ id: 11, start: 3, end: 4 })

    const { onDragStart, onDrag, onDragEnd, rustContext, send } =
      setUpMoveToolCallbacks({
        apiObjects: [draggedStart, draggedPoint, draggedLine],
        hoveredId: 4,
        selectedIds: [4],
      })

    const validPreviewDelta = createSceneGraphDelta([
      draggedStart,
      createPointApiObject({ id: 4, x: 30, y: 10, owner: 11 }),
      draggedLine,
    ])
    const invalidPreviewDelta = createSceneGraphDelta([
      draggedStart,
      createPointApiObject({ id: 4, x: 500, y: 500, owner: 11 }),
      draggedLine,
    ])
    invalidPreviewDelta.exec_outcome.issues = [
      {
        message: 'Sketch solver failed to find a solution',
        severity: 'Warning',
        sourceRange: [0, 0, 0],
      } as any,
    ]
    const deferredInvalidPreview = createDeferred<{
      kclSource: SourceDelta
      sceneGraphDelta: SceneGraphDelta
      checkpointId: number | null
    }>()
    const committedResult = {
      kclSource: { text: 'committed' },
      sceneGraphDelta: validPreviewDelta,
      checkpointId: 123,
    }
    ;(rustContext.previewSketchDrag as any)
      .mockResolvedValueOnce({
        kclSource: { text: 'valid preview' },
        sceneGraphDelta: validPreviewDelta,
        checkpointId: null,
      })
      .mockImplementationOnce(() => deferredInvalidPreview.promise)
    ;(rustContext.editSegments as any).mockResolvedValueOnce(committedResult)

    onDragStart({
      intersectionPoint: {
        twoD: new Vector2(20, 10),
        threeD: new Vector3(20, 10, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    await onDrag({
      intersectionPoint: {
        twoD: new Vector2(30, 10),
        threeD: new Vector3(30, 10, 0),
      },
      selected: undefined,
      mouseEvent: new MouseEvent('click', { shiftKey: true }),
      intersects: [],
    })

    const pendingInvalidDrag = onDrag({
      intersectionPoint: {
        twoD: new Vector2(40, 10),
        threeD: new Vector3(40, 10, 0),
      },
      selected: undefined,
      mouseEvent: new MouseEvent('click', { shiftKey: true }),
      intersects: [],
    })

    await Promise.resolve()
    expect(rustContext.previewSketchDrag).toHaveBeenCalledTimes(2)
    expect(rustContext.editSegments).not.toHaveBeenCalled()

    const pendingDragEnd = onDragEnd({
      intersectionPoint: {
        twoD: new Vector2(40, 10),
        threeD: new Vector3(40, 10, 0),
      },
      selected: undefined,
      mouseEvent: new MouseEvent('click', { shiftKey: true }),
      intersects: [],
    })

    await Promise.resolve()

    expect(send).not.toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'update sketch outcome',
        data: expect.objectContaining({
          sourceDelta: committedResult.kclSource,
        }),
      })
    )

    deferredInvalidPreview.resolve({
      kclSource: { text: 'invalid preview' },
      sceneGraphDelta: invalidPreviewDelta,
      checkpointId: null,
    })

    await pendingInvalidDrag
    await pendingDragEnd

    expect(rustContext.editSegments).toHaveBeenCalledOnce()
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'update sketch outcome',
        data: expect.objectContaining({
          sourceDelta: committedResult.kclSource,
          sceneGraphDelta: committedResult.sceneGraphDelta,
          checkpointId: 123,
        }),
      })
    )
  })

  describe('releasing a point drag', () => {
    function pointer(x: number, y: number, shiftKey = false) {
      return {
        intersectionPoint: {
          twoD: new Vector2(x, y),
          threeD: new Vector3(x, y, 0),
        },
        mouseEvent: createTestMouseEvent(1, shiftKey),
        intersects: [],
      }
    }

    function startDrag(snapTarget?: ApiObject) {
      const start = createPointApiObject({ id: 3, x: 10, y: 0, owner: 11 })
      const line = createLineApiObject({ id: 11, start: 3, end: 4 })
      const objectsAt = (x: number, y: number) => [
        start,
        createPointApiObject({ id: 4, x, y, owner: 11 }),
        line,
        ...(snapTarget ? [snapTarget] : []),
      ]
      const callbacks = setUpMoveToolCallbacks({
        apiObjects: objectsAt(20, 10),
        hoveredId: 4,
        selectedIds: [4],
        snapToGrid: true,
      })
      const { rustContext, onDrag, onDragEnd } = callbacks
      const baseline = {
        kclSource: { text: 'baseline' },
        sceneGraphDelta: createSceneGraphDelta(objectsAt(20, 10)),
      }
      const visible = {
        kclSource: { text: 'visible preview' },
        sceneGraphDelta: createSceneGraphDelta(objectsAt(30, 10)),
      }
      rustContext.restoreSketchCheckpoint.mockResolvedValue(baseline)
      rustContext.editSegments.mockResolvedValue({
        ...visible,
        checkpointId: 123,
      })
      callbacks.setPlaneIntersectPoint(new Vector2(20, 10))
      expect(callbacks.onMouseDownSelection()).toBe(true)
      callbacks.onDragStart(pointer(20, 10))

      async function showPreview() {
        rustContext.previewSketchDrag.mockResolvedValueOnce(visible)
        await onDrag(pointer(30, 10, !snapTarget))
      }

      async function releaseDuringPreview(event: ReturnType<typeof pointer>) {
        const pending = createDeferred<typeof visible>()
        const started = createDeferred<undefined>()
        rustContext.previewSketchDrag.mockImplementationOnce(() => {
          started.resolve(undefined)
          return pending.promise
        })
        const drag = onDrag(event)
        await started.promise
        const release = onDragEnd(event)
        pending.resolve({
          kclSource: { text: 'late preview' },
          sceneGraphDelta: createSceneGraphDelta(objectsAt(40, 10)),
        })
        await Promise.all([drag, release])
      }

      return {
        ...callbacks,
        baseline,
        visible,
        showPreview,
        releaseDuringPreview,
      }
    }

    const visibleEdit = {
      id: 4,
      ctor: {
        type: 'Point',
        position: {
          x: { type: 'Var', value: 30, units: 'Mm' },
          y: { type: 'Var', value: 10, units: 'Mm' },
        },
      },
    }

    it('restores the checkpoint before retrying the visible pose after a commit error', async () => {
      const { onDragEnd, rustContext, send, visible, showPreview } = startDrag()
      await showPreview()
      const { editSegments, restoreSketchCheckpoint } = rustContext
      editSegments.mockRejectedValueOnce(new Error('commit failed'))

      await onDragEnd(pointer(30, 10, true))

      expect(restoreSketchCheckpoint).toHaveBeenCalledWith(99)
      expect(editSegments).toHaveBeenCalledTimes(2)
      const [commit, retry] = editSegments.mock.invocationCallOrder
      const [restore] = restoreSketchCheckpoint.mock.invocationCallOrder
      expect(commit).toBeLessThan(restore)
      expect(restore).toBeLessThan(retry)
      expect(editSegments.mock.calls[1]?.[2]).toEqual([visibleEdit])
      expect(send).toHaveBeenLastCalledWith({
        type: 'update sketch outcome',
        data: {
          sourceDelta: visible.kclSource,
          sceneGraphDelta: visible.sceneGraphDelta,
          checkpointId: 123,
        },
      })
    })

    it('shows the restored baseline when retrying a failed commit also fails', async () => {
      const { onDragEnd, rustContext, send, baseline, showPreview } =
        startDrag()
      await showPreview()
      rustContext.editSegments.mockRejectedValue(new Error('commit failed'))

      await onDragEnd(pointer(30, 10, true))

      expect(rustContext.restoreSketchCheckpoint).toHaveBeenCalledWith(99)
      expect(rustContext.editSegments).toHaveBeenCalledTimes(2)
      expect(
        rustContext.restoreSketchCheckpoint.mock.invocationCallOrder.at(-1)
      ).toBeGreaterThan(rustContext.editSegments.mock.invocationCallOrder[1])
      expect(send).toHaveBeenLastCalledWith({
        type: 'update sketch outcome',
        data: {
          sourceDelta: baseline.kclSource,
          sceneGraphDelta: baseline.sceneGraphDelta,
          checkpointId: 99,
        },
      })
    })

    it('commits the visible pose when a later grid snap is pending on release', async () => {
      const { rustContext, send, visible, showPreview, releaseDuringPreview } =
        startDrag()
      await showPreview()
      await releaseDuringPreview(pointer(40.37, 10.62))

      expect(rustContext.editSegments).toHaveBeenCalledOnce()
      expect(rustContext.editSegments.mock.calls[0]?.[2]).toEqual([visibleEdit])
      expect(send).toHaveBeenLastCalledWith({
        type: 'update sketch outcome',
        data: {
          sourceDelta: visible.kclSource,
          sceneGraphDelta: visible.sceneGraphDelta,
          checkpointId: 123,
        },
      })
    })

    it('keeps the visible point snap when a later preview is pending on release', async () => {
      const target = createPointApiObject({ id: 8, x: 30, y: 10 })
      const { rustContext, visible, showPreview, releaseDuringPreview } =
        startDrag(target)
      rustContext.addConstraint.mockResolvedValue({
        ...visible,
        checkpointId: 124,
      })
      await showPreview()
      await releaseDuringPreview(pointer(40, 10, true))

      expect(rustContext.editSegments.mock.calls[0]?.[2]).toEqual([visibleEdit])
      expect(rustContext.addConstraint.mock.calls[0]?.[2]).toEqual({
        type: 'Coincident',
        segments: [4, 8],
      })
    })

    it('keeps the baseline when the first snapped preview finishes after release', async () => {
      const { rustContext, send, releaseDuringPreview } = startDrag()
      await releaseDuringPreview(pointer(40.37, 10.62))

      expect(rustContext.editSegments).not.toHaveBeenCalled()
      expect(rustContext.addConstraint).not.toHaveBeenCalled()
      expect(send).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: 'update sketch outcome' })
      )
    })
  })

  it('commits a dragged point at the snapped grid position without adding a constraint', async () => {
    const draggedPoint = createPointApiObject({
      id: 4,
      x: 20,
      y: 10,
      owner: 11,
    })
    const draggedStart = createPointApiObject({
      id: 3,
      x: 10,
      y: 0,
      owner: 11,
    })
    const draggedLine = createLineApiObject({ id: 11, start: 3, end: 4 })

    const {
      onMouseDownSelection,
      setPlaneIntersectPoint,
      onDragStart,
      onDragEnd,
      rustContext,
    } = setUpMoveToolCallbacks({
      apiObjects: [draggedStart, draggedPoint, draggedLine],
      hoveredId: 4,
      selectedIds: [4],
      snapToGrid: true,
    })

    const editResult = {
      kclSource: { text: 'grid snapped' },
      sceneGraphDelta: createSceneGraphDelta([
        draggedStart,
        draggedPoint,
        draggedLine,
      ]),
      checkpointId: 123,
    }
    ;(rustContext.editSegments as any).mockResolvedValue(editResult)

    setPlaneIntersectPoint(new Vector2(20, 10))
    expect(onMouseDownSelection()).toBe(true)

    onDragStart({
      intersectionPoint: {
        twoD: new Vector2(20, 10),
        threeD: new Vector3(20, 10, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    await onDragEnd({
      intersectionPoint: {
        twoD: new Vector2(20.37, 10.62),
        threeD: new Vector3(20.37, 10.62, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    expect(rustContext.editSegments).toHaveBeenCalledTimes(1)
    expect(rustContext.editSegments.mock.calls[0]?.[2]).toEqual([
      {
        id: 4,
        ctor: {
          type: 'Point',
          position: {
            x: { type: 'Var', value: 20.25, units: 'Mm' },
            y: { type: 'Var', value: 10.5, units: 'Mm' },
          },
        },
      },
    ])
    expect(rustContext.addConstraint).not.toHaveBeenCalled()
  })

  it('adds a horizontal point-alignment constraint when snapping a dragged point to the x axis', async () => {
    const draggedPoint = createPointApiObject({
      id: 4,
      x: 20,
      y: 10,
      owner: 11,
    })
    const draggedStart = createPointApiObject({
      id: 3,
      x: 10,
      y: 0,
      owner: 11,
    })
    const draggedLine = createLineApiObject({ id: 11, start: 3, end: 4 })

    const {
      onMouseDownSelection,
      setPlaneIntersectPoint,
      onDragStart,
      onDragEnd,
      rustContext,
    } = setUpMoveToolCallbacks({
      apiObjects: [draggedStart, draggedPoint, draggedLine],
      hoveredId: 4,
      selectedIds: [4],
    })

    const editResult = {
      kclSource: { text: 'edited' },
      sceneGraphDelta: createSceneGraphDelta([
        draggedStart,
        draggedPoint,
        draggedLine,
      ]),
      checkpointId: 123,
    }
    const addResult = {
      kclSource: { text: 'constrained' },
      sceneGraphDelta: createSceneGraphDelta([
        draggedStart,
        draggedPoint,
        draggedLine,
      ]),
      checkpointId: 124,
    }
    ;(rustContext.editSegments as any).mockResolvedValue(editResult)
    ;(rustContext.addConstraint as any).mockResolvedValue(addResult)

    setPlaneIntersectPoint(new Vector2(20, 10))
    expect(onMouseDownSelection()).toBe(true)

    onDragStart({
      intersectionPoint: {
        twoD: new Vector2(20, 10),
        threeD: new Vector3(20, 10, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    await onDragEnd({
      intersectionPoint: {
        twoD: new Vector2(20, 1),
        threeD: new Vector3(20, 1, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    expect(rustContext.editSegments.mock.calls[0]?.[4]).toBe(true)
    expect(rustContext.addConstraint).toHaveBeenCalledTimes(1)
    expect(rustContext.addConstraint.mock.calls[0]?.[2]).toEqual({
      type: 'Horizontal',
      points: [4, 'ORIGIN'],
    })
    expect(rustContext.addConstraint.mock.calls[0]?.[4]).toBe(true)
  })

  it('carries a distance label through the final endpoint snap', async () => {
    const draggedStart = createPointApiObject({
      id: 3,
      x: 10,
      y: 10,
      owner: 11,
    })
    const draggedPoint = createPointApiObject({
      id: 4,
      x: 20,
      y: 10,
      owner: 11,
    })
    const draggedLine = createLineApiObject({ id: 11, start: 3, end: 4 })
    const otherPoint = createPointApiObject({ id: 5, x: 30, y: 10 })
    const distanceConstraint = createConstraintApiObject({
      id: 8,
      type: 'HorizontalDistance',
      segments: [4, 5],
      labelPosition: {
        x: { value: 25, units: 'Mm' },
        y: { value: 14, units: 'Mm' },
      },
    })
    const previewDelta = createSceneGraphDelta([
      draggedStart,
      createPointApiObject({ id: 4, x: 20, y: 1, owner: 11 }),
      draggedLine,
      otherPoint,
      distanceConstraint,
    ])
    const snappedConstraint = createConstraintApiObject({
      id: 8,
      type: 'HorizontalDistance',
      segments: [4, 5],
      labelPosition: {
        x: { value: 25, units: 'Mm' },
        y: { value: 9, units: 'Mm' },
      },
    })
    const snappedDelta = createSceneGraphDelta([
      draggedStart,
      createPointApiObject({ id: 4, x: 20, y: 0, owner: 11 }),
      draggedLine,
      otherPoint,
      snappedConstraint,
    ])
    const {
      onMouseDownSelection,
      setPlaneIntersectPoint,
      onDragStart,
      onDrag,
      onDragEnd,
      rustContext,
    } = setUpMoveToolCallbacks({
      apiObjects: [
        draggedStart,
        draggedPoint,
        draggedLine,
        otherPoint,
        distanceConstraint,
      ],
      hoveredId: 4,
      selectedIds: [4],
    })

    ;(rustContext.previewSketchDrag as any).mockResolvedValueOnce({
      kclSource: { text: 'preview' },
      sceneGraphDelta: previewDelta,
      checkpointId: null,
    })
    ;(rustContext.editSegments as any)
      .mockResolvedValueOnce({
        kclSource: { text: 'snapped point and label' },
        sceneGraphDelta: snappedDelta,
        checkpointId: null,
      })
      .mockResolvedValueOnce({
        kclSource: { text: 'committed snap and label' },
        sceneGraphDelta: snappedDelta,
        checkpointId: 123,
      })
    ;(rustContext.addConstraint as any).mockResolvedValue({
      kclSource: { text: 'added horizontal constraint' },
      sceneGraphDelta: snappedDelta,
      checkpointId: null,
    })

    setPlaneIntersectPoint(new Vector2(20, 10))
    expect(onMouseDownSelection()).toBe(true)
    onDragStart({
      intersectionPoint: {
        twoD: new Vector2(20, 10),
        threeD: new Vector3(20, 10, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })
    await onDrag({
      intersectionPoint: {
        twoD: new Vector2(20, 1),
        threeD: new Vector3(20, 1, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })
    await onDragEnd({
      intersectionPoint: {
        twoD: new Vector2(20, 1),
        threeD: new Vector3(20, 1, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    const expectedLabelEdit = {
      constraintId: 8,
      labelPosition: {
        x: { value: 25, units: 'Mm' },
        y: { value: 9, units: 'Mm' },
      },
    }
    expect(rustContext.previewSketchDrag).toHaveBeenCalledOnce()
    expect(rustContext.editSegments).toHaveBeenCalledTimes(2)
    expect(rustContext.editSegments.mock.calls[0]?.[4]).toBe(false)
    expect(rustContext.editSegments.mock.calls[0]?.[8]).toEqual([
      expectedLabelEdit,
    ])
    expect(rustContext.addConstraint.mock.calls[0]?.[4]).toBe(false)
    expect(rustContext.editSegments.mock.calls[1]?.[2]).toEqual([])
    expect(rustContext.editSegments.mock.calls[1]?.[4]).toBe(true)
    expect(rustContext.editSegments.mock.calls[1]?.[8]).toEqual([
      expectedLabelEdit,
    ])
    expect(
      rustContext.editDistanceConstraintLabelPosition
    ).not.toHaveBeenCalled()
  })

  it('does not add a duplicate horizontal point-alignment constraint when re-snapping to the x axis', async () => {
    const draggedPoint = createPointApiObject({
      id: 4,
      x: 20,
      y: 10,
      owner: 11,
    })
    const draggedStart = createPointApiObject({
      id: 3,
      x: 10,
      y: 0,
      owner: 11,
    })
    const draggedLine = createLineApiObject({ id: 11, start: 3, end: 4 })
    const horizontalConstraint = createConstraintApiObject({
      id: 20,
      type: 'Horizontal',
      points: [4, 'ORIGIN'],
    })

    const { onDragStart, onDrag, onDragEnd, rustContext } =
      setUpMoveToolCallbacks({
        apiObjects: [
          draggedStart,
          draggedPoint,
          draggedLine,
          horizontalConstraint,
        ],
        hoveredId: 4,
        selectedIds: [4],
      })

    const editResult = {
      kclSource: { text: 'edited' },
      sceneGraphDelta: createSceneGraphDelta([
        draggedStart,
        draggedPoint,
        draggedLine,
        horizontalConstraint,
      ]),
      checkpointId: 123,
    }
    ;(rustContext.editSegments as any).mockResolvedValue(editResult)

    onDragStart({
      intersectionPoint: {
        twoD: new Vector2(20, 10),
        threeD: new Vector3(20, 10, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    rustContext.previewSketchDrag.mockResolvedValue(editResult)
    await onDrag({
      intersectionPoint: {
        twoD: new Vector2(20, 1),
        threeD: new Vector3(20, 1, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })
    await onDragEnd({
      intersectionPoint: {
        twoD: new Vector2(20, 1),
        threeD: new Vector3(20, 1, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    expect(rustContext.editSegments).toHaveBeenCalledOnce()
    expect(rustContext.editSegments.mock.calls[0]?.[4]).toBe(true)
    expect(rustContext.addConstraint).not.toHaveBeenCalled()
  })

  it('should return early when no scene graph delta is available', async () => {
    const getIsSolveInProgress = vi.fn(() => false)
    const setIsSolveInProgress = vi.fn()
    const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
    const setLastSuccessfulDragFromPoint = vi.fn()
    const getDraggedEntityId = createDraggedEntityIdGetter()
    const getContextData = vi.fn(() => ({
      selectedIds: [],
      sketchId: 0,
      sketchExecOutcome: undefined, // No scene graph delta
    }))
    const editSegments = vi.fn()
    const onNewSketchOutcome = vi.fn()
    const getDefaultLengthUnit = vi.fn((): UnitLength => 'mm')
    const getJsAppSettings = vi.fn(() => Promise.resolve({}))

    const callback = createOnDragCallback({
      getIsSolveInProgress,
      setIsSolveInProgress,
      getLastSuccessfulDragFromPoint,
      setLastSuccessfulDragFromPoint,
      getDraggedEntityId,
      getContextData,
      editSegments,
      onNewSketchOutcome,
      getDefaultLengthUnit,
      getJsAppSettings,
      ...createDragSnappingDeps(),
    })

    await callback({
      intersectionPoint: {
        twoD: new Vector2(10, 20),
        threeD: new Vector3(10, 20, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    // Should return early without calling editSegments
    expect(editSegments).not.toHaveBeenCalled()
    expect(setIsSolveInProgress).not.toHaveBeenCalled()
  })

  it('should return early when no entity is under cursor and no segments are selected', async () => {
    const getIsSolveInProgress = vi.fn(() => false)
    const setIsSolveInProgress = vi.fn()
    const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
    const setLastSuccessfulDragFromPoint = vi.fn()
    const getDraggedEntityId = createDraggedEntityIdGetter()
    const pointObject = createPointApiObject({ id: 5 })
    const sceneGraphDelta = createSceneGraphDelta([pointObject])
    const getContextData = vi.fn(() => ({
      selectedIds: [], // No selected segments
      sketchId: 0,
      sketchExecOutcome: { sceneGraphDelta },
    }))
    const editSegments = vi.fn()
    const onNewSketchOutcome = vi.fn()
    const getDefaultLengthUnit = vi.fn((): UnitLength => 'mm')
    const getJsAppSettings = vi.fn(() => Promise.resolve({}))

    const callback = createOnDragCallback({
      getIsSolveInProgress,
      setIsSolveInProgress,
      getLastSuccessfulDragFromPoint,
      setLastSuccessfulDragFromPoint,
      getDraggedEntityId,
      getContextData,
      editSegments,
      onNewSketchOutcome,
      getDefaultLengthUnit,
      getJsAppSettings,
      ...createDragSnappingDeps(),
    })

    await callback({
      intersectionPoint: {
        twoD: new Vector2(10, 20),
        threeD: new Vector3(10, 20, 0),
      },
      selected: undefined, // No entity under cursor
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    // Should return early - nothing to drag
    expect(editSegments).not.toHaveBeenCalled()
    expect(setIsSolveInProgress).not.toHaveBeenCalled()
  })

  it('should calculate drag vector from last successful drag point to current position', async () => {
    const getIsSolveInProgress = vi.fn(() => false)
    const setIsSolveInProgress = vi.fn()
    // Last successful drag was at (5, 10)
    const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(5, 10))
    const setLastSuccessfulDragFromPoint = vi.fn()
    const getDraggedEntityId = createDraggedEntityIdGetter(5)
    const pointObject = createPointApiObject({ id: 5, x: 0, y: 0 })
    const sceneGraphDelta = createSceneGraphDelta([pointObject])
    const getContextData = vi.fn(() => ({
      selectedIds: [5],
      sketchId: 0,
      sketchExecOutcome: { sceneGraphDelta },
    }))
    const editSegments = vi.fn(() =>
      Promise.resolve({
        kclSource: { text: '' },
        sceneGraphDelta: createSceneGraphDelta([pointObject]),
      })
    )
    const onNewSketchOutcome = vi.fn()
    const getDefaultLengthUnit = vi.fn((): UnitLength => 'mm')
    const getJsAppSettings = vi.fn(() => Promise.resolve({}))

    const callback = createOnDragCallback({
      getIsSolveInProgress,
      setIsSolveInProgress,
      getLastSuccessfulDragFromPoint,
      setLastSuccessfulDragFromPoint,
      getDraggedEntityId,
      getContextData,
      editSegments,
      onNewSketchOutcome,
      getDefaultLengthUnit,
      getJsAppSettings,
      ...createDragSnappingDeps(),
    })

    // Current cursor position is at (15, 25)
    await callback({
      intersectionPoint: {
        twoD: new Vector2(15, 25),
        threeD: new Vector3(15, 25, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    // Should calculate drag vector: (15, 25) - (5, 10) = (10, 15)
    // This vector is applied to segment positions
    expect(editSegments).toHaveBeenCalled()
    const editCall = editSegments.mock.calls[0] as unknown as
      | [number, number, Array<{ id: number }>, unknown]
      | undefined
    if (editCall && editCall.length > 2) {
      const segments = editCall[2]
      if (isArray(segments)) {
        expect(segments).toHaveLength(1) // One segment to edit (index 2: version, sketchId, segments, settings)
      }
    }
    // The segment should have the drag vector applied
    expect(setLastSuccessfulDragFromPoint).toHaveBeenCalledWith(
      expect.objectContaining({ x: 15, y: 25 })
    )
    // Verify it's a clone
    const callArg = setLastSuccessfulDragFromPoint.mock.calls[0]
    if (callArg && callArg.length > 0) {
      expect(callArg[0]).not.toBe(new Vector2(15, 25))
    }
  })

  it('should drag the entity under cursor when no other segments are selected', async () => {
    const getIsSolveInProgress = vi.fn(() => false)
    const setIsSolveInProgress = vi.fn()
    const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
    const setLastSuccessfulDragFromPoint = vi.fn()
    const getDraggedEntityId = createDraggedEntityIdGetter(13)
    // Create a point segment that will be under the cursor
    const pointObject = createPointApiObject({ id: 13, x: 10, y: 20 })
    const sceneGraphDelta = createSceneGraphDelta([pointObject])
    const getContextData = vi.fn(() => ({
      selectedIds: [], // No selected segments
      sketchId: 0,
      sketchExecOutcome: { sceneGraphDelta },
    }))
    const editSegments = vi.fn(() =>
      Promise.resolve({
        kclSource: { text: '' },
        sceneGraphDelta: createSceneGraphDelta([pointObject]),
      })
    )
    const onNewSketchOutcome = vi.fn()
    const getDefaultLengthUnit = vi.fn((): UnitLength => 'mm')
    const getJsAppSettings = vi.fn(() => Promise.resolve({}))

    // Create a real point segment group to use as selected
    const pointGroup = createPointSegmentGroup({ segmentId: 13 })

    const callback = createOnDragCallback({
      getIsSolveInProgress,
      setIsSolveInProgress,
      getLastSuccessfulDragFromPoint,
      setLastSuccessfulDragFromPoint,
      getDraggedEntityId,
      getContextData,
      editSegments,
      onNewSketchOutcome,
      getDefaultLengthUnit,
      getJsAppSettings,
      ...createDragSnappingDeps(),
    })

    await callback({
      intersectionPoint: {
        twoD: new Vector2(15, 25), // Drag to new position
        threeD: new Vector3(15, 25, 0),
      },
      selected: pointGroup, // Entity under cursor
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    // Should edit the segment under cursor
    expect(editSegments).toHaveBeenCalled()
    const editCall = editSegments.mock.calls[0] as unknown as
      | [number, number, Array<{ id: number }>, unknown]
      | undefined
    if (editCall && editCall.length > 2) {
      const segments = editCall[2]
      if (isArray(segments) && segments.length > 0) {
        expect(segments).toHaveLength(1)
        const firstSegment = segments[0]
        if (
          firstSegment &&
          typeof firstSegment === 'object' &&
          'id' in firstSegment
        ) {
          expect(firstSegment.id).toBe(13)
        }
      }
    }
  })

  it('should drag both entity under cursor and selected segments together', async () => {
    const getIsSolveInProgress = vi.fn(() => false)
    const setIsSolveInProgress = vi.fn()
    const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
    const setLastSuccessfulDragFromPoint = vi.fn()
    const getDraggedEntityId = createDraggedEntityIdGetter(13)
    // Create multiple point segments
    const point1 = createPointApiObject({ id: 5, x: 0, y: 0 })
    const point2 = createPointApiObject({ id: 13, x: 10, y: 20 })
    const sceneGraphDelta = createSceneGraphDelta([point1, point2])
    const getContextData = vi.fn(() => ({
      selectedIds: [5], // Segment 5 is selected
      sketchId: 0,
      sketchExecOutcome: { sceneGraphDelta },
    }))
    const editSegments = vi.fn(() =>
      Promise.resolve({
        kclSource: { text: '' },
        sceneGraphDelta: createSceneGraphDelta([point1, point2]),
      })
    )
    const onNewSketchOutcome = vi.fn()
    const getDefaultLengthUnit = vi.fn((): UnitLength => 'mm')
    const getJsAppSettings = vi.fn(() => Promise.resolve({}))

    // Create a point segment group for the entity under cursor
    const pointGroupUnderCursor = createPointSegmentGroup({ segmentId: 13 })

    const callback = createOnDragCallback({
      getIsSolveInProgress,
      setIsSolveInProgress,
      getLastSuccessfulDragFromPoint,
      setLastSuccessfulDragFromPoint,
      getDraggedEntityId,
      getContextData,
      editSegments,
      onNewSketchOutcome,
      getDefaultLengthUnit,
      getJsAppSettings,
      ...createDragSnappingDeps(),
    })

    await callback({
      intersectionPoint: {
        twoD: new Vector2(15, 25),
        threeD: new Vector3(15, 25, 0),
      },
      selected: pointGroupUnderCursor, // Entity 13 under cursor
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    // Should edit both segments: entity under cursor (13) + selected (5)
    expect(editSegments).toHaveBeenCalled()
    const editCall = editSegments.mock.calls[0] as unknown as
      | [number, number, Array<{ id: number }>, unknown]
      | undefined
    if (editCall && editCall.length > 2) {
      const segments = editCall[2]
      if (isArray(segments) && segments.length > 0) {
        expect(segments).toHaveLength(2)
        const editedIds = segments.map((s) => s.id).sort((a, b) => a - b)
        expect(editedIds).toEqual([5, 13])
      }
    }
  })

  it('should translate a control point spline when dragging its curve body', async () => {
    const getIsSolveInProgress = vi.fn(() => false)
    const setIsSolveInProgress = vi.fn()
    const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
    const setLastSuccessfulDragFromPoint = vi.fn()
    const getDraggedEntityId = createDraggedEntityIdGetter(10)
    const p1 = createPointApiObject({ id: 1, x: 0, y: 0, owner: 10 })
    const p2 = createPointApiObject({ id: 2, x: 10, y: 20, owner: 10 })
    const p3 = createPointApiObject({ id: 3, x: 20, y: 0, owner: 10 })
    const spline = createControlPointSplineApiObject({
      id: 10,
      controls: [1, 2, 3],
    })
    const sceneGraphDelta = createSceneGraphDelta([p1, p2, p3, spline])
    const getContextData = vi.fn(() => ({
      selectedIds: [10],
      sketchId: 0,
      sketchExecOutcome: { sceneGraphDelta },
    }))
    const editSegments = vi.fn(() =>
      Promise.resolve({
        kclSource: { text: '' },
        sceneGraphDelta,
      })
    )
    const onNewSketchOutcome = vi.fn()
    const getDefaultLengthUnit = vi.fn((): UnitLength => 'mm')
    const getJsAppSettings = vi.fn(() => Promise.resolve({}))
    const splineGroup = createControlPointSplineSegmentGroup({
      segmentId: 10,
      pointCount: 3,
    })

    const callback = createOnDragCallback({
      getIsSolveInProgress,
      setIsSolveInProgress,
      getLastSuccessfulDragFromPoint,
      setLastSuccessfulDragFromPoint,
      getDraggedEntityId,
      getContextData,
      editSegments,
      onNewSketchOutcome,
      getDefaultLengthUnit,
      getJsAppSettings,
      ...createDragSnappingDeps(),
    })

    await callback({
      intersectionPoint: {
        twoD: new Vector2(5, 10),
        threeD: new Vector3(5, 10, 0),
      },
      selected: splineGroup,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    expect(editSegments).toHaveBeenCalled()
    const editCall = editSegments.mock.calls[0] as unknown as
      | [
          number,
          number,
          Array<{
            id: number
            ctor: {
              type: string
              points?: Array<{
                x: { value: number; units: string; type: string }
                y: { value: number; units: string; type: string }
              }>
            }
          }>,
          unknown,
        ]
      | undefined
    expect(editCall?.[2]).toHaveLength(1)
    expect(editCall?.[2]?.[0]?.id).toBe(10)
    expect(editCall?.[2]?.[0]?.ctor.type).toBe('ControlPointSpline')
    expect(editCall?.[2]?.[0]?.ctor.points).toEqual([
      {
        x: { type: 'Var', value: 5, units: 'Mm' },
        y: { type: 'Var', value: 10, units: 'Mm' },
      },
      {
        x: { type: 'Var', value: 15, units: 'Mm' },
        y: { type: 'Var', value: 30, units: 'Mm' },
      },
      {
        x: { type: 'Var', value: 25, units: 'Mm' },
        y: { type: 'Var', value: 10, units: 'Mm' },
      },
    ])
  })

  it.each([
    {
      name: 'anchors a single selected line at the cursor',
      selectedIds: [5],
      anchorIds: [],
      cursorIds: [5],
    },
    {
      name: 'anchors both selected lines at their translated endpoints',
      selectedIds: [5, 6],
      anchorIds: [5, 6],
      cursorIds: [],
    },
    {
      name: 'translates the dragged line together with another selected line',
      selectedIds: [6],
      anchorIds: [5, 6],
      cursorIds: [],
    },
    {
      name: 'keeps the cursor anchor when a dimension and one line are selected',
      selectedIds: [7, 5],
      anchorIds: [],
      cursorIds: [5],
    },
  ])('$name', async ({ selectedIds, anchorIds, cursorIds }) => {
    const getIsSolveInProgress = vi.fn(() => false)
    const setIsSolveInProgress = vi.fn()
    const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
    const setLastSuccessfulDragFromPoint = vi.fn()
    const getDraggedEntityId = createDraggedEntityIdGetter(5)
    const start = createPointApiObject({ id: 1, x: 0, y: 0, owner: 5 })
    const end = createPointApiObject({ id: 2, x: 10, y: 0, owner: 5 })
    const line = createLineApiObject({ id: 5, start: 1, end: 2 })
    const sceneGraphDelta = createSceneGraphDelta([
      start,
      end,
      line,
      createPointApiObject({ id: 3, x: 10, y: 0, owner: 6 }),
      createPointApiObject({ id: 4, x: 10, y: 8, owner: 6 }),
      createLineApiObject({ id: 6, start: 3, end: 4 }),
      createConstraintApiObject({ id: 7, type: 'Distance' }),
    ])
    const getContextData = vi.fn(() => ({
      selectedIds,
      sketchId: 0,
      sketchExecOutcome: { sceneGraphDelta },
    }))
    const editSegments = vi.fn(() =>
      Promise.resolve({
        kclSource: { text: '' },
        sceneGraphDelta,
      })
    )
    const onNewSketchOutcome = vi.fn()
    const getDefaultLengthUnit = vi.fn((): UnitLength => 'mm')
    const getJsAppSettings = vi.fn(() => Promise.resolve({}))

    const callback = createOnDragCallback({
      getIsSolveInProgress,
      setIsSolveInProgress,
      getLastSuccessfulDragFromPoint,
      setLastSuccessfulDragFromPoint,
      getDraggedEntityId,
      getContextData,
      editSegments,
      onNewSketchOutcome,
      getDefaultLengthUnit,
      getJsAppSettings,
      ...createDragSnappingDeps(),
    })

    await callback({
      intersectionPoint: {
        twoD: new Vector2(4, 1),
        threeD: new Vector3(4, 1, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    expect(editSegments).toHaveBeenCalled()
    const editCall = editSegments.mock.calls[0] as unknown as
      | [
          number,
          number,
          ExistingSegmentCtor[],
          unknown,
          number[] | undefined,
          Array<{
            segmentId: number
            target: {
              x: { value: number; units: string }
              y: { value: number; units: string }
            }
          }>,
        ]
      | undefined
    expect(editCall?.[4]).toEqual(anchorIds)
    expect(editCall?.[5]).toEqual(
      cursorIds.map((segmentId) => ({
        segmentId,
        target: {
          x: { value: 4, units: 'Mm' },
          y: { value: 1, units: 'Mm' },
        },
      }))
    )
  })

  it('should prevent race conditions and only update drag point after successful edit resolves', async () => {
    // Simulate state that persists across calls
    let isSolveInProgress = false
    const getIsSolveInProgress = vi.fn(() => isSolveInProgress)
    const setIsSolveInProgress = vi.fn((value: boolean) => {
      isSolveInProgress = value
    })
    const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
    const setLastSuccessfulDragFromPoint = vi.fn()
    const getDraggedEntityId = createDraggedEntityIdGetter(5)
    const pointObject = createPointApiObject({ id: 5 })
    const sceneGraphDelta = createSceneGraphDelta([pointObject])
    const getContextData = vi.fn(() => ({
      selectedIds: [5],
      sketchId: 0,
      sketchExecOutcome: { sceneGraphDelta },
    }))

    // Create a promise that we can control when it resolves
    let resolveEditSegments: (value: {
      kclSource: SourceDelta
      sceneGraphDelta: SceneGraphDelta
    }) => void
    const editSegmentsPromise = new Promise<{
      kclSource: SourceDelta
      sceneGraphDelta: SceneGraphDelta
    }>((resolve) => {
      resolveEditSegments = resolve
    })

    const editSegments = vi.fn(() => editSegmentsPromise)
    const onNewSketchOutcome = vi.fn()
    const getDefaultLengthUnit = vi.fn((): UnitLength => 'mm')
    const getJsAppSettings = vi.fn(() => Promise.resolve({}))

    const callback = createOnDragCallback({
      getIsSolveInProgress,
      setIsSolveInProgress,
      getLastSuccessfulDragFromPoint,
      setLastSuccessfulDragFromPoint,
      getDraggedEntityId,
      getContextData,
      editSegments,
      onNewSketchOutcome,
      getDefaultLengthUnit,
      getJsAppSettings,
      ...createDragSnappingDeps(),
    })

    // First call - editSegments hasn't resolved yet
    const firstPosition = new Vector2(10, 20)
    const firstCallPromise = callback({
      intersectionPoint: {
        twoD: firstPosition,
        threeD: new Vector3(10, 20, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(1, true),
      intersects: [],
    })

    // Wait for the async callback to start executing
    await Promise.resolve()

    // Verify editSegments was called and state was set
    expect(editSegments).toHaveBeenCalledTimes(1)
    expect(setIsSolveInProgress).toHaveBeenCalledWith(true)
    expect(isSolveInProgress).toBe(true)

    // Drag point should NOT be updated yet (editSegments hasn't resolved)
    expect(setLastSuccessfulDragFromPoint).not.toHaveBeenCalled()

    // Second call while first is still pending - should be prevented by isSolveInProgress check
    // Since isSolveInProgress is now true, this call should return early
    const secondPosition = new Vector2(15, 25)
    const secondCallPromise = callback({
      intersectionPoint: {
        twoD: secondPosition,
        threeD: new Vector3(15, 25, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(1, true),
      intersects: [],
    })

    // Should not have called editSegments again (concurrent operation prevented)
    expect(editSegments).toHaveBeenCalledTimes(1)

    // Now resolve the first editSegments call
    resolveEditSegments!({
      kclSource: { text: '' },
      sceneGraphDelta: createSceneGraphDelta([pointObject]),
    })

    // Wait for first call to complete
    await firstCallPromise

    // Now drag point should be updated with the first position (the one that succeeded)
    expect(setLastSuccessfulDragFromPoint).toHaveBeenCalledTimes(1)
    expect(setLastSuccessfulDragFromPoint).toHaveBeenCalledWith(
      expect.objectContaining({ x: 10, y: 20 })
    )
    expect(setIsSolveInProgress).toHaveBeenCalledWith(false)
    expect(isSolveInProgress).toBe(false)

    // Wait for second call (which should have returned early)
    await secondCallPromise

    // Verify second call didn't update drag point (it was prevented)
    expect(setLastSuccessfulDragFromPoint).toHaveBeenCalledTimes(1)
    expect(editSegments).toHaveBeenCalledTimes(1)
  })

  it('should update last successful drag point after successful edit to track drag progress', async () => {
    const getIsSolveInProgress = vi.fn(() => false)
    const setIsSolveInProgress = vi.fn()
    const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
    const setLastSuccessfulDragFromPoint = vi.fn()
    const getDraggedEntityId = createDraggedEntityIdGetter(5)
    const pointObject = createPointApiObject({ id: 5 })
    const sceneGraphDelta = createSceneGraphDelta([pointObject])
    const getContextData = vi.fn(() => ({
      selectedIds: [5],
      sketchId: 0,
      sketchExecOutcome: { sceneGraphDelta },
    }))
    const editSegments = vi.fn(() =>
      Promise.resolve({
        kclSource: { text: '' },
        sceneGraphDelta: createSceneGraphDelta([pointObject]),
      })
    )
    const onNewSketchOutcome = vi.fn()
    const getDefaultLengthUnit = vi.fn((): UnitLength => 'mm')
    const getJsAppSettings = vi.fn(() => Promise.resolve({}))

    const callback = createOnDragCallback({
      getIsSolveInProgress,
      setIsSolveInProgress,
      getLastSuccessfulDragFromPoint,
      setLastSuccessfulDragFromPoint,
      getDraggedEntityId,
      getContextData,
      editSegments,
      onNewSketchOutcome,
      getDefaultLengthUnit,
      getJsAppSettings,
      ...createDragSnappingDeps(),
    })

    const newPosition = new Vector2(10, 20)
    await callback({
      intersectionPoint: {
        twoD: newPosition,
        threeD: new Vector3(10, 20, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(1, true),
      intersects: [],
    })

    // After successful edit, update the last successful drag point
    // This ensures the next drag calculates from the correct starting point
    expect(setLastSuccessfulDragFromPoint).toHaveBeenCalledWith(
      expect.objectContaining({ x: 10, y: 20 })
    )
    // Verify it's a clone
    const callArg = setLastSuccessfulDragFromPoint.mock.calls[0][0]
    expect(callArg).not.toBe(newPosition)
  })

  it('should preview a dragged point at the snapped grid position', async () => {
    const getIsSolveInProgress = vi.fn(() => false)
    const setIsSolveInProgress = vi.fn()
    const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
    const setLastSuccessfulDragFromPoint = vi.fn()
    const getDraggedEntityId = createDraggedEntityIdGetter(5)
    const pointObject = createPointApiObject({ id: 5 })
    const sceneGraphDelta = createSceneGraphDelta([
      createSketchApiObject({ id: 0 }),
      pointObject,
    ])
    const getContextData = vi.fn(() => ({
      selectedIds: [5],
      sketchId: 0,
      sketchExecOutcome: { sceneGraphDelta },
    }))
    const editSegments = vi.fn<
      Parameters<typeof createOnDragCallback>[0]['editSegments']
    >(() =>
      Promise.resolve({
        kclSource: { text: '' },
        sceneGraphDelta,
      })
    )
    const dragSnappingDeps = createDragSnappingDeps()
    dragSnappingDeps.getGridSnapOptions.mockReturnValue({
      fixedSizeGrid: true,
      majorGridSpacing: 2,
      minorGridsPerMajor: 4,
      snapsPerMinor: 2,
      pixelsPerBaseUnit: 100,
    })

    const callback = createOnDragCallback({
      getIsSolveInProgress,
      setIsSolveInProgress,
      getLastSuccessfulDragFromPoint,
      setLastSuccessfulDragFromPoint,
      getDraggedEntityId,
      getContextData,
      editSegments,
      onNewSketchOutcome: vi.fn(),
      getDefaultLengthUnit: vi.fn((): UnitLength => 'mm'),
      getJsAppSettings: vi.fn(() => Promise.resolve({})),
      ...dragSnappingDeps,
    })

    await callback({
      intersectionPoint: {
        twoD: new Vector2(10.37, 20.62),
        threeD: new Vector3(10.37, 20.62, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    expect(dragSnappingDeps.onUpdateDragSnapping).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { type: 'grid' },
        position: [10.25, 20.5],
      })
    )
    expect(editSegments.mock.calls[0]?.[2]).toEqual([
      {
        id: 5,
        ctor: {
          type: 'Point',
          position: {
            x: { type: 'Var', value: 10.25, units: 'Mm' },
            y: { type: 'Var', value: 20.5, units: 'Mm' },
          },
        },
      },
    ])
    expect(setLastSuccessfulDragFromPoint).toHaveBeenCalledWith(
      expect.objectContaining({ x: 10.25, y: 20.5 })
    )
  })

  it.each(['Arc', 'Circle'])(
    'keeps a selected %s and its dragged point aligned to the grid through release',
    async (segmentType) => {
      const center = createPointApiObject({ id: 1, x: 20, y: 10, owner: 4 })
      const start = createPointApiObject({ id: 2, x: 30, y: 10, owner: 4 })
      const end = createPointApiObject({ id: 3, x: 20, y: 20, owner: 4 })
      const owner =
        segmentType === 'Arc'
          ? createArcApiObject({ id: 4, center: 1, start: 2, end: 3 })
          : createCircleApiObject({ id: 4, center: 1, start: 2 })
      const apiObjects = [center, start, owner]
      if (segmentType === 'Arc') {
        apiObjects.push(end)
      }
      const {
        onMouseDownSelection,
        setPlaneIntersectPoint,
        onDragStart,
        onDrag,
        onDragEnd,
        rustContext,
      } = setUpMoveToolCallbacks({
        apiObjects,
        hoveredId: 2,
        selectedIds: [4],
        snapToGrid: true,
      })

      const snappedCenter = createPointApiObject({
        id: 1,
        x: 20.25,
        y: 10.5,
        owner: 4,
      })
      const snappedStart = createPointApiObject({
        id: 2,
        x: 30.25,
        y: 10.5,
        owner: 4,
      })
      const snappedObjects = [
        createSketchApiObject({ id: 0 }),
        snappedCenter,
        snappedStart,
        owner,
      ]
      if (segmentType === 'Arc') {
        snappedObjects.push(
          createPointApiObject({
            id: 3,
            x: 20.25,
            y: 20.5,
            owner: 4,
          })
        )
      }
      const snappedOutcome = {
        kclSource: { text: 'snapped owner and point' },
        sceneGraphDelta: createSceneGraphDelta(snappedObjects),
        checkpointId: 123,
      }
      rustContext.previewSketchDrag.mockResolvedValue(snappedOutcome)
      rustContext.editSegments.mockResolvedValue(snappedOutcome)

      setPlaneIntersectPoint(new Vector2(30, 10))
      expect(onMouseDownSelection()).toBe(true)
      // Drag start is reported after crossing the drag threshold, so its cursor
      // position can differ from the point's actual position.
      onDragStart({
        intersectionPoint: {
          twoD: new Vector2(30.1, 10),
          threeD: new Vector3(30.1, 10, 0),
        },
        mouseEvent: createTestMouseEvent(),
        intersects: [],
      })
      const dragArgs = {
        intersectionPoint: {
          twoD: new Vector2(30.37, 10.62),
          threeD: new Vector3(30.37, 10.62, 0),
        },
        mouseEvent: createTestMouseEvent(),
        intersects: [],
      }
      await onDrag(dragArgs)

      const previewEdits: ExistingSegmentCtor[] =
        rustContext.previewSketchDrag.mock.calls[0]?.[1]
      const pointEdit = previewEdits.find(({ id }) => id === 2)
      const ownerEdit = previewEdits.find(({ id }) => id === 4)
      expect(pointEdit?.ctor).toMatchObject({
        type: 'Point',
        position: { x: { value: 30.25 }, y: { value: 10.5 } },
      })
      // Rust merges point/owner edits in order. Both must describe the same
      // snapped point, and the owner must translate without changing its radius.
      expect(ownerEdit?.ctor).toMatchObject({
        type: segmentType,
        start: { x: { value: 30.25 }, y: { value: 10.5 } },
        center: { x: { value: 20.25 }, y: { value: 10.5 } },
      })
      if (segmentType === 'Arc') {
        expect(ownerEdit?.ctor).toMatchObject({
          end: { x: { value: 20.25 }, y: { value: 20.5 } },
        })
      }

      await onDragEnd(dragArgs)
      expect(rustContext.previewSketchDrag).toHaveBeenCalledOnce()
      expect(rustContext.editSegments).toHaveBeenCalledOnce()
      expect(rustContext.editSegments.mock.calls[0]?.[2]).toEqual([
        ownerEdit,
        pointEdit,
      ])
      expect(rustContext.editSegments.mock.calls[0]?.[9]).toBe(true)
      expect(rustContext.addConstraint).not.toHaveBeenCalled()
    }
  )

  it('should allow drag snapping for an arc child point when its owner arc remains selected', async () => {
    const getIsSolveInProgress = vi.fn(() => false)
    const setIsSolveInProgress = vi.fn()
    const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
    const setLastSuccessfulDragFromPoint = vi.fn()
    const getDraggedEntityId = createDraggedEntityIdGetter(2)
    const center = createPointApiObject({ id: 1, x: 0, y: 0, owner: 4 })
    const start = createPointApiObject({ id: 2, x: 10, y: 0, owner: 4 })
    const end = createPointApiObject({ id: 3, x: -10, y: 0, owner: 4 })
    const arc = createArcApiObject({ id: 4, center: 1, start: 2, end: 3 })
    const snapTarget = createPointApiObject({ id: 10, x: 12, y: 2 })
    const sceneGraphDelta = createSceneGraphDelta([
      createSketchApiObject({ id: 0 }),
      center,
      start,
      end,
      arc,
      snapTarget,
    ])
    const getContextData = vi.fn(() => ({
      selectedIds: [4],
      sketchId: 0,
      sketchExecOutcome: { sceneGraphDelta },
    }))
    const editSegments = vi.fn(() =>
      Promise.resolve({
        kclSource: { text: '' },
        sceneGraphDelta,
      })
    )
    const onNewSketchOutcome = vi.fn()
    const getDefaultLengthUnit = vi.fn((): UnitLength => 'mm')
    const getJsAppSettings = vi.fn(() => Promise.resolve({}))
    const dragSnappingDeps = createDragSnappingDeps()

    const callback = createOnDragCallback({
      getIsSolveInProgress,
      setIsSolveInProgress,
      getLastSuccessfulDragFromPoint,
      setLastSuccessfulDragFromPoint,
      getDraggedEntityId,
      getContextData,
      editSegments,
      onNewSketchOutcome,
      getDefaultLengthUnit,
      getJsAppSettings,
      ...dragSnappingDeps,
    })

    await callback({
      intersectionPoint: {
        twoD: new Vector2(12, 2),
        threeD: new Vector3(12, 2, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    expect(dragSnappingDeps.onUpdateDragSnapping).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { type: 'point', id: 10 },
        position: [12, 2],
      })
    )
  })

  it('should allow drag snapping for a circle child point when its owner circle remains selected', async () => {
    const getIsSolveInProgress = vi.fn(() => false)
    const setIsSolveInProgress = vi.fn()
    const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
    const setLastSuccessfulDragFromPoint = vi.fn()
    const getDraggedEntityId = createDraggedEntityIdGetter(2)
    const center = createPointApiObject({ id: 1, x: 0, y: 0, owner: 4 })
    const start = createPointApiObject({ id: 2, x: 10, y: 0, owner: 4 })
    const circle = createCircleApiObject({ id: 4, center: 1, start: 2 })
    const snapTarget = createPointApiObject({ id: 10, x: 12, y: 2 })
    const sceneGraphDelta = createSceneGraphDelta([
      createSketchApiObject({ id: 0 }),
      center,
      start,
      circle,
      snapTarget,
    ])
    const getContextData = vi.fn(() => ({
      selectedIds: [4],
      sketchId: 0,
      sketchExecOutcome: { sceneGraphDelta },
    }))
    const editSegments = vi.fn(() =>
      Promise.resolve({
        kclSource: { text: '' },
        sceneGraphDelta,
      })
    )
    const onNewSketchOutcome = vi.fn()
    const getDefaultLengthUnit = vi.fn((): UnitLength => 'mm')
    const getJsAppSettings = vi.fn(() => Promise.resolve({}))
    const dragSnappingDeps = createDragSnappingDeps()

    const callback = createOnDragCallback({
      getIsSolveInProgress,
      setIsSolveInProgress,
      getLastSuccessfulDragFromPoint,
      setLastSuccessfulDragFromPoint,
      getDraggedEntityId,
      getContextData,
      editSegments,
      onNewSketchOutcome,
      getDefaultLengthUnit,
      getJsAppSettings,
      ...dragSnappingDeps,
    })

    await callback({
      intersectionPoint: {
        twoD: new Vector2(12, 2),
        threeD: new Vector3(12, 2, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    expect(dragSnappingDeps.onUpdateDragSnapping).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { type: 'point', id: 10 },
        position: [12, 2],
      })
    )
  })

  it('should not drag-snap a point back onto its own owner line', async () => {
    const getIsSolveInProgress = vi.fn(() => false)
    const setIsSolveInProgress = vi.fn()
    const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
    const setLastSuccessfulDragFromPoint = vi.fn()
    const getDraggedEntityId = createDraggedEntityIdGetter(2)
    const start = createPointApiObject({ id: 1, x: 20, y: 50, owner: 3 })
    const end = createPointApiObject({ id: 2, x: 30, y: 50, owner: 3 })
    const line = createLineApiObject({ id: 3, start: 1, end: 2 })
    const sceneGraphDelta = createSceneGraphDelta([
      createSketchApiObject({ id: 0 }),
      start,
      end,
      line,
    ])
    const getContextData = vi.fn(() => ({
      selectedIds: [2],
      sketchId: 0,
      sketchExecOutcome: { sceneGraphDelta },
    }))
    const editSegments = vi.fn(() =>
      Promise.resolve({
        kclSource: { text: '' },
        sceneGraphDelta,
      })
    )
    const onNewSketchOutcome = vi.fn()
    const getDefaultLengthUnit = vi.fn((): UnitLength => 'mm')
    const getJsAppSettings = vi.fn(() => Promise.resolve({}))
    const dragSnappingDeps = createDragSnappingDeps()

    const callback = createOnDragCallback({
      getIsSolveInProgress,
      setIsSolveInProgress,
      getLastSuccessfulDragFromPoint,
      setLastSuccessfulDragFromPoint,
      getDraggedEntityId,
      getContextData,
      editSegments,
      onNewSketchOutcome,
      getDefaultLengthUnit,
      getJsAppSettings,
      ...dragSnappingDeps,
    })

    await callback({
      intersectionPoint: {
        twoD: new Vector2(30, 55),
        threeD: new Vector3(30, 55, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    expect(dragSnappingDeps.onUpdateDragSnapping).toHaveBeenCalledWith(null)
  })

  it('should drag-snap a point to another line target', async () => {
    const getIsSolveInProgress = vi.fn(() => false)
    const setIsSolveInProgress = vi.fn()
    const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
    const setLastSuccessfulDragFromPoint = vi.fn()
    const getDraggedEntityId = createDraggedEntityIdGetter(2)
    const start = createPointApiObject({ id: 1, x: 20, y: 50, owner: 3 })
    const end = createPointApiObject({ id: 2, x: 30, y: 50, owner: 3 })
    const line = createLineApiObject({ id: 3, start: 1, end: 2 })
    const otherStart = createPointApiObject({ id: 4, x: 32, y: 30, owner: 6 })
    const otherEnd = createPointApiObject({ id: 5, x: 32, y: 70, owner: 6 })
    const otherLine = createLineApiObject({ id: 6, start: 4, end: 5 })
    const sceneGraphDelta = createSceneGraphDelta([
      createSketchApiObject({ id: 0 }),
      start,
      end,
      line,
      otherStart,
      otherEnd,
      otherLine,
    ])
    const getContextData = vi.fn(() => ({
      selectedIds: [2],
      sketchId: 0,
      sketchExecOutcome: { sceneGraphDelta },
    }))
    const editSegments = vi.fn(() =>
      Promise.resolve({
        kclSource: { text: '' },
        sceneGraphDelta,
      })
    )
    const onNewSketchOutcome = vi.fn()
    const getDefaultLengthUnit = vi.fn((): UnitLength => 'mm')
    const getJsAppSettings = vi.fn(() => Promise.resolve({}))
    const dragSnappingDeps = createDragSnappingDeps()

    const callback = createOnDragCallback({
      getIsSolveInProgress,
      setIsSolveInProgress,
      getLastSuccessfulDragFromPoint,
      setLastSuccessfulDragFromPoint,
      getDraggedEntityId,
      getContextData,
      editSegments,
      onNewSketchOutcome,
      getDefaultLengthUnit,
      getJsAppSettings,
      ...dragSnappingDeps,
    })

    await callback({
      intersectionPoint: {
        twoD: new Vector2(30, 55),
        threeD: new Vector3(30, 55, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    expect(dragSnappingDeps.onUpdateDragSnapping).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { type: 'midpoint', id: 6 },
        position: [32, 50],
      })
    )
  })

  it('should not drag-snap a spline control point onto its own control-polygon edge', async () => {
    const getIsSolveInProgress = vi.fn(() => false)
    const setIsSolveInProgress = vi.fn()
    const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
    const setLastSuccessfulDragFromPoint = vi.fn()
    const getDraggedEntityId = createDraggedEntityIdGetter(2)
    const pointA = createPointApiObject({ id: 1, x: 20, y: 50, owner: 9 })
    const pointB = createPointApiObject({ id: 2, x: 30, y: 50, owner: 9 })
    const pointC = createPointApiObject({ id: 3, x: 40, y: 50, owner: 9 })
    const splineEdge = createLineApiObject({
      id: 4,
      start: 2,
      end: 3,
      owner: 9,
    })
    const otherStart = createPointApiObject({ id: 5, x: 32, y: 30, owner: 10 })
    const otherEnd = createPointApiObject({ id: 6, x: 32, y: 70, owner: 10 })
    const otherLine = createLineApiObject({ id: 7, start: 5, end: 6 })
    const spline = createControlPointSplineApiObject({
      id: 9,
      controls: [1, 2, 3],
    })
    const sceneGraphDelta = createSceneGraphDelta([
      createSketchApiObject({ id: 0 }),
      pointA,
      pointB,
      pointC,
      splineEdge,
      otherStart,
      otherEnd,
      otherLine,
      spline,
    ])
    const getContextData = vi.fn(() => ({
      selectedIds: [2],
      sketchId: 0,
      sketchExecOutcome: { sceneGraphDelta },
    }))
    const editSegments = vi.fn(() =>
      Promise.resolve({
        kclSource: { text: '' },
        sceneGraphDelta,
      })
    )
    const onNewSketchOutcome = vi.fn()
    const getDefaultLengthUnit = vi.fn((): UnitLength => 'mm')
    const getJsAppSettings = vi.fn(() => Promise.resolve({}))
    const dragSnappingDeps = createDragSnappingDeps()

    const callback = createOnDragCallback({
      getIsSolveInProgress,
      setIsSolveInProgress,
      getLastSuccessfulDragFromPoint,
      setLastSuccessfulDragFromPoint,
      getDraggedEntityId,
      getContextData,
      editSegments,
      onNewSketchOutcome,
      getDefaultLengthUnit,
      getJsAppSettings,
      ...dragSnappingDeps,
    })

    await callback({
      intersectionPoint: {
        twoD: new Vector2(31, 50),
        threeD: new Vector3(31, 50, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    expect(dragSnappingDeps.onUpdateDragSnapping).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { type: 'midpoint', id: 7 },
        position: [32, 50],
      })
    )
  })

  it('should drag-snap a spline endpoint onto the opposite spline endpoint', async () => {
    const getIsSolveInProgress = vi.fn(() => false)
    const setIsSolveInProgress = vi.fn()
    const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
    const setLastSuccessfulDragFromPoint = vi.fn()
    const getDraggedEntityId = createDraggedEntityIdGetter(5)
    const pointA = createPointApiObject({ id: 1, x: 20, y: 50, owner: 9 })
    const pointB = createPointApiObject({ id: 2, x: 30, y: 50, owner: 9 })
    const pointC = createPointApiObject({ id: 3, x: 40, y: 50, owner: 9 })
    const pointD = createPointApiObject({ id: 5, x: 50, y: 50, owner: 9 })
    const splineEdge = createLineApiObject({
      id: 4,
      start: 2,
      end: 3,
      owner: 9,
    })
    const spline = createControlPointSplineApiObject({
      id: 9,
      controls: [1, 2, 3, 5],
    })
    const sceneGraphDelta = createSceneGraphDelta([
      createSketchApiObject({ id: 0 }),
      pointA,
      pointB,
      pointC,
      splineEdge,
      pointD,
      spline,
    ])
    const getContextData = vi.fn(() => ({
      selectedIds: [5],
      sketchId: 0,
      sketchExecOutcome: { sceneGraphDelta },
    }))
    const editSegments = vi.fn(() =>
      Promise.resolve({
        kclSource: { text: '' },
        sceneGraphDelta,
      })
    )
    const onNewSketchOutcome = vi.fn()
    const getDefaultLengthUnit = vi.fn((): UnitLength => 'mm')
    const getJsAppSettings = vi.fn(() => Promise.resolve({}))
    const dragSnappingDeps = createDragSnappingDeps()

    const callback = createOnDragCallback({
      getIsSolveInProgress,
      setIsSolveInProgress,
      getLastSuccessfulDragFromPoint,
      setLastSuccessfulDragFromPoint,
      getDraggedEntityId,
      getContextData,
      editSegments,
      onNewSketchOutcome,
      getDefaultLengthUnit,
      getJsAppSettings,
      ...dragSnappingDeps,
    })

    await callback({
      intersectionPoint: {
        twoD: new Vector2(20, 50),
        threeD: new Vector3(20, 50, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    expect(dragSnappingDeps.onUpdateDragSnapping).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { type: 'point', id: 1 },
        position: [20, 50],
      })
    )
  })

  it('should send event to update sketch outcome after successful edit', async () => {
    const getIsSolveInProgress = vi.fn(() => false)
    const setIsSolveInProgress = vi.fn()
    const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
    const setLastSuccessfulDragFromPoint = vi.fn()
    const getDraggedEntityId = createDraggedEntityIdGetter(5)
    const pointObject = createPointApiObject({ id: 5 })
    const sceneGraphDelta = createSceneGraphDelta([pointObject])
    const getContextData = vi.fn(() => ({
      selectedIds: [5],
      sketchId: 0,
      sketchExecOutcome: { sceneGraphDelta },
    }))
    const result = {
      kclSource: { text: 'updated code' },
      sceneGraphDelta: createSceneGraphDelta([pointObject]),
    }
    const editSegments = vi.fn(() => Promise.resolve(result))
    const onNewSketchOutcome = vi.fn()
    const getDefaultLengthUnit = vi.fn((): UnitLength => 'mm')
    const getJsAppSettings = vi.fn(() => Promise.resolve({}))

    const callback = createOnDragCallback({
      getIsSolveInProgress,
      setIsSolveInProgress,
      getLastSuccessfulDragFromPoint,
      setLastSuccessfulDragFromPoint,
      getDraggedEntityId,
      getContextData,
      editSegments,
      onNewSketchOutcome,
      getDefaultLengthUnit,
      getJsAppSettings,
      ...createDragSnappingDeps(),
    })

    await callback({
      intersectionPoint: {
        twoD: new Vector2(10, 20),
        threeD: new Vector3(10, 20, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    // Should send event to update the sketch outcome
    // This triggers the state machine to update the scene graph and code
    expect((editSegments as any).mock.calls[0]?.[4]).toEqual([5])
    expect(onNewSketchOutcome).toHaveBeenCalledWith({
      ...result,
      writeToDisk: false,
      suppressExecOutcomeIssues: true,
    })
  })

  it('drops a stale preview result when the drag session changes before the solve resolves', async () => {
    const getIsSolveInProgress = vi.fn(() => false)
    const setIsSolveInProgress = vi.fn()
    const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
    const setLastSuccessfulDragFromPoint = vi.fn()
    const getDraggedEntityId = createDraggedEntityIdGetter(5)
    const pointObject = createPointApiObject({ id: 5 })
    const sceneGraphDelta = createSceneGraphDelta([pointObject])
    const getContextData = vi.fn(() => ({
      selectedIds: [5],
      sketchId: 0,
      sketchExecOutcome: { sceneGraphDelta },
    }))
    const deferredEdit = createDeferred<{
      kclSource: SourceDelta
      sceneGraphDelta: SceneGraphDelta
    }>()
    const editSegments = vi.fn(() => deferredEdit.promise)
    const onNewSketchOutcome = vi.fn()
    const getDefaultLengthUnit = vi.fn((): UnitLength => 'mm')
    const getJsAppSettings = vi.fn(() => Promise.resolve({}))
    const dragSnappingDeps = createDragSnappingDeps()
    let activeDragSessionId = 1
    dragSnappingDeps.getActiveDragSessionId.mockImplementation(
      () => activeDragSessionId
    )

    const callback = createOnDragCallback({
      getIsSolveInProgress,
      setIsSolveInProgress,
      getLastSuccessfulDragFromPoint,
      setLastSuccessfulDragFromPoint,
      getDraggedEntityId,
      getContextData,
      editSegments,
      onNewSketchOutcome,
      getDefaultLengthUnit,
      getJsAppSettings,
      ...dragSnappingDeps,
    })

    const pendingDrag = callback({
      intersectionPoint: {
        twoD: new Vector2(10, 20),
        threeD: new Vector3(10, 20, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    activeDragSessionId = 2
    deferredEdit.resolve({
      kclSource: { text: 'stale preview' },
      sceneGraphDelta: createSceneGraphDelta([pointObject]),
    })

    await pendingDrag

    expect(onNewSketchOutcome).not.toHaveBeenCalled()
    expect(dragSnappingDeps.setLastGoodPreview).not.toHaveBeenCalled()
    expect(setLastSuccessfulDragFromPoint).not.toHaveBeenCalled()
  })

  it('should preserve the last good geometry while surfacing issues for an invalid preview', async () => {
    const getIsSolveInProgress = vi.fn(() => false)
    const setIsSolveInProgress = vi.fn()
    const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
    const setLastSuccessfulDragFromPoint = vi.fn()
    const getDraggedEntityId = createDraggedEntityIdGetter(5)
    const baselinePoint = createPointApiObject({ id: 5, x: 0, y: 0 })
    const invalidPoint = createPointApiObject({ id: 5, x: 500, y: 500 })
    const baselineDelta = createSceneGraphDelta([baselinePoint])
    const invalidDelta = createSceneGraphDelta([invalidPoint])
    invalidDelta.exec_outcome.issues = [
      {
        message: 'Sketch solver failed to find a solution',
        severity: 'Warning',
        sourceRange: [0, 0, 0],
      } as any,
    ]
    const getContextData = vi.fn(() => ({
      selectedIds: [5],
      sketchId: 0,
      sketchExecOutcome: {
        sourceDelta: { text: 'baseline code' },
        sceneGraphDelta: baselineDelta,
      },
    }))
    const editSegments = vi.fn(() =>
      Promise.resolve({
        kclSource: { text: 'invalid code' },
        sceneGraphDelta: invalidDelta,
      })
    )
    const onNewSketchOutcome = vi.fn()
    const getDefaultLengthUnit = vi.fn((): UnitLength => 'mm')
    const getJsAppSettings = vi.fn(() => Promise.resolve({}))

    const callback = createOnDragCallback({
      getIsSolveInProgress,
      setIsSolveInProgress,
      getLastSuccessfulDragFromPoint,
      setLastSuccessfulDragFromPoint,
      getDraggedEntityId,
      getContextData,
      editSegments,
      onNewSketchOutcome,
      getDefaultLengthUnit,
      getJsAppSettings,
      ...createDragSnappingDeps(),
    })

    await callback({
      intersectionPoint: {
        twoD: new Vector2(10, 20),
        threeD: new Vector3(10, 20, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    expect(setLastSuccessfulDragFromPoint).not.toHaveBeenCalled()
    expect(onNewSketchOutcome).toHaveBeenCalledTimes(1)
    const outcome = onNewSketchOutcome.mock.calls[0]?.[0]
    expect(outcome?.kclSource).toEqual({ text: 'baseline code' })
    expect(outcome?.sceneGraphDelta.new_graph).toEqual(baselineDelta.new_graph)
    expect(outcome?.sceneGraphDelta.exec_outcome).toEqual(
      invalidDelta.exec_outcome
    )
    expect(outcome?.suppressExecOutcomeIssues).toBe(true)
  })

  it('should not send event when edit fails to prevent invalid state updates', async () => {
    const getIsSolveInProgress = vi.fn(() => false)
    const setIsSolveInProgress = vi.fn()
    const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
    const setLastSuccessfulDragFromPoint = vi.fn()
    const getDraggedEntityId = createDraggedEntityIdGetter(5)
    const pointObject = createPointApiObject({ id: 5 })
    const sceneGraphDelta = createSceneGraphDelta([pointObject])
    const getContextData = vi.fn(() => ({
      selectedIds: [5],
      sketchId: 0,
      sketchExecOutcome: { sceneGraphDelta },
    }))
    // Edit fails and returns null
    const editSegments = vi.fn(() => Promise.resolve(null))
    const onNewSketchOutcome = vi.fn()
    const getDefaultLengthUnit = vi.fn((): UnitLength => 'mm')
    const getJsAppSettings = vi.fn(() => Promise.resolve({}))

    const callback = createOnDragCallback({
      getIsSolveInProgress,
      setIsSolveInProgress,
      getLastSuccessfulDragFromPoint,
      setLastSuccessfulDragFromPoint,
      getDraggedEntityId,
      getContextData,
      editSegments,
      onNewSketchOutcome,
      getDefaultLengthUnit,
      getJsAppSettings,
      ...createDragSnappingDeps(),
    })

    await callback({
      intersectionPoint: {
        twoD: new Vector2(10, 20),
        threeD: new Vector3(10, 20, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    // Should not notify about new outcome when edit fails
    // This prevents invalid state updates when the edit operation fails
    expect(onNewSketchOutcome).not.toHaveBeenCalled()
    expect(setLastSuccessfulDragFromPoint).not.toHaveBeenCalled()
  })

  it('should handle edit errors gracefully without crashing', async () => {
    const getIsSolveInProgress = vi.fn(() => false)
    const setIsSolveInProgress = vi.fn()
    const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
    const setLastSuccessfulDragFromPoint = vi.fn()
    const getDraggedEntityId = createDraggedEntityIdGetter(5)
    const pointObject = createPointApiObject({ id: 5 })
    const sceneGraphDelta = createSceneGraphDelta([pointObject])
    const getContextData = vi.fn(() => ({
      selectedIds: [5],
      sketchId: 0,
      sketchExecOutcome: { sceneGraphDelta },
    }))
    // Edit throws an error
    const editSegments = vi.fn(() => Promise.reject(new Error('Edit failed')))
    const onNewSketchOutcome = vi.fn()
    const getDefaultLengthUnit = vi.fn((): UnitLength => 'mm')
    const getJsAppSettings = vi.fn(() => Promise.resolve({}))

    const callback = createOnDragCallback({
      getIsSolveInProgress,
      setIsSolveInProgress,
      getLastSuccessfulDragFromPoint,
      setLastSuccessfulDragFromPoint,
      getDraggedEntityId,
      getContextData,
      editSegments,
      onNewSketchOutcome,
      getDefaultLengthUnit,
      getJsAppSettings,
      ...createDragSnappingDeps(),
    })

    // Should not throw
    await callback({
      intersectionPoint: {
        twoD: new Vector2(10, 20),
        threeD: new Vector3(10, 20, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    // Should handle error gracefully
    expect(editSegments).toHaveBeenCalled()
    expect(onNewSketchOutcome).not.toHaveBeenCalled()
    expect(setLastSuccessfulDragFromPoint).not.toHaveBeenCalled()
    // Should still clear the solve in progress flag
    expect(setIsSolveInProgress).toHaveBeenCalledWith(false)
  })

  it('should return early when no valid segments are found to edit', async () => {
    const getIsSolveInProgress = vi.fn(() => false)
    const setIsSolveInProgress = vi.fn()
    const getLastSuccessfulDragFromPoint = vi.fn(() => new Vector2(0, 0))
    const setLastSuccessfulDragFromPoint = vi.fn()
    const getDraggedEntityId = createDraggedEntityIdGetter(5)
    // Create a non-segment object (e.g., a Sketch object)
    const sketchObject: ApiObject = {
      id: 5,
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
    const sceneGraphDelta = createSceneGraphDelta([sketchObject])
    const getContextData = vi.fn(() => ({
      selectedIds: [5], // Selected, but it's not a segment
      sketchId: 0,
      sketchExecOutcome: { sceneGraphDelta },
    }))
    const editSegments = vi.fn()
    const onNewSketchOutcome = vi.fn()
    const getDefaultLengthUnit = vi.fn((): UnitLength => 'mm')
    const getJsAppSettings = vi.fn(() => Promise.resolve({}))

    const callback = createOnDragCallback({
      getIsSolveInProgress,
      setIsSolveInProgress,
      getLastSuccessfulDragFromPoint,
      setLastSuccessfulDragFromPoint,
      getDraggedEntityId,
      getContextData,
      editSegments,
      onNewSketchOutcome,
      getDefaultLengthUnit,
      getJsAppSettings,
      ...createDragSnappingDeps(),
    })

    await callback({
      intersectionPoint: {
        twoD: new Vector2(10, 20),
        threeD: new Vector3(10, 20, 0),
      },
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    // Should return early when no valid segments found
    expect(editSegments).not.toHaveBeenCalled()
    expect(setIsSolveInProgress).toHaveBeenCalledWith(false) // Should clear the flag
  })
})

describe('createOnClickCallback', () => {
  it('should select a segment when clicking on it to enable editing', async () => {
    const onUpdateSelectedIds = vi.fn()
    const onEditConstraint = vi.fn()
    const pointObject = createPointApiObject({ id: 13, x: 10, y: 20 })

    const callback = createOnClickCallback({
      ...createOnClickDeps([pointObject]),
      onUpdateSelectedIds,
      onEditConstraint,
    })

    await callback({
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersectionPoint: {
        twoD: new Vector2(10, 20),
        threeD: new Vector3(10, 20, 0),
      },
      intersects: [],
    })

    // Clicking on a segment should select it, enabling the user to edit it
    expect(onUpdateSelectedIds).toHaveBeenCalledWith({
      selectedIds: [13],
      duringAreaSelectIds: [],
    })
  })

  it('should clear selection when clicking on empty space to deselect all segments', async () => {
    const onUpdateSelectedIds = vi.fn()
    const onEditConstraint = vi.fn()

    const callback = createOnClickCallback({
      ...createOnClickDeps(),
      onUpdateSelectedIds,
      onEditConstraint,
    })

    await callback({
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    // Clicking on empty space should clear selection, allowing user to start fresh
    expect(onUpdateSelectedIds).toHaveBeenCalledWith({
      selectedIds: [],
      duringAreaSelectIds: [],
    })
  })

  it('should select the origin when clicking near it', async () => {
    const onUpdateSelectedIds = vi.fn()
    const onEditConstraint = vi.fn()

    const callback = createOnClickCallback({
      ...createOnClickDeps(),
      onUpdateSelectedIds,
      onEditConstraint,
    })

    await callback({
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersectionPoint: {
        twoD: new Vector2(0, 0),
        threeD: new Vector3(0, 0, 0),
      },
      intersects: [],
    })

    expect(onUpdateSelectedIds).toHaveBeenCalledWith({
      selectedIds: [ORIGIN_TARGET],
      duringAreaSelectIds: [],
    })
  })

  it('should select a point at the origin instead of the origin target', async () => {
    const onUpdateSelectedIds = vi.fn()
    const onEditConstraint = vi.fn()
    const pointAtOrigin = createPointApiObject({ id: 1, x: 0, y: 0 })

    const callback = createOnClickCallback({
      ...createOnClickDeps([pointAtOrigin]),
      onUpdateSelectedIds,
      onEditConstraint,
    })

    await callback({
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersectionPoint: {
        twoD: new Vector2(0, 0),
        threeD: new Vector3(0, 0, 0),
      },
      intersects: [],
    })

    expect(onUpdateSelectedIds).toHaveBeenCalledWith({
      selectedIds: [1],
      duringAreaSelectIds: [],
    })
  })

  it('should handle clicking on non-segment objects by clearing selection', async () => {
    const nonSegmentGroup = new Group()
    nonSegmentGroup.name = 'not-a-segment'
    nonSegmentGroup.userData = { type: 'other' }
    const onUpdateSelectedIds = vi.fn()
    const onEditConstraint = vi.fn()

    const callback = createOnClickCallback({
      ...createOnClickDeps(),
      onUpdateSelectedIds,
      onEditConstraint,
    })

    await callback({
      selected: nonSegmentGroup,
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })

    // Clicking on non-segment objects should clear selection
    expect(onUpdateSelectedIds).toHaveBeenCalledWith({
      selectedIds: [],
      duringAreaSelectIds: [],
    })
  })

  it('should select line segments identified by STRAIGHT_SEGMENT_BODY children', async () => {
    const start = createPointApiObject({ id: 1, x: 0, y: 0 })
    const end = createPointApiObject({ id: 2, x: 40, y: 0 })
    const line = createLineApiObject({ id: 5, start: 1, end: 2 })
    const onUpdateSelectedIds = vi.fn()
    const onEditConstraint = vi.fn()

    const callback = createOnClickCallback({
      ...createOnClickDeps([start, end, line]),
      onUpdateSelectedIds,
      onEditConstraint,
    })

    await callback({
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersectionPoint: {
        twoD: new Vector2(20, 0),
        threeD: new Vector3(20, 0, 0),
      },
      intersects: [],
    })

    // Line segments should be selectable
    expect(onUpdateSelectedIds).toHaveBeenCalledWith({
      selectedIds: [5],
      duringAreaSelectIds: [],
      selectionCoordinates: {
        5: [20, 0],
      },
    })
  })

  it('should select an owned control-polygon edge instead of the spline body', async () => {
    const p1 = createPointApiObject({ id: 1, x: 0, y: 0, owner: 10 })
    const p2 = createPointApiObject({ id: 2, x: 10, y: 20, owner: 10 })
    const p3 = createPointApiObject({ id: 3, x: 20, y: 0, owner: 10 })
    const spline = createControlPointSplineApiObject({
      id: 10,
      controls: [1, 2, 3],
    })
    const edge = createLineApiObject({ id: 11, start: 1, end: 2, owner: 10 })
    const onUpdateSelectedIds = vi.fn()
    const onEditConstraint = vi.fn()

    const callback = createOnClickCallback({
      ...createOnClickDeps([p1, p2, p3, edge, spline]),
      onUpdateSelectedIds,
      onEditConstraint,
    })

    await callback({
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersectionPoint: {
        twoD: new Vector2(5, 10),
        threeD: new Vector3(5, 10, 0),
      },
      intersects: [],
    })

    expect(onUpdateSelectedIds).toHaveBeenCalledWith({
      selectedIds: [11],
      duringAreaSelectIds: [],
      selectionCoordinates: {
        11: [5, 10],
      },
    })
  })

  it('should replace the current selection when clicking a constraint', async () => {
    const sceneInfra = {
      scene: {
        getObjectByName: vi.fn((name: string) => {
          if (name === String(20)) {
            const group = new Group()
            group.name = '20'
            const child = new Group()
            child.userData.hitObjects = [
              {
                type: 'line',
                line: [
                  [0, 0],
                  [20, 0],
                ],
              },
            ]
            group.add(child)
            return group
          }

          if (name === SKETCH_SOLVE_GROUP) {
            return new Group()
          }

          return null
        }),
      },
      getClientSceneScaleFactor: vi.fn(() => 1),
    } as unknown as SceneInfra
    const onUpdateSelectedIds = vi.fn()
    const onEditConstraint = vi.fn()
    const pointA = createPointApiObject({ id: 1, x: -20, y: 0 })
    const pointB = createPointApiObject({ id: 2, x: 40, y: 0 })
    const constraint = createConstraintApiObject({ id: 20, type: 'Distance' })

    const callback = createOnClickCallback({
      getApiObjects: () =>
        createSceneGraphDelta([pointA, pointB, constraint]).new_graph.objects,
      sceneInfra,
      onUpdateSelectedIds,
      onEditConstraint,
    })

    await callback({
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersectionPoint: {
        twoD: new Vector2(10, 0),
        threeD: new Vector3(10, 0, 0),
      },
      intersects: [],
    })

    expect(onUpdateSelectedIds).toHaveBeenCalledWith({
      selectedIds: [20],
      duringAreaSelectIds: [],
      replaceExistingSelection: true,
    })
  })

  it('should pin an invisible constraint selection to the clicked popup group', async () => {
    const camera = new OrthographicCamera(0, 100, 100, 0, 0.1, 1000)
    camera.position.set(0, 0, 10)
    camera.lookAt(0, 0, 0)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()

    const constraintGroup = new Group()
    constraintGroup.name = '20'
    constraintGroup.visible = true
    const relatedConstraintGroup = new Group()
    relatedConstraintGroup.name = '21'
    const badge = new Group()
    badge.userData.constraintHoverPopup = {
      segmentId: 3,
      position: [60, 20],
    }
    badge.userData.hitObjects = [
      {
        type: 'screenRect',
        center: [60, 20, 0],
        sizePx: [20, 20],
      },
    ]
    constraintGroup.add(badge)

    const sceneInfra = {
      scene: {
        getObjectByName: vi.fn((name: string) => {
          if (name === String(20)) {
            return constraintGroup
          }
          if (name === String(21)) {
            return relatedConstraintGroup
          }

          return null
        }),
      },
      camControls: { camera },
      renderer: {
        domElement: {
          clientWidth: 100,
          clientHeight: 100,
        },
      },
      getClientSceneScaleFactor: vi.fn(() => 1),
    } as unknown as SceneInfra
    const onUpdateSelectedIds = vi.fn()
    const onEditConstraint = vi.fn()
    const pointA = createPointApiObject({ id: 1, x: 0, y: 0 })
    const pointB = createPointApiObject({ id: 2, x: 40, y: 0 })
    const pointC = createPointApiObject({ id: 4, x: 0, y: 20 })
    const pointD = createPointApiObject({ id: 5, x: 40, y: 20 })
    const line = createLineApiObject({ id: 3, start: 1, end: 2 })
    const otherLine = createLineApiObject({ id: 6, start: 4, end: 5 })
    const constraint = createConstraintApiObject({
      id: 20,
      type: 'Horizontal',
    })
    const relatedConstraint = {
      id: 21,
      kind: {
        type: 'Constraint',
        constraint: {
          type: 'Parallel',
          lines: [3, 6],
        },
      },
      label: '',
      comments: '',
      artifact_id: '0',
      source: { type: 'Simple', range: [0, 0, 0] },
    } as ApiObject

    const callback = createOnClickCallback({
      getApiObjects: () =>
        createSceneGraphDelta([
          pointA,
          pointB,
          pointC,
          pointD,
          line,
          otherLine,
          constraint,
          relatedConstraint,
        ]).new_graph.objects,
      sceneInfra,
      onUpdateSelectedIds,
      onEditConstraint,
    })

    await callback({
      selected: undefined,
      mouseEvent: createTestMouseEvent(),
      intersectionPoint: {
        twoD: new Vector2(60, 20),
        threeD: new Vector3(60, 20, 0),
      },
      intersects: [],
    })

    expect(onUpdateSelectedIds).toHaveBeenCalledWith({
      selectedIds: [20],
      duringAreaSelectIds: [],
      replaceExistingSelection: true,
    })
    expect(constraintGroup.userData.selectedInvisibleConstraintPopup).toEqual({
      ownerConstraintId: 20,
      segmentId: 3,
      position: [60, 20],
    })
    expect(
      relatedConstraintGroup.userData.selectedInvisibleConstraintPopup
    ).toEqual({
      ownerConstraintId: 20,
      segmentId: 3,
      position: [60, 20],
    })
  })
})

describe('setUpOnDragAndSelectionClickCallbacks mouse-down target', () => {
  it.each([12, 20, 0])(
    'translates both selected lines from mouse-down through release at y = %i',
    async (releaseY) => {
      const linesAt = (y: number) => [
        createSketchApiObject({ id: 0 }),
        createPointApiObject({ id: 1, x: 0, y, owner: 3 }),
        createPointApiObject({ id: 2, x: 40, y, owner: 3 }),
        createLineApiObject({ id: 3, start: 1, end: 2 }),
        createPointApiObject({ id: 4, x: 40, y, owner: 6 }),
        createPointApiObject({ id: 5, x: 40, y: y + 30, owner: 6 }),
        createLineApiObject({ id: 6, start: 4, end: 5 }),
      ]
      const move = setUpMoveToolCallbacks({
        apiObjects: linesAt(0),
        selectedIds: [3, 6],
      })
      const edit = move.rustContext.editSegments
      const preview = move.rustContext.previewSketchDrag
      const dragAt = (y: number) => ({
        intersectionPoint: {
          twoD: new Vector2(20, y),
          threeD: new Vector3(20, y, 0),
        },
        mouseEvent: createTestMouseEvent(),
        intersects: [],
      })
      const expectedLines = (y: number) => {
        const point = (x: number, y: number) => ({
          x: { value: x },
          y: { value: y },
        })
        return [
          { id: 3, ctor: { start: point(0, y), end: point(40, y) } },
          { id: 6, ctor: { start: point(40, y), end: point(40, y + 30) } },
        ]
      }

      move.setPlaneIntersectPoint(new Vector2(20, 0))
      expect(move.onMouseDownSelection()).toBe(true)
      // SceneInfra dispatches drag start and the first move at the same position.
      const firstMove = dragAt(12)
      move.onDragStart(firstMove)
      preview.mockResolvedValueOnce({
        kclSource: { text: 'preview' },
        sceneGraphDelta: createSceneGraphDelta(linesAt(12)),
      })
      await move.onDrag(firstMove)
      expect(preview.mock.lastCall?.[1]).toMatchObject(expectedLines(12))
      expect(edit).not.toHaveBeenCalled()

      const release = dragAt(releaseY)
      edit.mockResolvedValue({
        kclSource: { text: 'moved' },
        sceneGraphDelta: createSceneGraphDelta(linesAt(releaseY)),
        checkpointId: 123,
      })
      if (releaseY !== 12) {
        preview.mockResolvedValueOnce({
          kclSource: { text: 'preview' },
          sceneGraphDelta: createSceneGraphDelta(linesAt(releaseY)),
        })
        await move.onDrag(release)
        expect(preview.mock.lastCall?.[1]).toMatchObject(
          expectedLines(releaseY)
        )
      }
      await move.onDragEnd(release)
      expect(edit.mock.lastCall?.[4]).toBe(true)
      expect(edit.mock.lastCall?.[2]).toMatchObject(expectedLines(releaseY))
    }
  )

  it('drags the point when an overlapping constraint badge wins hover', async () => {
    const badge = new Group()
    badge.userData.hitObjects = [
      { type: 'screenRect', center: [28, 20, 0], sizePx: [20, 20] },
    ]
    const move = setUpMoveToolCallbacks({
      apiObjects: [
        createPointApiObject({ id: 1, x: -20, y: 20, owner: 3 }),
        createPointApiObject({ id: 2, x: 20, y: 20, owner: 3 }),
        createLineApiObject({ id: 3, start: 1, end: 2 }),
        createConstraintApiObject({ id: 21, type: 'Horizontal' }),
      ],
      getSceneObjectByName: (name) => (name === '21' ? badge : null),
    })
    const press = {
      intersectionPoint: {
        twoD: new Vector2(20, 20),
        threeD: new Vector3(20, 20, 0),
      },
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    }
    move.setPlaneIntersectPoint(press.intersectionPoint.twoD)
    move.onMove(press)
    expect(move.send).toHaveBeenCalledWith({
      type: 'update hovered id',
      data: { hoveredId: 21 },
    })
    expect(move.onMouseDownSelection()).toBe(true)
    move.onDragStart(press)
    await move.onDrag({
      ...press,
      intersectionPoint: {
        twoD: new Vector2(35, 30),
        threeD: new Vector3(35, 30, 0),
      },
    })

    expect(move.rustContext.previewSketchDrag).toHaveBeenCalledTimes(1)
    expect(move.rustContext.previewSketchDrag.mock.lastCall?.[1]).toMatchObject(
      [{ id: 2, ctor: { type: 'Point' } }]
    )
    expect(move.rustContext.editSegments).not.toHaveBeenCalled()
  })

  it.each([null, 4])(
    'starts dragging the current line when cached hover is %s',
    async (hoveredId) => {
      const objects = [
        createSketchApiObject({ id: 0 }),
        createPointApiObject({ id: 1, x: 0, y: 0, owner: 3 }),
        createPointApiObject({ id: 2, x: 40, y: 0, owner: 3 }),
        createLineApiObject({ id: 3, start: 1, end: 2 }),
        createPointApiObject({ id: 4, x: 80, y: 80 }),
      ]
      const {
        onMouseDownSelection,
        setPlaneIntersectPoint,
        onDragStart,
        onDrag,
        onDragEnd,
        rustContext,
      } = setUpMoveToolCallbacks({ apiObjects: objects, hoveredId })
      const edited = {
        kclSource: { text: 'line moved' },
        sceneGraphDelta: createSceneGraphDelta([
          createSketchApiObject({ id: 0 }),
          createPointApiObject({ id: 1, x: 0, y: 5, owner: 3 }),
          createPointApiObject({ id: 2, x: 40, y: 5, owner: 3 }),
          objects[3],
          objects[4],
        ]),
      }
      rustContext.previewSketchDrag.mockResolvedValueOnce(edited)
      rustContext.editSegments.mockResolvedValueOnce({
        ...edited,
        checkpointId: 123,
      })

      // SceneInfra updates the current pointer before mouse-down, even when
      // asynchronous move processing has not published a new hover target.
      setPlaneIntersectPoint(new Vector2(20, 0))
      expect(onMouseDownSelection()).toBe(true)
      onDragStart({
        intersectionPoint: {
          twoD: new Vector2(20, 0),
          threeD: new Vector3(20, 0, 0),
        },
        mouseEvent: createTestMouseEvent(),
        intersects: [],
      })
      setPlaneIntersectPoint(new Vector2(20, 5))
      await onDrag({
        intersectionPoint: {
          twoD: new Vector2(20, 5),
          threeD: new Vector3(20, 5, 0),
        },
        mouseEvent: createTestMouseEvent(),
        intersects: [],
      })
      await onDragEnd({
        intersectionPoint: {
          twoD: new Vector2(20, 5),
          threeD: new Vector3(20, 5, 0),
        },
        mouseEvent: createTestMouseEvent(),
        intersects: [],
      })

      expect(rustContext.previewSketchDrag).toHaveBeenCalledOnce()
      expect(rustContext.editSegments).toHaveBeenCalledOnce()
      expect(rustContext.editSegments.mock.lastCall?.[2]).toEqual([
        {
          id: 3,
          ctor: {
            type: 'Line',
            start: {
              x: { type: 'Var', value: 0, units: 'Mm' },
              y: { type: 'Var', value: 5, units: 'Mm' },
            },
            end: {
              x: { type: 'Var', value: 40, units: 'Mm' },
              y: { type: 'Var', value: 5, units: 'Mm' },
            },
          },
        },
      ])
      expect(rustContext.addConstraint).not.toHaveBeenCalled()
    }
  )
})

describe('setUpOnDragAndSelectionClickCallbacks constraint label dragging', () => {
  it.each(['Radius', 'Angle'] as const)(
    'keeps dragging a %s label when drag start fires after the cursor leaves the label hit area',
    async (constraintType) => {
      const constraint = createConstraintApiObject({
        id: 8,
        type: constraintType,
      })
      const constraintGroup = new Group()
      constraintGroup.name = String(constraint.id)
      const labelChild = new Group()
      labelChild.userData.type = DISTANCE_CONSTRAINT_LABEL
      labelChild.userData.hitObjects = [
        {
          type: 'line',
          line: [
            [22, -8],
            [38, -8],
          ],
        },
        {
          type: 'line',
          line: [
            [38, -8],
            [38, 8],
          ],
        },
        {
          type: 'line',
          line: [
            [38, 8],
            [22, 8],
          ],
        },
        {
          type: 'line',
          line: [
            [22, 8],
            [22, -8],
          ],
        },
      ]
      constraintGroup.add(labelChild)

      const {
        onMouseDownSelection,
        setPlaneIntersectPoint,
        onDragStart,
        onDrag,
        rustContext,
        send,
      } = setUpMoveToolCallbacks({
        apiObjects: [constraint],
        hoveredId: constraint.id,
        getSceneObjectByName: (name) =>
          name === String(constraint.id) ? constraintGroup : null,
      })

      // Keep the label clear of the origin selection target.
      setPlaneIntersectPoint(new Vector2(30, 0))
      expect(onMouseDownSelection()).toBe(true)

      setPlaneIntersectPoint(new Vector2(0, 30))
      onDragStart({
        intersectionPoint: {
          twoD: new Vector2(0, 30),
          threeD: new Vector3(0, 30, 0),
        },
        mouseEvent: createTestMouseEvent(),
        intersects: [],
      })

      expect(send).toHaveBeenCalledWith({
        type: 'update hovered id',
        data: { hoveredId: constraint.id },
      })

      await onDrag({
        intersectionPoint: {
          twoD: new Vector2(1, 31),
          threeD: new Vector3(1, 31, 0),
        },
        mouseEvent: createTestMouseEvent(),
        intersects: [],
      })

      expect(rustContext.previewConstraintLabelDrag).toHaveBeenCalledWith(
        0,
        constraint.id,
        {
          x: { value: 1, units: 'Mm' },
          y: { value: 31, units: 'Mm' },
        }
      )
      expect(
        rustContext.editDistanceConstraintLabelPosition
      ).not.toHaveBeenCalled()

      expect(send).not.toHaveBeenCalledWith({
        type: 'update hovered id',
        data: { hoveredId: null },
      })
    }
  )
})

describe('setUpOnDragAndSelectionClickCallbacks onMove', () => {
  it('should update hovered id when moving onto a segment', () => {
    const start = createPointApiObject({ id: 1, x: 0, y: 0 })
    const end = createPointApiObject({ id: 2, x: 40, y: 0 })
    const line = createLineApiObject({ id: 5, start: 1, end: 2 })

    const { onMove, send } = setUpMoveToolCallbacks({
      apiObjects: [start, end, line],
    })

    onMove({
      intersectionPoint: {
        twoD: new Vector2(20, 0),
        threeD: new Vector3(20, 0, 0),
      },
    })

    expect(send).toHaveBeenCalledWith({
      type: 'update hovered id',
      data: { hoveredId: 5 },
    })
  })

  it('should update hovered id when moving onto the origin', () => {
    const { onMove, send } = setUpMoveToolCallbacks({
      apiObjects: [],
    })

    onMove({
      intersectionPoint: {
        twoD: new Vector2(0, 0),
        threeD: new Vector3(0, 0, 0),
      },
    })

    expect(send).toHaveBeenCalledWith({
      type: 'update hovered id',
      data: { hoveredId: ORIGIN_TARGET },
    })
  })

  it('should update hovered id to a point at the origin instead of the origin target', () => {
    const pointAtOrigin = createPointApiObject({ id: 1, x: 0, y: 0 })
    const { onMove, send } = setUpMoveToolCallbacks({
      apiObjects: [pointAtOrigin],
    })

    onMove({
      intersectionPoint: {
        twoD: new Vector2(0, 0),
        threeD: new Vector3(0, 0, 0),
      },
    })

    expect(send).toHaveBeenCalledWith({
      type: 'update hovered id',
      data: { hoveredId: 1 },
    })
  })

  it('should include hover preview data when hovering a line with hidden non-visual constraints', () => {
    const start = createPointApiObject({ id: 1, x: 0, y: 0 })
    const end = createPointApiObject({ id: 2, x: 40, y: 0 })
    const line = createLineApiObject({ id: 3, start: 1, end: 2 })
    const horizontalConstraint = createConstraintApiObject({
      id: 20,
      type: 'Horizontal',
    })

    const { onMove, send } = setUpMoveToolCallbacks({
      apiObjects: [start, end, line, horizontalConstraint],
      showNonVisualConstraints: false,
    })

    onMove({
      intersectionPoint: {
        twoD: new Vector2(20, 0),
        threeD: new Vector3(20, 0, 0),
      },
    })

    expect(send).toHaveBeenCalledWith({
      type: 'update hovered id',
      data: {
        hoveredId: 3,
        constraintHoverPopups: [{ segmentId: 3, position: [20, 0] }],
      },
    })
  })

  it('should include hover preview data when hovering a point with hidden non-visual constraints', () => {
    const point = createPointApiObject({ id: 1, x: 10, y: 20 })
    const otherPoint = createPointApiObject({ id: 2, x: 20, y: 20 })
    const coincidentConstraint = {
      id: 20,
      kind: {
        type: 'Constraint',
        constraint: {
          type: 'Coincident',
          segments: [1, 2],
        },
      },
      label: '',
      comments: '',
      artifact_id: '0',
      source: { type: 'Simple', range: [0, 0, 0] },
    } as ApiObject

    const { onMove, send } = setUpMoveToolCallbacks({
      apiObjects: [point, otherPoint, coincidentConstraint],
      showNonVisualConstraints: false,
    })

    onMove({
      intersectionPoint: {
        twoD: new Vector2(10, 20),
        threeD: new Vector3(10, 20, 0),
      },
    })

    expect(send).toHaveBeenCalledWith({
      type: 'update hovered id',
      data: {
        hoveredId: 1,
        constraintHoverPopups: [{ segmentId: 1, position: [10, 20] }],
      },
    })
  })

  it('replaces a popup immediately when the pointer moves to an unrelated segment', () => {
    const lineStart = createPointApiObject({ id: 1, x: 0, y: 0 })
    const lineEnd = createPointApiObject({ id: 2, x: 40, y: 0 })
    const line = createLineApiObject({ id: 3, start: 1, end: 2 })
    const horizontalConstraint = createConstraintApiObject({
      id: 20,
      type: 'Horizontal',
    })
    const point = createPointApiObject({ id: 10, x: 60, y: 20 })
    const otherPoint = createPointApiObject({ id: 11, x: 70, y: 20 })
    const coincidentConstraint = {
      id: 21,
      kind: {
        type: 'Constraint',
        constraint: {
          type: 'Coincident',
          segments: [10, 11],
        },
      },
      label: '',
      comments: '',
      artifact_id: '0',
      source: { type: 'Simple', range: [0, 0, 0] },
    } as ApiObject

    const { onMove, send } = setUpMoveToolCallbacks({
      apiObjects: [
        lineStart,
        lineEnd,
        line,
        horizontalConstraint,
        point,
        otherPoint,
        coincidentConstraint,
      ],
      showNonVisualConstraints: false,
    })

    onMove({
      intersectionPoint: {
        twoD: new Vector2(20, 0),
        threeD: new Vector3(20, 0, 0),
      },
    })
    send.mockClear()

    onMove({
      intersectionPoint: {
        twoD: new Vector2(60, 20),
        threeD: new Vector3(60, 20, 0),
      },
    })

    expect(send).toHaveBeenCalledWith({
      type: 'update hovered id',
      data: {
        hoveredId: 10,
        constraintHoverPopups: [{ segmentId: 10, position: [60, 20] }],
      },
    })
  })

  it('starts a fresh popup at the return point after the pointer has left', () => {
    const start = createPointApiObject({ id: 1, x: 0, y: 0 })
    const end = createPointApiObject({ id: 2, x: 40, y: 0 })
    const line = createLineApiObject({ id: 3, start: 1, end: 2 })
    const horizontalConstraint = createConstraintApiObject({
      id: 20,
      type: 'Horizontal',
    })

    const { onMove, send } = setUpMoveToolCallbacks({
      apiObjects: [start, end, line, horizontalConstraint],
      showNonVisualConstraints: false,
    })

    onMove({
      intersectionPoint: {
        twoD: new Vector2(20, 0),
        threeD: new Vector3(20, 0, 0),
      },
    })

    onMove({
      intersectionPoint: {
        twoD: new Vector2(200, 200),
        threeD: new Vector3(200, 200, 0),
      },
    })
    send.mockClear()

    onMove({
      intersectionPoint: {
        twoD: new Vector2(25, 0),
        threeD: new Vector3(25, 0, 0),
      },
    })

    expect(send).toHaveBeenCalledWith({
      type: 'update hovered id',
      data: {
        hoveredId: 3,
        constraintHoverPopups: [{ segmentId: 3, position: [25, 0] }],
      },
    })
  })

  it('does not retain unrelated popups when revisiting a segment', () => {
    const lineStart = createPointApiObject({ id: 1, x: 0, y: 0 })
    const lineEnd = createPointApiObject({ id: 2, x: 40, y: 0 })
    const line = createLineApiObject({ id: 3, start: 1, end: 2 })
    const horizontalConstraint = createConstraintApiObject({
      id: 20,
      type: 'Horizontal',
    })
    const point = createPointApiObject({ id: 10, x: 60, y: 20 })
    const otherPoint = createPointApiObject({ id: 11, x: 70, y: 20 })
    const coincidentConstraint = {
      id: 21,
      kind: {
        type: 'Constraint',
        constraint: {
          type: 'Coincident',
          segments: [10, 11],
        },
      },
      label: '',
      comments: '',
      artifact_id: '0',
      source: { type: 'Simple', range: [0, 0, 0] },
    } as ApiObject

    const { onMove, send } = setUpMoveToolCallbacks({
      apiObjects: [
        lineStart,
        lineEnd,
        line,
        horizontalConstraint,
        point,
        otherPoint,
        coincidentConstraint,
      ],
      showNonVisualConstraints: false,
    })

    onMove({
      intersectionPoint: {
        twoD: new Vector2(20, 0),
        threeD: new Vector3(20, 0, 0),
      },
    })
    onMove({
      intersectionPoint: {
        twoD: new Vector2(60, 20),
        threeD: new Vector3(60, 20, 0),
      },
    })
    send.mockClear()

    onMove({
      intersectionPoint: {
        twoD: new Vector2(25, 0),
        threeD: new Vector3(25, 0, 0),
      },
    })

    expect(send).toHaveBeenCalledWith({
      type: 'update hovered id',
      data: {
        hoveredId: 3,
        constraintHoverPopups: [{ segmentId: 3, position: [25, 0] }],
      },
    })
  })

  it('keeps the badge reachable after leaving the raycast source inside the popup corridor', async () => {
    const start = createPointApiObject({ id: 1, x: 0, y: 0 })
    const end = createPointApiObject({ id: 2, x: 40, y: 0 })
    const line = createLineApiObject({ id: 3, start: 1, end: 2 })
    const constraint = createConstraintApiObject({ id: 20, type: 'Horizontal' })
    const popup = { segmentId: 3, position: [20, 0] }
    const badge = new Group()
    badge.userData.constraintHoverPopup = popup
    badge.userData.hitObjects = [
      { type: 'screenRect', center: [45, 20, 0], sizePx: [12, 12] },
    ]
    const constraintGroup = new Group()
    constraintGroup.name = '20'
    constraintGroup.add(badge)

    const { onMove, onMouseLeave, onClick, send, sceneInfra } =
      setUpMoveToolCallbacks({
        apiObjects: [start, end, line, constraint],
        showNonVisualConstraints: false,
        getSceneObjectByName: (name) =>
          name === '20' ? constraintGroup : null,
      })
    sceneInfra.scene.add(constraintGroup)
    const moveTo = (x: number, y: number) =>
      onMove({
        intersectionPoint: {
          twoD: new Vector2(x, y),
          threeD: new Vector3(x, y, 0),
        },
      })

    moveTo(20, 0)
    moveTo(32, 12)
    // SceneInfra dispatches source-object leave after onMove for the same pointer.
    onMouseLeave({
      selected: new Group(),
      mouseEvent: new MouseEvent('mousemove'),
      isAreaSelectActive: false,
    })
    expect(send.mock.lastCall?.[0].data.constraintHoverPopups).toEqual([popup])

    moveTo(45, 20)
    await onClick({
      intersectionPoint: {
        twoD: new Vector2(45, 20),
        threeD: new Vector3(45, 20, 0),
      },
      mouseEvent: createTestMouseEvent(),
      intersects: [],
    })
    expect(send).toHaveBeenCalledWith({
      type: 'update selected ids',
      data: {
        selectedIds: [20],
        duringAreaSelectIds: [],
        replaceExistingSelection: true,
      },
    })

    moveTo(200, 200)
    expect(send.mock.lastCall?.[0].data.constraintHoverPopups).toEqual([])
  })

  it('keeps the preview while on its source and dismisses immediately after leaving', () => {
    const start = createPointApiObject({ id: 1, x: 0, y: 0 })
    const end = createPointApiObject({ id: 2, x: 40, y: 0 })
    const line = createLineApiObject({ id: 3, start: 1, end: 2 })
    const horizontalConstraint = createConstraintApiObject({
      id: 20,
      type: 'Horizontal',
    })

    const { onMove, send } = setUpMoveToolCallbacks({
      apiObjects: [start, end, line, horizontalConstraint],
      showNonVisualConstraints: false,
    })

    onMove({
      intersectionPoint: {
        twoD: new Vector2(20, 0),
        threeD: new Vector3(20, 0, 0),
      },
    })

    expect(send).toHaveBeenCalledWith({
      type: 'update hovered id',
      data: {
        hoveredId: 3,
        constraintHoverPopups: [{ segmentId: 3, position: [20, 0] }],
      },
    })

    send.mockClear()

    onMove({
      intersectionPoint: {
        twoD: new Vector2(25, 0),
        threeD: new Vector3(25, 0, 0),
      },
    })

    expect(send).not.toHaveBeenCalled()

    onMove({
      intersectionPoint: {
        twoD: new Vector2(200, 200),
        threeD: new Vector3(200, 200, 0),
      },
    })

    expect(send).toHaveBeenCalledWith({
      type: 'update hovered id',
      data: {
        hoveredId: null,
        constraintHoverPopups: [],
      },
    })
  })

  it('keeps the preview on its icon and dismisses immediately after leaving both', () => {
    const start = createPointApiObject({ id: 1, x: 0, y: 0 })
    const end = createPointApiObject({ id: 2, x: 40, y: 0 })
    const line = createLineApiObject({ id: 3, start: 1, end: 2 })
    const horizontalConstraint = createConstraintApiObject({
      id: 20,
      type: 'Horizontal',
    })
    const constraintGroup = new Group()
    constraintGroup.name = '20'
    const badgeChild = new Group()
    badgeChild.userData.hitObjects = [
      {
        type: 'screenRect',
        center: [32, 12, 0],
        sizePx: [20, 20],
      },
    ]
    constraintGroup.add(badgeChild)

    const { onMove, send } = setUpMoveToolCallbacks({
      apiObjects: [start, end, line, horizontalConstraint],
      showNonVisualConstraints: false,
      getSceneObjectByName: (name) => (name === '20' ? constraintGroup : null),
    })

    onMove({
      intersectionPoint: {
        twoD: new Vector2(20, 0),
        threeD: new Vector3(20, 0, 0),
      },
    })
    send.mockClear()

    onMove({
      intersectionPoint: {
        twoD: new Vector2(32, 12),
        threeD: new Vector3(32, 12, 0),
      },
    })

    expect(send).toHaveBeenCalledWith({
      type: 'update hovered id',
      data: {
        hoveredId: 20,
        constraintHoverPopups: [{ segmentId: 3, position: [20, 0] }],
      },
    })

    send.mockClear()
    onMove({
      intersectionPoint: {
        twoD: new Vector2(45, 20),
        threeD: new Vector3(45, 20, 0),
      },
    })

    expect(send).toHaveBeenCalledWith({
      type: 'update hovered id',
      data: {
        hoveredId: null,
        constraintHoverPopups: [],
      },
    })
  })

  it('should clear the constraint hover popup when dragging starts', () => {
    const start = createPointApiObject({ id: 1, x: 0, y: 0 })
    const end = createPointApiObject({ id: 2, x: 40, y: 0 })
    const line = createLineApiObject({ id: 3, start: 1, end: 2 })
    const horizontalConstraint = createConstraintApiObject({
      id: 20,
      type: 'Horizontal',
    })

    const { onMove, onDragStart, send } = setUpMoveToolCallbacks({
      apiObjects: [start, end, line, horizontalConstraint],
      showNonVisualConstraints: false,
    })

    onMove({
      intersectionPoint: {
        twoD: new Vector2(20, 0),
        threeD: new Vector3(20, 0, 0),
      },
    })

    send.mockClear()

    onDragStart({
      intersectionPoint: {
        twoD: new Vector2(20, 0),
        threeD: new Vector3(20, 0, 0),
      },
      mouseEvent: createTestMouseEvent(),
      intersects: [],
      selected: undefined,
    })

    expect(send).toHaveBeenCalledWith({
      type: 'update hovered id',
      data: {
        hoveredId: 3,
        constraintHoverPopups: [],
      },
    })
  })

  it('should clear the hovered id when moving away from the hovered segment', () => {
    const start = createPointApiObject({ id: 1, x: 0, y: 0 })
    const end = createPointApiObject({ id: 2, x: 40, y: 0 })
    const line = createLineApiObject({ id: 5, start: 1, end: 2 })

    const { onMove, send } = setUpMoveToolCallbacks({
      apiObjects: [start, end, line],
      hoveredId: 5,
    })

    onMove({
      intersectionPoint: {
        twoD: new Vector2(200, 200),
        threeD: new Vector3(200, 200, 0),
      },
    })

    expect(send).toHaveBeenCalledWith({
      type: 'update hovered id',
      data: { hoveredId: null },
    })
  })

  it('should not update hovered id during area select', () => {
    const start = createPointApiObject({ id: 1, x: 0, y: 0 })
    const end = createPointApiObject({ id: 2, x: 40, y: 0 })
    const line = createLineApiObject({ id: 5, start: 1, end: 2 })

    const { onMove, send, getObjectByName } = setUpMoveToolCallbacks({
      apiObjects: [start, end, line],
      isAreaSelectActive: true,
    })

    onMove({
      intersectionPoint: {
        twoD: new Vector2(20, 0),
        threeD: new Vector3(20, 0, 0),
      },
    })

    expect(send).not.toHaveBeenCalled()
    expect(getObjectByName).not.toHaveBeenCalled()
  })

  it('should avoid redundant hover updates when the hovered segment is unchanged', () => {
    const start = createPointApiObject({ id: 1, x: 0, y: 0 })
    const end = createPointApiObject({ id: 2, x: 40, y: 0 })
    const line = createLineApiObject({ id: 5, start: 1, end: 2 })

    const { onMove, send } = setUpMoveToolCallbacks({
      apiObjects: [start, end, line],
      hoveredId: 5,
    })

    onMove({
      intersectionPoint: {
        twoD: new Vector2(20, 0),
        threeD: new Vector3(20, 0, 0),
      },
    })

    expect(send).not.toHaveBeenCalled()
  })
})

describe('setUpOnDragAndSelectionClickCallbacks onClick', () => {
  it('uses the modeling session keymap to replace an existing sketch selection', async () => {
    const sketch = createSketchApiObject({ id: 10 })
    const point = createPointApiObject({ id: 11, x: 10, y: 20 })
    const { onClick, send } = setUpMoveToolCallbacks({
      apiObjects: [sketch, point],
      sketchId: 10,
      selectedIds: [12],
      selectionKeymap: () => ({
        matchClick: (event) =>
          event.ctrlKey
            ? {
                id: 'zds.selection.replace',
                command: 'zds.selection.replace',
                title: 'Replace selection',
                keystrokes: ['ctrl+click'],
                source: 'User',
              }
            : undefined,
      }),
    })
    await onClick({
      mouseEvent: new MouseEvent('mouseup', { ctrlKey: true }),
      intersectionPoint: {
        twoD: new Vector2(10, 20),
        threeD: new Vector3(10, 20, 0),
      },
      intersects: [],
    })
    expect(send).toHaveBeenCalledWith({
      type: 'update selected ids',
      data: {
        selectedIds: [11],
        duringAreaSelectIds: [],
        replaceExistingSelection: true,
      },
    })
  })

  it('should ignore overlapping points from earlier sketches and select from the active sketch', async () => {
    const firstSketch = createSketchApiObject({ id: 1 })
    const firstSketchPoint = createPointApiObject({ id: 2, x: 10, y: 20 })
    const activeSketch = createSketchApiObject({ id: 10 })
    const activeSketchPoint = createPointApiObject({ id: 11, x: 10, y: 20 })

    const { onClick, send } = setUpMoveToolCallbacks({
      apiObjects: [
        firstSketch,
        firstSketchPoint,
        activeSketch,
        activeSketchPoint,
      ],
      sketchId: 10,
    })

    await onClick({
      mouseEvent: createTestMouseEvent(),
      intersectionPoint: {
        twoD: new Vector2(10, 20),
        threeD: new Vector3(10, 20, 0),
      },
      intersects: [],
    })

    expect(send).toHaveBeenCalledWith({
      type: 'update selected ids',
      data: { selectedIds: [11], duringAreaSelectIds: [] },
    })
  })
})

describe('setUpOnDragAndSelectionClickCallbacks onAreaSelect', () => {
  it('should select contained line segments from api objects without scene geometry', () => {
    const start = createPointApiObject({ id: 1, x: 0, y: 0, owner: 5 })
    const end = createPointApiObject({ id: 2, x: 10, y: 0, owner: 5 })
    const line = createLineApiObject({ id: 5, start: 1, end: 2 })

    const { onAreaSelect, send, getObjectByName } = setUpMoveToolCallbacks({
      apiObjects: [start, end, line],
    })

    onAreaSelect({
      startPoint: {
        twoD: new Vector2(-5, -5),
        threeD: new Vector3(-5, -5, 0),
      },
      currentPoint: {
        twoD: new Vector2(15, 5),
        threeD: new Vector3(15, 5, 0),
      },
    })

    expect(send).toHaveBeenCalledWith({
      type: 'update selected ids',
      data: { duringAreaSelectIds: [5] },
    })
    expect(getObjectByName).toHaveBeenCalledTimes(1)
  })

  it('should ignore area select updates during right-click drag', () => {
    const start = createPointApiObject({ id: 1, x: 0, y: 0, owner: 5 })
    const end = createPointApiObject({ id: 2, x: 10, y: 0, owner: 5 })
    const line = createLineApiObject({ id: 5, start: 1, end: 2 })

    const { onAreaSelect, send, getObjectByName } = setUpMoveToolCallbacks({
      apiObjects: [start, end, line],
    })

    onAreaSelect({
      mouseEvent: new MouseEvent('mousemove', { buttons: 2 }),
      startPoint: {
        twoD: new Vector2(-5, -5),
        threeD: new Vector3(-5, -5, 0),
      },
      currentPoint: {
        twoD: new Vector2(15, 5),
        threeD: new Vector3(15, 5, 0),
      },
    })

    expect(send).not.toHaveBeenCalled()
    expect(getObjectByName).not.toHaveBeenCalled()
  })

  it('should not treat an arc as contained when its sweep extends outside the box', () => {
    const center = createPointApiObject({ id: 1, x: 0, y: 0, owner: 4 })
    const start = createPointApiObject({ id: 2, x: 10, y: 0, owner: 4 })
    const end = createPointApiObject({ id: 3, x: -10, y: 0, owner: 4 })
    const arc = createArcApiObject({ id: 4, center: 1, start: 2, end: 3 })

    const { onAreaSelect, send } = setUpMoveToolCallbacks({
      apiObjects: [center, start, end, arc],
    })

    onAreaSelect({
      startPoint: {
        twoD: new Vector2(-11, -1),
        threeD: new Vector3(-11, -1, 0),
      },
      currentPoint: {
        twoD: new Vector2(11, 1),
        threeD: new Vector3(11, 1, 0),
      },
    })

    expect(send).toHaveBeenCalledWith({
      type: 'update selected ids',
      data: { duringAreaSelectIds: [] },
    })
  })

  it('should select line segments that intersect the box in intersection mode', () => {
    const start = createPointApiObject({ id: 1, x: -10, y: 0, owner: 5 })
    const end = createPointApiObject({ id: 2, x: 10, y: 0, owner: 5 })
    const line = createLineApiObject({ id: 5, start: 1, end: 2 })

    const { onAreaSelect, send } = setUpMoveToolCallbacks({
      apiObjects: [start, end, line],
    })

    onAreaSelect({
      startPoint: {
        twoD: new Vector2(1, -1),
        threeD: new Vector3(1, -1, 0),
      },
      currentPoint: {
        twoD: new Vector2(-1, 1),
        threeD: new Vector3(-1, 1, 0),
      },
    })

    expect(send).toHaveBeenCalledWith({
      type: 'update selected ids',
      data: { duringAreaSelectIds: [5] },
    })
  })

  it('should select arcs that intersect the box in intersection mode', () => {
    const center = createPointApiObject({ id: 1, x: 0, y: 0, owner: 4 })
    const start = createPointApiObject({ id: 2, x: 10, y: 0, owner: 4 })
    const end = createPointApiObject({ id: 3, x: -10, y: 0, owner: 4 })
    const arc = createArcApiObject({ id: 4, center: 1, start: 2, end: 3 })

    const { onAreaSelect, send } = setUpMoveToolCallbacks({
      apiObjects: [center, start, end, arc],
    })

    onAreaSelect({
      startPoint: {
        twoD: new Vector2(1, 11),
        threeD: new Vector3(1, 11, 0),
      },
      currentPoint: {
        twoD: new Vector2(-1, 9),
        threeD: new Vector3(-1, 9, 0),
      },
    })

    expect(send).toHaveBeenCalledWith({
      type: 'update selected ids',
      data: { duringAreaSelectIds: [4] },
    })
  })
})
