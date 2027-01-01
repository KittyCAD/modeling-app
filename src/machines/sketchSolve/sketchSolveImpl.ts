import type { SketchCatalog, SketchTool } from '@src/lib/kcl/sketch/workflow'
import type {
  ApiObject,
  Expr,
  SceneGraphDelta,
  SegmentCtor,
  SourceDelta,
} from '@rust/kcl-lib/bindings/FrontendApi'
import type { SourceRange } from '@rust/kcl-lib/bindings/SourceRange'
import type { SceneEntities } from '@src/clientSideScene/sceneEntities'
import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import type { KclManager } from '@src/lang/KclManager'
import { resolveToCodeRef } from '@src/lang/queryAst'
import type RustContext from '@src/lib/rustContext'
import type { Themes } from '@src/lib/theme'
import type {
  DefaultPlane,
  ExtrudeFacePlane,
  OffsetPlane,
  Selections,
} from '@src/machines/modelingSharedTypes'
import {
  type SegmentRenderState,
  resetSketchSolvePointHandleCount,
  segmentUtilsMap,
} from '@src/machines/sketchSolve/segments'
import {
  ORIGIN_TARGET,
  type SelectionCoordinates,
  type SketchSolveSelectionId,
  getObjectSelectionIds,
  isObjectSelectionId,
} from '@src/machines/sketchSolve/sketchSolveSelection'
import { Group } from 'three'

import { EditorSelection, StateEffect, Transaction } from '@codemirror/state'
import { disposeGroupChildren } from '@src/clientSideScene/sceneHelpers'
import {
  SKETCH_LAYER,
  SKETCH_SOLVE_GROUP,
} from '@src/clientSideScene/sceneUtils'
import { selectionDispatchedBySketchSolveEvent } from '@src/editor/plugins/sketchSelection'
import { compilationIssuesToDiagnostics } from '@src/lang/errors'
import { getSketchBlockForArtifact } from '@src/lang/std/artifactGraph'
import type { ArtifactGraph } from '@src/lang/wasm'
import { SKETCH_FILE_VERSION } from '@src/lib/constants'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import { isNonNullable, isOverlap } from '@src/lib/utils'
import type { InvisibleConstraintDisplayState } from '@src/machines/sketchSolve/constraints/InvisibleConstraintSpriteBuilder'
import {
  CONSTRAINT_TYPE,
  isCircleSegment,
  isConstraint,
  isConstruction as isConstructionSegment,
  isControlPointSplineSegment,
  isPointSegment,
} from '@src/machines/sketchSolve/constraints/constraintUtils'
import {
  type ConstraintHoverPopup,
  createInvisibleConstraintLookup,
  findSegmentsForInvisibleConstraint,
  getInvisibleConstraintSegmentHoverColor,
  isInvisibleConstraintObject,
  isInvisibleConstraintSegmentSecondaryHovered,
} from '@src/machines/sketchSolve/constraints/invisibleConstraintSpriteUtils'
import { updateOriginSprite } from '@src/machines/sketchSolve/originSprite'
import { getCurrentSketchObjectsById } from '@src/machines/sketchSolve/sceneGraphUtils'
import { deriveSegmentFreedom } from '@src/machines/sketchSolve/segmentsUtils'
import {
  getSketchSolveBlockingIssues,
  getSketchSolveExecOutcomeIssues,
  toastSketchSolveError,
  toastSketchSolveExecOutcomeErrors,
} from '@src/machines/sketchSolve/sketchSolveErrors'

import type { ActiveSketchTool } from '@src/lib/kcl/sketch/activeTool'
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer'
export {
  getObjectSelectionIds,
  isObjectSelectionId,
  ORIGIN_TARGET,
  type SelectionCoordinates,
  type SketchSolveSelectionId,
  type SketchSpecialTarget,
} from '@src/machines/sketchSolve/sketchSolveSelection'

export type EquipTool = SketchTool['id']
export type SketchSourceChangedEvent = {
  type: 'sketch source changed'
  data: { sketchNames: readonly string[] }
}

export type SketchSolveMachineEvent =
  | SketchSourceChangedEvent
  | { type: 'exit' }
  | { type: 'escape' }
  | { type: 'pick hovered tool' }
  | { type: 'unequip tool' }
  | {
      type: 'equip tool'
      data: { tool: EquipTool }
      keepSelection?: boolean
      forceEquip?: boolean
    }
  | {
      type: 'Dimension' | 'construction'
      keepSelection?: boolean
    }
  | { type: 'toggle non-visual constraints' }
  | {
      type: 'update selected ids'
      data: {
        selectedIds?: Array<SketchSolveSelectionId>
        duringAreaSelectIds?: Array<number>
        replaceExistingSelection?: boolean
        selectionCoordinates?: SelectionCoordinates
      }
    }
  | {
      type: 'update hovered id'
      data: {
        hoveredId: SketchSolveSelectionId | null
        constraintHoverPopups?: ConstraintHoverPopup[]
      }
    }
  | {
      type: 'update selected ids from code selection'
      data: {
        ranges: SourceRange[]
      }
    }
  | {
      type: 'tool released'
      previous: ActiveSketchTool
      keepSelection?: boolean
      next?: { tool: EquipTool; keepSelection: boolean }
    }
  | { type: 'exit complete' }
  | UpdateSketchOutcomeEvent
  | { type: 'delete selected' }
  | {
      type: 'set draft entities'
      data: {
        segmentIds: Array<number>
        constraintIds: Array<number>
      }
    }
  | { type: 'clear draft entities' }
  | {
      type: 'start editing constraint'
      data: { constraintId: number }
    }
  | { type: 'stop editing constraint' }

export type UpdateSketchOutcomeEvent = {
  type: 'update sketch outcome'
  data: {
    sourceDelta: SourceDelta
    sceneGraphDelta: SceneGraphDelta
    /**
     * If true, transient preview states still update exec-outcome issues so the
     * sketch can render warning/error styling, but repeated toast errors are
     * suppressed until the interaction commits.
     */
    suppressExecOutcomeIssues?: boolean
    /**
     * Defaults to true because most sketch-solve outcomes come from point/click
     * tools whose Rust-generated sourceDelta is the new source of truth. Direct
     * CodeMirror executions set this false: their sourceDelta is only the
     * already-typed snapshot that produced the sceneGraphDelta, so replaying it
     * back into CodeMirror later can overwrite newer user edits.
     */
    updateEditor?: boolean
    /**
     * Defaults to true. Set to false to skip persisting to disk, which is useful
     * for high-frequency preview/drag updates.
     */
    writeToDisk?: boolean
    /**
     * Defaults to the same value as `writeToDisk` when `updateEditor` is true.
     * Ignored when `updateEditor` is false because there is no editor write to
     * attach a history entry to.
     */
    addToHistory?: boolean
    /**
     * Defaults to true. Drag previews set this false and let the final drag
     * outcome refresh lint diagnostics using the committed source and metadata.
     */
    refreshLintDiagnostics?: boolean
    checkpointId?: number | null
  }
}

export type SketchSolveContext = {
  sketchTools?: SketchCatalog
  sketchSolveToolName: EquipTool | null
  activeTool?: ActiveSketchTool
  selectedIds: Array<SketchSolveSelectionId>
  selectionCoordinates: SelectionCoordinates
  duringAreaSelectIds: Array<number>
  hoveredId: SketchSolveSelectionId | null
  constraintHoverPopups: ConstraintHoverPopup[]
  sketchExecOutcome?: {
    sourceDelta: SourceDelta
    sceneGraphDelta: SceneGraphDelta
  }
  draftEntities?: {
    segmentIds: Array<number>
    constraintIds: Array<number>
    lineCheckpointId?: number | null
  }
  editingConstraintId?: number
  showNonVisualConstraints: boolean
  initialPlane?: DefaultPlane | OffsetPlane | ExtrudeFacePlane
  sketchId: number
  // Dependencies passed from parent
  sceneInfra: SceneInfra
  sceneEntitiesManager: SceneEntities
  rustContext: RustContext
  kclManager: KclManager
}

export interface SketchDispatch {
  getSnapshot(): { status: string; context: SketchSolveContext }
  send(event: SketchSolveMachineEvent): void
}
export type SolveActionArgs = {
  context: SketchSolveContext
  self: SketchDispatch
}
type SketchUpdate<K extends SketchSolveMachineEvent['type']> =
  SolveActionArgs & { event: Extract<SketchSolveMachineEvent, { type: K }> }

export function sendToActorIfActive<E extends { type: string }>(
  actor:
    | { getSnapshot(): { status: string }; send(event: E): void }
    | undefined,
  event: E
): boolean {
  if (!actor || actor.getSnapshot().status !== 'active') {
    return false
  }

  actor.send(event)
  return true
}

/**
 * Helper function to build a segment ctor from a scene graph object.
 * Returns null if the object is not a segment or if required data is missing.
 */
export function buildSegmentCtorFromObject(
  obj: ApiObject,
  objects: Array<ApiObject>
): SegmentCtor | null {
  if (isPointSegment(obj)) {
    return {
      type: 'Point',
      position: {
        x: {
          type: 'Number',
          value: obj.kind.segment.position.x.value,
          units: obj.kind.segment.position.x.units,
        },
        y: {
          type: 'Number',
          value: obj.kind.segment.position.y.value,
          units: obj.kind.segment.position.y.units,
        },
      },
    }
  } else if (
    obj?.kind?.type === 'Segment' &&
    obj.kind?.segment?.type === 'Line'
  ) {
    const startPoint = getLinkedPoint({
      objects,
      pointId: obj.kind.segment.start,
    })
    const endPoint = getLinkedPoint({
      objects,
      pointId: obj.kind.segment.end,
    })
    if (!startPoint || !endPoint) {
      console.error('Failed to find linked points for Line segment', obj)
      return null
    }
    return {
      type: 'Line',
      start: startPoint,
      end: endPoint,
    }
  } else if (
    obj?.kind?.type === 'Segment' &&
    obj.kind?.segment?.type === 'Arc'
  ) {
    const centerPoint = getLinkedPoint({
      objects,
      pointId: obj.kind.segment.center,
    })
    const startPoint = getLinkedPoint({
      objects,
      pointId: obj.kind.segment.start,
    })
    const endPoint = getLinkedPoint({
      objects,
      pointId: obj.kind.segment.end,
    })
    if (!centerPoint || !startPoint || !endPoint) {
      console.error('Failed to find linked points for Arc segment', obj)
      return null
    }
    return {
      type: 'Arc',
      center: centerPoint,
      start: startPoint,
      end: endPoint,
      direction: obj.kind.segment.direction,
    }
  } else if (isCircleSegment(obj)) {
    const ctor = obj.kind.segment.ctor
    if (ctor.type !== 'Circle') {
      console.error('Failed to find circle ctor for Circle segment', obj)
      return null
    }
    const centerPoint = getLinkedPoint({
      objects,
      pointId: obj.kind.segment.center,
    })
    const startPoint = getLinkedPoint({
      objects,
      pointId: obj.kind.segment.start,
    })
    if (!centerPoint || !startPoint) {
      console.error('Failed to find linked points for Circle segment', obj)
      return null
    }
    return {
      type: 'Circle',
      center: centerPoint,
      start: startPoint,
    }
  } else if (isControlPointSplineSegment(obj)) {
    const points = obj.kind.segment.controls
      .map((pointId) => getLinkedPoint({ objects, pointId }))
      .filter((point) => point !== null)
    if (points.length !== obj.kind.segment.controls.length) {
      console.error(
        'Failed to find linked points for ControlPointSpline segment',
        obj
      )
      return null
    }
    return {
      type: 'ControlPointSpline',
      points,
      construction: obj.kind.segment.construction,
    }
  }
  return null
}

/**
 * Helper function to update a segment group with the given input and selection state.
 * Determines the correct segment update method based on the input type.
 */
export function updateSegmentGroup({
  apiObject,
  group,
  state,
  scale,
  theme,
  hasSolveErrors,
  objects,
}: {
  apiObject: ApiObject
  group: Group
  state: SegmentRenderState
  scale: number
  theme: Themes
  hasSolveErrors: boolean
  objects: ApiObject[]
}): void {
  const input = buildSegmentCtorFromObject(apiObject, objects)
  if (!input) {
    return
  }

  const freedomResult = deriveSegmentFreedom(apiObject, objects)

  if (input.type === 'Point') {
    segmentUtilsMap.PointSegment.update({
      apiObject,
      input,
      theme,
      scale,
      group,
      state,
      hasSolveErrors,
      freedom: freedomResult,
    })
  } else if (input.type === 'Line') {
    segmentUtilsMap.LineSegment.update({
      apiObject,
      input,
      theme,
      scale,
      group,
      state,
      hasSolveErrors,
      freedom: freedomResult,
    })
  } else if (input.type === 'Arc') {
    segmentUtilsMap.ArcSegment.update({
      apiObject,
      input,
      theme,
      scale,
      group,
      state,
      hasSolveErrors,
      freedom: freedomResult,
    })
  } else if (input.type === 'Circle') {
    segmentUtilsMap.CircleSegment.update({
      apiObject,
      input,
      theme,
      scale,
      group,
      state,
      hasSolveErrors,
      freedom: freedomResult,
    })
  } else if (input.type === 'ControlPointSpline') {
    segmentUtilsMap.ControlPointSplineSegment.update({
      apiObject,
      input,
      theme,
      scale,
      group,
      state,
      hasSolveErrors,
      freedom: freedomResult,
    })
  }
}

/**
 * Helper function to initialize a segment group with the given input.
 * Determines the correct segment init method based on the input type.
 */
function initSegmentGroup({
  apiObject,
  objects,
}: {
  apiObject: ApiObject
  objects: ApiObject[]
}): Group | Error {
  const input = buildSegmentCtorFromObject(apiObject, objects)
  if (!input) {
    return new Error(`Unknown input type: ${(apiObject.kind as any).type}`)
  }

  const id = apiObject.id
  const isConstruction = isConstructionSegment(apiObject)

  let group
  if (input.type === 'Point') {
    group = segmentUtilsMap.PointSegment.init({
      apiObject,
      input,
      id,
      isConstruction,
    })
  } else if (input.type === 'Line') {
    group = segmentUtilsMap.LineSegment.init({
      apiObject,
      input,
      id,
      isConstruction,
    })
  } else if (input.type === 'Arc') {
    group = segmentUtilsMap.ArcSegment.init({
      apiObject,
      input,
      id,
      isConstruction,
    })
  } else if (input.type === 'Circle') {
    group = segmentUtilsMap.CircleSegment.init({
      apiObject,
      input,
      id,
      isConstruction,
    })
  } else if (input.type === 'ControlPointSpline') {
    group = segmentUtilsMap.ControlPointSplineSegment.init({
      apiObject,
      input,
      id,
      isConstruction,
    })
  }
  if (group instanceof Group) {
    return group
  }
  return new Error(`Unknown input type: ${(input as any).type}`)
}

export interface IUpdateSketchSceneGraph {
  sceneGraphDelta: SceneGraphDelta
  context: SketchSolveContext
  selectedIds: Array<SketchSolveSelectionId>
  duringAreaSelectIds: Array<number>
}
export const updateSketchSceneGraphEffect =
  StateEffect.define<IUpdateSketchSceneGraph>()

/**
 * Updates the Three.js scene graph based on a SceneGraphDelta.
 * This handles creating, updating, and invalidating segment groups.
 */
export function updateSceneGraphFromDelta({
  sceneGraphDelta,
  context,
  selectedIds,
  duringAreaSelectIds,
}: IUpdateSketchSceneGraph): void {
  const objects = sceneGraphDelta.new_graph.objects
  const hasSolveErrors =
    getSketchSolveBlockingIssues(sceneGraphDelta).length > 0
  const currentSketchObjects = getCurrentSketchObjectsById(
    objects,
    context.sketchId
  )
  const factor = getSketchSolveScaleFactor(context)

  const sketchSolveGroup =
    context.sceneInfra.scene.getObjectByName(SKETCH_SOLVE_GROUP)

  const hoveredSegmentIds = getHoveredSegmentIds(context.hoveredId, objects)
  const hoveredObjectId = isObjectSelectionId(context.hoveredId)
    ? context.hoveredId
    : null
  const draftEntityIds = context.draftEntities?.segmentIds

  // If invalidates_ids is true, we need to delete everything and start fresh
  // because the old IDs can't be trusted
  if (sceneGraphDelta.invalidates_ids && sketchSolveGroup instanceof Group) {
    resetSketchSolvePointHandleCount()
    disposeGroupChildren(sketchSolveGroup)
  } else {
    // This invalidation logic is kinda based on some heuristics and is not exhaustive,
    // so there are bugs, it's here to let some direct editing of the code from
    // hackSetProgram in `src/lang/lsp/kcl/index.ts`.
    // The proper way to do this is to get an invalidation signal from the rust side.
    const invalidateScene = sketchSolveGroup?.children.some((child) => {
      const childId = Number(child.name)
      // check if number
      if (Number.isNaN(childId)) {
        return
      }
      // check id is not greater than new_graph.objects length
      return childId >= sceneGraphDelta.new_graph.objects.length
    })
    if (invalidateScene && sketchSolveGroup instanceof Group) {
      resetSketchSolvePointHandleCount()
      disposeGroupChildren(sketchSolveGroup)
    }
  }

  if (sketchSolveGroup instanceof Group) {
    updateOriginSprite(
      sketchSolveGroup,
      factor,
      context.sceneInfra.theme,
      getOriginSpriteState(context)
    )
  }

  const constraintDisplayState = getInvisibleConstraintDisplayState(
    context,
    objects
  )
  currentSketchObjects.forEach((obj) => {
    // sketch is not a drawable object
    if (obj.kind.type === 'Sketch') {
      return
    }

    // Combine selectedIds and duringAreaSelectIds for highlighting
    const allSelectedIds = Array.from(
      new Set([...getObjectSelectionIds(selectedIds), ...duringAreaSelectIds])
    )

    // Render constraints
    if (isConstraint(obj)) {
      const foundObject = context.sceneInfra.scene.getObjectByName(
        String(obj.id)
      )
      let constraintGroup: Group | null =
        foundObject instanceof Group ? foundObject : null
      if (!constraintGroup) {
        constraintGroup = segmentUtilsMap.Constraint.init(obj)
        if (constraintGroup) {
          if (sketchSolveGroup) {
            constraintGroup.traverse((child) => child.layers.set(SKETCH_LAYER))
            constraintGroup.layers.set(SKETCH_LAYER)
            sketchSolveGroup.add(constraintGroup)
          }
        }
      }
      if (constraintGroup) {
        segmentUtilsMap.Constraint.update(
          constraintGroup,
          obj,
          objects,
          factor,
          context.sceneInfra,
          allSelectedIds,
          hoveredObjectId,
          constraintDisplayState
        )
      }
      return
    }
    let group = context.sceneInfra.scene.getObjectByName(String(obj.id))
    const ctor = buildSegmentCtorFromObject(obj, objects)
    const state = getSegmentRenderState(
      obj.id,
      selectedIds,
      duringAreaSelectIds,
      context.hoveredId,
      hoveredSegmentIds,
      draftEntityIds,
      objects
    )
    if (!(group instanceof Group)) {
      if (!ctor) {
        return
      }
      const newGroup = initSegmentGroup({
        apiObject: obj,
        objects,
      })
      if (newGroup instanceof Error) {
        console.error('Failed to init segment group for object', obj.id)
        return
      }
      if (sketchSolveGroup) {
        newGroup.traverse((child) => {
          child.layers.set(SKETCH_LAYER)
        })
        newGroup.layers.set(SKETCH_LAYER)
        sketchSolveGroup.add(newGroup)
      }
      group = newGroup
    }
    if (!(group instanceof Group) || !ctor) {
      return
    }

    updateSegmentGroup({
      apiObject: obj,
      group,
      state,
      scale: factor,
      theme: context.sceneInfra.theme,
      hasSolveErrors,
      objects,
    })
  })
}

function getLinkedPoint({
  pointId,
  objects,
}: {
  pointId: number
  objects: Array<ApiObject>
}): { x: Expr; y: Expr } | null {
  const point = objects[pointId]
  if (!isPointSegment(point)) {
    return null
  }
  return {
    x: {
      type: 'Var',
      value: point.kind.segment.position.x.value,
      units: point.kind.segment.position.x.units,
    },
    y: {
      type: 'Var',
      value: point.kind.segment.position.y.value,
      units: point.kind.segment.position.y.units,
    },
  }
}

////////////// --Actions-- //////////////////

export function initializeIntersectionPlane({ context }: SolveActionArgs) {
  if (context.initialPlane) {
    context.sceneEntitiesManager.initSketchSolveEntityOrientation(
      context.initialPlane
    )
  }
}

export function clearHoverCallbacks({ self, context }: SolveActionArgs) {
  // Clear hover callbacks to prevent interference with tool operations
  context.sceneInfra.setCallbacks({
    onMouseEnter: () => {},
    onMouseLeave: () => {},
    onAreaSelectStart: () => {},
    onAreaSelect: () => {},
    onAreaSelectEnd: () => {},
    onMouseDownSelection: () => false,
  })

  const sketchSegments =
    context.sceneInfra.scene.getObjectByName(SKETCH_SOLVE_GROUP)

  // Clean up selection box if it exists
  const selectionBoxGroup = sketchSegments?.getObjectByName('selectionBox')
  if (selectionBoxGroup) {
    selectionBoxGroup.traverse((child) => {
      if (
        child instanceof CSS2DObject &&
        child.element instanceof HTMLElement
      ) {
        child.element.remove()
      }
    })
    selectionBoxGroup.removeFromParent()
  }
}

export function cleanupSketchSolveGroup(sceneInfra: SceneInfra) {
  sceneInfra.setOnBeforeRender(null)
  const sketchSegments = sceneInfra.scene.getObjectByName(SKETCH_SOLVE_GROUP)
  if (!sketchSegments || !(sketchSegments instanceof Group)) {
    // no segments to clean
    return
  }
  resetSketchSolvePointHandleCount()
  disposeGroupChildren(sketchSegments)
}

function getSelectionCoordinatesForIds(
  selectedIds: readonly SketchSolveSelectionId[],
  selectionCoordinates: SelectionCoordinates
): SelectionCoordinates {
  const nextSelectionCoordinates: SelectionCoordinates = {}
  for (const selectedId of selectedIds) {
    if (typeof selectedId !== 'number') {
      continue
    }

    const clickPoint = selectionCoordinates[selectedId]
    if (clickPoint) {
      nextSelectionCoordinates[selectedId] = clickPoint
    }
  }

  return nextSelectionCoordinates
}

export function updateSelectedIds({
  event,
  context,
}: SketchUpdate<'update selected ids'>) {
  const updates: Partial<SketchSolveContext> = {}

  // Handle duringAreaSelectIds update (for area select during drag)
  if (event.data.duringAreaSelectIds !== undefined) {
    updates.duringAreaSelectIds = event.data.duringAreaSelectIds
  }

  // Handle regular selectedIds update (for click selection, etc.)
  if (event.data.selectedIds !== undefined) {
    const selectionCoordinates = {
      ...context.selectionCoordinates,
      ...(event.data.selectionCoordinates ?? {}),
    }
    let nextSelectedIds: SketchSolveSelectionId[]

    // If empty array is provided, clear the selection
    if (event.data.selectedIds.length === 0) {
      nextSelectedIds = []
    } else if (event.data.replaceExistingSelection) {
      nextSelectedIds = event.data.selectedIds
    } else {
      const first = event.data.selectedIds[0]
      if (
        event.data.selectedIds.length === 1 &&
        first !== undefined &&
        context.selectedIds.includes(first)
      ) {
        // If only one ID is selected and it's already in the selection, remove only it from the selection
        nextSelectedIds = context.selectedIds.filter((id) => id !== first)
      } else {
        // Merge new IDs with existing selection
        nextSelectedIds = Array.from(
          new Set([...context.selectedIds, ...event.data.selectedIds])
        )
      }
    }

    updates.selectedIds = nextSelectedIds
    updates.selectionCoordinates = getSelectionCoordinatesForIds(
      nextSelectedIds,
      selectionCoordinates
    )
  }

  return updates
}

export function updateSelectedIdsFromCodeSelection({
  context,
  event,
}: SketchUpdate<'update selected ids from code selection'>): Partial<SketchSolveContext> {
  const objects = context.sketchExecOutcome?.sceneGraphDelta.new_graph.objects
  if (!objects) {
    return {
      selectedIds: [],
      selectionCoordinates: {},
      duringAreaSelectIds: [],
    }
  }

  return {
    selectedIds: getObjectIdsForCodeSelectionRanges(
      getCurrentSketchObjectsById(objects, context.sketchId),
      event.data.ranges
    ),
    selectionCoordinates: {},
    duringAreaSelectIds: [],
  }
}

// Updates codemirror selection highlights based on currently selected objects.
export function updateSelectedCodeHighlight({ context }: SolveActionArgs) {
  const objects = context.sketchExecOutcome?.sceneGraphDelta.new_graph.objects
  if (!objects) {
    return
  }

  const selectedObjectIds = Array.from(
    new Set([
      ...getObjectSelectionIds(context.selectedIds),
      ...context.duringAreaSelectIds,
    ])
  )

  // Deduplicate sources as different selected ids can refer to the same objects
  // eg. line point and its owner line, or overlap between selectedIds and areaSelectIds.
  const sourceRanges = dedupeSourceRanges(
    selectedObjectIds.flatMap((id) => getSourceRangesForObjectId(objects, id))
  ).sort((a, b) => a[0] - b[0])
  const codeMirrorSelections = sourceRanges.flatMap((range) =>
    range[1]
      ? [
          EditorSelection.cursor(
            Math.min(range[1], context.kclManager.code.length)
          ),
        ]
      : []
  )

  context.kclManager.editorView.dispatch({
    selection: EditorSelection.create(
      codeMirrorSelections.length
        ? codeMirrorSelections
        : [EditorSelection.cursor(context.kclManager.code.length)],
      Math.max(codeMirrorSelections.length - 1, 0)
    ),
    annotations: selectionDispatchedBySketchSolveEvent,
  })
}

export function refreshSelectionStyling({ context }: SolveActionArgs) {
  // Update selection styling for all existing sketch-solve segments
  if (!context.sketchExecOutcome?.sceneGraphDelta) {
    return
  }
  const sceneGraphDelta = context.sketchExecOutcome.sceneGraphDelta
  const objects = sceneGraphDelta.new_graph.objects
  const hasSolveErrors =
    getSketchSolveBlockingIssues(sceneGraphDelta).length > 0
  const currentSketchObjects = getCurrentSketchObjectsById(
    objects,
    context.sketchId
  )
  const factor = getSketchSolveScaleFactor(context)
  const hoveredSegmentIds = getHoveredSegmentIds(context.hoveredId, objects)
  const hoveredObjectId = isObjectSelectionId(context.hoveredId)
    ? context.hoveredId
    : null

  // Combine selectedIds and duringAreaSelectIds for highlighting
  const allSelectedIds = Array.from(
    new Set([
      ...getObjectSelectionIds(context.selectedIds),
      ...context.duringAreaSelectIds,
    ])
  )

  // Get draft entity IDs from context
  const draftEntityIds = context.draftEntities?.segmentIds

  const sketchSolveGroup =
    context.sceneInfra.scene.getObjectByName(SKETCH_SOLVE_GROUP)
  if (sketchSolveGroup instanceof Group) {
    updateOriginSprite(
      sketchSolveGroup,
      factor,
      context.sceneInfra.theme,
      getOriginSpriteState(context)
    )
  }

  const constraintDisplayState = getInvisibleConstraintDisplayState(
    context,
    objects
  )
  currentSketchObjects.forEach((obj) => {
    if (obj.kind.type === 'Sketch') {
      return
    }
    if (obj.kind.type === 'Constraint') {
      const foundObject = context.sceneInfra.scene.getObjectByName(
        String(obj.id)
      )
      let constraintGroup: Group | null =
        foundObject instanceof Group ? foundObject : null
      if (constraintGroup) {
        segmentUtilsMap.Constraint.update(
          constraintGroup,
          obj,
          objects,
          factor,
          context.sceneInfra,
          allSelectedIds,
          hoveredObjectId,
          constraintDisplayState
        )
      }
    } else {
      const group = context.sceneInfra.scene.getObjectByName(String(obj.id))
      if (!(group instanceof Group)) {
        return
      }
      const ctor = buildSegmentCtorFromObject(obj, objects)
      if (!ctor) {
        return
      }
      updateSegmentGroup({
        apiObject: obj,
        group,
        state: getSegmentRenderState(
          obj.id,
          context.selectedIds,
          context.duringAreaSelectIds,
          context.hoveredId,
          hoveredSegmentIds,
          draftEntityIds,
          objects
        ),
        scale: factor,
        theme: context.sceneInfra.theme,
        hasSolveErrors,
        objects,
      })
    }
  })
}

export function updateHoveredId({
  context,
  event,
}: SketchUpdate<'update hovered id'>): Partial<SketchSolveContext> {
  const hoveredId = event.data.hoveredId
  let highlightRanges: SourceRange[] = []

  if (isObjectSelectionId(hoveredId)) {
    const objects = context.sketchExecOutcome?.sceneGraphDelta.new_graph.objects
    if (objects) {
      highlightRanges = getSourceRangesForObjectId(objects, hoveredId)
    }
  }

  context.kclManager.setHighlightRange(highlightRanges)

  return {
    hoveredId,
    constraintHoverPopups: event.data.constraintHoverPopups ?? [],
  }
}

export function clearHoveredCodeHighlight({ context }: SolveActionArgs) {
  context.kclManager.setHighlightRange([])
}

function getSourceRangesForObjectId(
  objects: ApiObject[],
  objectId: number
): SourceRange[] {
  const object = objects[objectId]
  if (object?.kind.type === 'Wall') {
    return uniqueSourceRanges([
      object.kind.source.solid.range,
      object.kind.source.sweep.range,
      object.kind.source.path?.range,
      object.kind.source.segment.range,
    ])
  }
  if (object?.kind.type === 'Cap') {
    return uniqueSourceRanges([
      object.kind.source.solid.range,
      object.kind.source.sweep.range,
    ])
  }

  if (object?.source.type === 'Simple') {
    return [object.source.range]
  }
  if (object?.source.type === 'BackTrace') {
    return object.source.ranges.map(([range]) => range)
  }
  return []
}

function uniqueSourceRanges(ranges: Array<SourceRange | undefined>) {
  return dedupeSourceRanges(
    ranges.filter((range): range is SourceRange => range !== undefined)
  )
}

function getObjectIdsForCodeSelectionRanges(
  objects: ApiObject[],
  codeSelectionRanges: SourceRange[]
): number[] {
  return objects
    .filter(isNonNullable)
    .filter(isSelectableFromCodeSelection)
    .filter((object) =>
      getSourceRangesForObjectId(objects, object.id).some((sourceRange) =>
        codeSelectionRanges.some((selectionRange) =>
          isOverlap(sourceRange, selectionRange)
        )
      )
    )
    .map((object) => object.id)
}

function isSelectableFromCodeSelection(object: ApiObject): boolean {
  if (isConstraint(object)) {
    return true
  }

  if (object.kind.type !== 'Segment') {
    return false
  }

  return !isPointSegment(object) || object.kind.segment.owner === null
}

function dedupeSourceRanges(sourceRanges: SourceRange[]): SourceRange[] {
  const seen = new Set<string>()
  return sourceRanges.filter((range) => {
    const key = range.join(':')
    if (seen.has(key)) {
      return false
    }
    seen.add(key)
    return true
  })
}

export function initializeInitialSceneGraph({
  context,
}: SolveActionArgs): Partial<SketchSolveContext> {
  if (context?.sketchExecOutcome?.sceneGraphDelta) {
    // Update the scene graph directly without sending an event
    // This is for initial setup, just rendering existing state
    const sceneGraphDelta = context.sketchExecOutcome.sceneGraphDelta
    updateSceneGraphFromDelta({
      sceneGraphDelta,
      context,
      selectedIds: context.selectedIds,
      duringAreaSelectIds: context.duringAreaSelectIds,
    })

    // Set sketchExecOutcome in context so drag callbacks can access it
    // Use current code from editorManager since editSketch doesn't return kclSource
    const kclSource: SourceDelta = {
      text: context.kclManager.code,
    }
    context.kclManager.syncSketchSolveOutcome(kclSource.text, sceneGraphDelta)

    return {
      sketchExecOutcome: {
        sourceDelta: kclSource,
        sceneGraphDelta,
      },
    }
  }
  return {}
}

export function refreshSketchSolveScale(context: SketchSolveContext): void {
  const sketchSolveGroup =
    context.sceneInfra.scene.getObjectByName(SKETCH_SOLVE_GROUP)
  if (
    !(sketchSolveGroup instanceof Group) ||
    !context.sketchExecOutcome?.sceneGraphDelta
  ) {
    return
  }

  const objects = context.sketchExecOutcome.sceneGraphDelta.new_graph.objects
  const hasSolveErrors =
    getSketchSolveBlockingIssues(context.sketchExecOutcome.sceneGraphDelta)
      .length > 0
  const currentSketchObjects = getCurrentSketchObjectsById(
    objects,
    context.sketchId
  )
  const scaleFactor = getSketchSolveScaleFactor(context)
  const hoveredSegmentIds = getHoveredSegmentIds(context.hoveredId, objects)
  const hoveredObjectId = isObjectSelectionId(context.hoveredId)
    ? context.hoveredId
    : null

  const allSelectedIds = Array.from(
    new Set([
      ...getObjectSelectionIds(context.selectedIds),
      ...context.duringAreaSelectIds,
    ])
  )
  const draftEntityIds = context.draftEntities?.segmentIds

  updateOriginSprite(
    sketchSolveGroup,
    scaleFactor,
    context.sceneInfra.theme,
    getOriginSpriteState(context)
  )

  currentSketchObjects.forEach((obj) => {
    if (!isPointSegment(obj)) {
      return
    }

    const group = sketchSolveGroup.getObjectByName(String(obj.id))
    if (!(group instanceof Group)) {
      return
    }

    const ctor = buildSegmentCtorFromObject(obj, objects)
    if (!ctor) {
      return
    }

    updateSegmentGroup({
      apiObject: obj,
      group,
      state: getSegmentRenderState(
        obj.id,
        context.selectedIds,
        context.duringAreaSelectIds,
        context.hoveredId,
        hoveredSegmentIds,
        draftEntityIds,
        objects
      ),
      scale: scaleFactor,
      theme: context.sceneInfra.theme,
      hasSolveErrors,
      objects,
    })
  })

  const constraintGroups = sketchSolveGroup.children.filter(
    (child) => child.userData.type === CONSTRAINT_TYPE && child instanceof Group
  )
  const constraintDisplayState = getInvisibleConstraintDisplayState(
    context,
    objects
  )
  constraintGroups.forEach((group) => {
    const objId = group.userData.object_id
    const obj = objects[objId]
    if (obj) {
      segmentUtilsMap.Constraint.update(
        group as Group,
        obj,
        objects,
        scaleFactor,
        context.sceneInfra,
        allSelectedIds,
        hoveredObjectId,
        constraintDisplayState
      )
    }
  })
}

function getInvisibleConstraintDisplayState(
  context: SketchSolveContext,
  objects: ApiObject[]
): InvisibleConstraintDisplayState {
  return {
    showNonVisualConstraints: context.showNonVisualConstraints,
    constraintHoverPopups: context.constraintHoverPopups,
    constraintsForSegment: createInvisibleConstraintLookup(objects),
  }
}

function getHoveredSegmentIds(
  hoveredId: SketchSolveSelectionId | null,
  objects: ApiObject[]
): number[] {
  const hoveredObject = isObjectSelectionId(hoveredId)
    ? objects[hoveredId]
    : null
  return isInvisibleConstraintObject(hoveredObject)
    ? findSegmentsForInvisibleConstraint(hoveredObject, objects)
    : []
}

function getSegmentRenderState(
  segmentId: number,
  selectedIds: Array<SketchSolveSelectionId>,
  duringAreaSelectIds: Array<number>,
  hoveredId: SketchSolveSelectionId | null,
  hoveredSegmentIds: Array<number>,
  draftEntityIds: Array<number> | undefined,
  objects: ApiObject[]
): SegmentRenderState {
  const hoveredObject = isObjectSelectionId(hoveredId)
    ? objects[hoveredId]
    : null
  const hoveredInvisibleConstraint = isInvisibleConstraintObject(hoveredObject)
    ? hoveredObject
    : null

  return {
    selected:
      selectedIds.includes(segmentId) ||
      duringAreaSelectIds.includes(segmentId),
    hovered: hoveredId === segmentId || hoveredSegmentIds.includes(segmentId),
    secondaryHovered: isInvisibleConstraintSegmentSecondaryHovered(
      segmentId,
      hoveredInvisibleConstraint
    ),
    hoverColor: getInvisibleConstraintSegmentHoverColor(
      segmentId,
      hoveredInvisibleConstraint
    ),
    draft: draftEntityIds?.includes(segmentId) ?? false,
    construction: isConstructionSegment(objects[segmentId]),
  }
}

function getOriginSpriteState(
  context: Pick<SketchSolveContext, 'hoveredId' | 'selectedIds'>
) {
  if (context.hoveredId === ORIGIN_TARGET) {
    return 'hovered' as const
  }
  if (context.selectedIds.includes(ORIGIN_TARGET)) {
    return 'selected' as const
  }
  return 'default' as const
}

function getSketchSolveScaleFactor(context: SketchSolveContext): number {
  return context.sceneInfra.getClientSceneScaleFactor(
    context.sceneEntitiesManager.sketchSolveGroup
  )
}

export function updateSketchOutcome({
  event,
  context,
}: SketchUpdate<'update sketch outcome'>) {
  if (!event.data.sourceDelta) {
    console.error(
      'updateSketchOutcome: ERROR - No sourceDelta provided',
      event.data
    )
    // eslint-disable-next-line suggest-no-throw/suggest-no-throw
    throw new Error('updateSketchOutcome: event.data must contain sourceDelta')
  }

  const sceneGraphDelta = event.data.sceneGraphDelta

  const sketchSolveDiagnostics = compilationIssuesToDiagnostics(
    getSketchSolveExecOutcomeIssues(sceneGraphDelta),
    event.data.sourceDelta.text
  )
  context.kclManager.setSketchSolveDiagnostics(sketchSolveDiagnostics)
  if (!event.data.suppressExecOutcomeIssues) {
    toastSketchSolveExecOutcomeErrors(
      sceneGraphDelta,
      'Sketch solver failed to find a solution'
    )
  }

  // If the incoming KCL differs from the current editor doc, apply the scene
  // immediately for responsiveness, but keep that scene-only dispatch out of
  // history. Checkpoint-backed undo is the only restore mechanism for
  // committed sketch edits.
  const additionalSpec = {
    sketchCheckpointId: event.data.checkpointId,
    effects: [
      updateSketchSceneGraphEffect.of({
        sceneGraphDelta,
        context,
        selectedIds: context.selectedIds,
        duringAreaSelectIds: context.duringAreaSelectIds,
      }),
    ],
  }

  const shouldUpdateEditor = event.data.updateEditor !== false
  // Disk/history writes are coupled to editor writes here. When an outcome is
  // derived from direct editor text, the file already follows the editor through
  // the normal CodeMirror listener, and this async outcome may be older than the
  // current document. Never let that snapshot become a second writer.
  const shouldWriteToDisk =
    shouldUpdateEditor && event.data.writeToDisk !== false
  const shouldAddToHistory =
    shouldUpdateEditor && (event.data.addToHistory ?? shouldWriteToDisk)
  const refreshLintDiagnostics = event.data.refreshLintDiagnostics !== false
  const isCheckpointOnlyCommit =
    shouldAddToHistory &&
    event.data.checkpointId != null &&
    context.kclManager.code === event.data.sourceDelta.text
  const shouldDispatchSceneImmediately =
    !shouldUpdateEditor ||
    context.kclManager.code !== event.data.sourceDelta.text ||
    isCheckpointOnlyCommit

  if (shouldDispatchSceneImmediately) {
    context.kclManager.dispatch({
      annotations: Transaction.addToHistory.of(false),
      effects: additionalSpec.effects,
    })
  }

  // Strip scene effects from the follow-up editor update when we already
  // dispatched them above. This avoids double-applying the same scene delta
  // and creating extra scene-only history entries.
  const editorAdditionalSpec = shouldDispatchSceneImmediately
    ? {
        ...additionalSpec,
        effects: [] as StateEffect<unknown>[],
      }
    : additionalSpec

  if (!shouldUpdateEditor) {
    /*
     * This is the direct CodeMirror edit path. The editor is already the source
     * of truth, and KclManager has already checked that this async execution is
     * still fresh before sending the event. Keep the derived scene/diagnostic
     * state in sync, but do not write source text back through CodeMirror or
     * disk. A source write here turns an old execution snapshot into an editor
     * command, which is the exact stale overwrite bug this path prevents.
     */
    context.kclManager.syncSketchSolveOutcome(
      event.data.sourceDelta.text,
      sceneGraphDelta,
      { refreshLintDiagnostics }
    )

    return {
      sketchExecOutcome: {
        sourceDelta: event.data.sourceDelta,
        sceneGraphDelta,
      },
    }
  }

  context.kclManager.updateCodeEditor(
    event.data.sourceDelta.text,
    {
      shouldExecute: false,
      shouldWriteToDisk,
      shouldAddToHistory,
    },
    editorAdditionalSpec
  )
  context.kclManager.syncSketchSolveOutcome(
    event.data.sourceDelta.text,
    sceneGraphDelta,
    { refreshLintDiagnostics }
  )

  return {
    sketchExecOutcome: {
      sourceDelta: event.data.sourceDelta,
      sceneGraphDelta,
    },
  }
}

export function setDraftEntities({
  context,
  event,
}: SketchUpdate<'set draft entities'>) {
  const { segmentIds, constraintIds } = event.data
  // The first snapped line owns both points. A chained draft owns only its line.
  const snappedLine =
    context.sketchSolveToolName === 'lineTool' &&
    segmentIds.length > 1 &&
    constraintIds.length > 0
  return {
    draftEntities: {
      segmentIds,
      constraintIds,
      lineCheckpointId: snappedLine
        ? context.kclManager.currentSketchCheckpointId
        : null,
    },
  }
}

export function clearDraftEntities(): Partial<SketchSolveContext> {
  return {
    draftEntities: undefined,
  }
}

/** Only the live interaction publishes the deletion. Exit consumes the source directly. */
export async function deleteDraftEntities({ context, self }: SolveActionArgs) {
  // Removing the draft alone leaves names generated on the snap target.
  const id = context.draftEntities?.lineCheckpointId
  const result =
    id != null &&
    id === context.kclManager.currentSketchCheckpointId &&
    context.kclManager.code === context.sketchExecOutcome?.sourceDelta.text
      ? await context.rustContext
          .restoreSketchCheckpoint(id)
          .catch(() => removeDraft(context))
      : await removeDraft(context)
  if (result)
    sendToActorIfActive(self, {
      type: 'update sketch outcome',
      data: {
        sourceDelta: result.kclSource,
        sceneGraphDelta: result.sceneGraphDelta,
        writeToDisk: false,
      },
    })
}

async function removeDraft(context: SketchSolveContext) {
  if (!context.draftEntities) return null
  const { segmentIds, constraintIds } = context.draftEntities
  try {
    return await context.rustContext.deleteObjects(
      SKETCH_FILE_VERSION,
      context.sketchId,
      constraintIds,
      segmentIds,
      jsAppSettings(context.rustContext.settingsActor)
    )
  } catch (error) {
    toastSketchSolveError(error)
    return null
  }
}

export function isSketchBlockSelected(
  selectionRanges: Selections,
  artifactGraph: ArtifactGraph
): boolean {
  const first = selectionRanges.graphSelections[0]
  if (!first) return false
  const resolved = resolveToCodeRef(first, artifactGraph)
  // Selections can retain artifact objects from the previous execution. Resolve
  // their current identity before following relationships in the live graph.
  const artifact = resolved?.artifact && artifactGraph.get(resolved.artifact.id)
  if (
    artifact &&
    (artifact.type === 'segment' || artifact.type === 'solid2d') &&
    !artifactGraph.has(artifact.pathId)
  )
    return false
  const sketchBlock = getSketchBlockForArtifact(artifact, artifactGraph)
  return (
    sketchBlock?.type === 'sketchBlock' &&
    !sketchBlock.visualEditingDisabled &&
    typeof sketchBlock.sketchId === 'number'
  )
}

export async function tearDownSketchSolve(context: SketchSolveContext) {
  await context.rustContext.exitSketch(SKETCH_FILE_VERSION, context.sketchId)
  return removeDraft(context)
}
