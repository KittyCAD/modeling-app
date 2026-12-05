import type { Configuration } from '@rust/kcl-lib/bindings/Configuration'
import type {
  Number as ApiNumber,
  ApiObject,
  ApiPoint2d,
  ConstraintLabelPositionEdit,
  ExistingSegmentCtor,
  SceneGraphDelta,
  SegmentCtor,
  SegmentDragAnchor,
  SourceDelta,
} from '@rust/kcl-lib/bindings/FrontendApi'
import type { UnitLength } from '@rust/kcl-lib/bindings/ModelingCmd'
import type {
  OnMoveCallbackArgs,
  SceneInfra,
} from '@src/clientSideScene/sceneInfra'
import type { GridSnapOptions } from '@src/clientSideScene/gridUtils'
import { SKETCH_SOLVE_GROUP } from '@src/clientSideScene/sceneUtils'
import type { Coords2d } from '@src/lang/util'
import { type NumericSuffix, baseUnitToNumericSuffix } from '@src/lang/wasm'
import { SKETCH_FILE_VERSION } from '@src/lib/constants'
import { applyVectorToPoint2D } from '@src/lib/kclHelpers'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import type { DeepPartial } from '@src/lib/types'
import { isArray, roundOff } from '@src/lib/utils'
import { distance2d, polar2d } from '@src/lib/utils2d'
import { calculateArcRenderInput } from '@src/machines/sketchSolve/constraints/AngleConstraintBuilder'
import { getArcLabelOffset } from '@src/machines/sketchSolve/constraints/ArcDimensionLine'
import { isConstraintHoverPopup } from '@src/machines/sketchSolve/constraints/InvisibleConstraintSpriteBuilder'
import {
  type AngleConstraint,
  type DiameterConstraint,
  type DistanceConstraint,
  type RadiusConstraint,
  axisConstraintIncludesOrigin,
  getAxisConstraintPointIds,
  getCoincidentCluster,
  isAngleConstraint,
  isArcLikeSegment,
  isConstraint,
  isControlPointSplineSegment,
  isDiameterConstraint,
  isDistanceConstraint,
  isLineSegment,
  isOwnedLineSegment,
  isPointSegment,
  isRadiusConstraint,
  pointToCoords2d,
} from '@src/machines/sketchSolve/constraints/constraintUtils'
import {
  type ConstraintHoverPopup,
  findInvisibleConstraintsForSegment,
  isConstrainingSegment,
  isInvisibleConstraintObject,
} from '@src/machines/sketchSolve/constraints/invisibleConstraintSpriteUtils'
import {
  findClosestApiObjects,
  getClosestConstraintLabelHitDistance,
  getSketchHoverDistance,
} from '@src/machines/sketchSolve/interaction/interactionHelpers'
import { getCurrentSketchObjectsById } from '@src/machines/sketchSolve/sceneGraphUtils'
import {
  getSketchSolveBlockingIssues,
  toastSketchSolveError,
} from '@src/machines/sketchSolve/sketchSolveErrors'
import {
  ORIGIN_TARGET,
  type SelectionCoordinates,
  type SketchSolveSelectionId,
  type SolveActionArgs,
  buildSegmentCtorFromObject,
  getObjectSelectionIds,
  isObjectSelectionId,
} from '@src/machines/sketchSolve/sketchSolveImpl'
import {
  type SnappingCandidate,
  GRID_TARGET,
  allowSnapping,
  getCoincidentSegmentsForSnapTarget,
  getConstraintsForSnapTarget,
  getObjectIdForSnapTarget,
  getSnappingCandidates,
} from '@src/machines/sketchSolve/snapping'
import { updateSnappingPreviewSprite } from '@src/machines/sketchSolve/snappingPreviewSprite'
import { getGridSnapOptionsFromModelingSettings } from '@src/machines/sketchSolve/tools/toolSnappingUtils'
import {
  type SelectionBoxVisualState,
  findContainedSegments,
  findIntersectingSegments,
  isIntersectionSelectionMode,
  project3DToScreen,
  removeSelectionBox,
  updateSelectionBox,
} from '@src/machines/sketchSolve/tools/moveTool/areaSelectUtils'
import type { ConstraintSegment } from '@src/machines/sketchSolve/types'
import { Group, type Object3D, Vector2, Vector3 } from 'three'
import type { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer'

type DragSketchOutcome = {
  kclSource: SourceDelta
  sceneGraphDelta: SceneGraphDelta
}

type DragCommitCandidate = DragSketchOutcome & {
  segmentsToEdit: ExistingSegmentCtor[]
  constraintLabelEdits: ConstraintLabelPositionEdit[]
  dragAnchorSegmentIds: number[]
  dragAnchors: SegmentDragAnchor[]
}

type ClosestSelectionTarget = {
  distance: number
  selectionId: SketchSolveSelectionId
  apiObject: ApiObject | null
}

// This is only a settlement latch for "there is a preview solve in flight".
// It is not used to carry a value or an error, so a reject path would not add
// useful semantics here. `onDragEnd` only needs to wait until the preview solve
// has finished its `finally` cleanup before finalizing the drag.
type DeferredVoid = {
  promise: Promise<void>
  resolve: () => void
}

function createDeferredVoid(): DeferredVoid {
  let resolve!: () => void
  const promise = new Promise<void>((res) => {
    resolve = res
  })

  return { promise, resolve }
}

export function getClosestSelectionTarget(
  mousePosition: Coords2d,
  objects: ApiObject[],
  sceneInfra: SceneInfra
): ClosestSelectionTarget | null {
  const closestObject = findClosestApiObjects(
    mousePosition,
    objects,
    sceneInfra
  )[0]

  const selectionCandidates: ClosestSelectionTarget[] = []
  if (closestObject) {
    selectionCandidates.push({
      distance: closestObject.distance,
      selectionId: closestObject.apiObject.id,
      apiObject: closestObject.apiObject,
    })
  }

  const sketchSolveGroupObject =
    sceneInfra.scene.getObjectByName(SKETCH_SOLVE_GROUP)
  const sketchSolveGroup =
    sketchSolveGroupObject instanceof Group ? sketchSolveGroupObject : null
  const hoverDistance = getSketchHoverDistance(
    sceneInfra.getClientSceneScaleFactor(sketchSolveGroup)
  )
  const originDistance = distance2d(mousePosition, [0, 0])

  if (originDistance < hoverDistance) {
    selectionCandidates.push({
      distance: originDistance,
      selectionId: ORIGIN_TARGET,
      apiObject: null,
    })
  }

  selectionCandidates.sort((a, b) => {
    const priorityDelta = getSelectionPriority(a) - getSelectionPriority(b)
    if (priorityDelta !== 0) {
      return priorityDelta
    }
    return a.distance - b.distance
  })
  return selectionCandidates[0] ?? null
}

// Priorities are similar to snapping/getSnappingCandidates:
// - point like objects (point segment, origin) should take precedence
// However:
// - axes cannot be selected, but they can be snapped to
// - only points can be snapped to, other segment types cannot (for now)
function getSelectionPriority(selectionTarget: ClosestSelectionTarget) {
  if (isInvisibleConstraintObject(selectionTarget.apiObject)) {
    return 0
  }
  if (isPointSegment(selectionTarget.apiObject)) {
    return 1
  }
  if (selectionTarget.selectionId === 'origin') {
    return 2
  }

  return 3
}

/**
 * Helper function to build a segment ctor with drag applied.
 * For the entity under cursor, uses twoD directly.
 * For other entities, applies twoDVec to their current positions.
 */
function buildSegmentCtorWithDrag({
  objUnderCursor: obj,
  selectedObjects: objects,
  isEntityUnderCursor,
  currentCursorPosition,
  dragVec,
  units,
}: {
  objUnderCursor: ApiObject
  selectedObjects: Array<ApiObject>
  isEntityUnderCursor: boolean
  currentCursorPosition: Vector2
  dragVec: Vector2
  units: NumericSuffix
}): SegmentCtor | null {
  const baseCtor = buildSegmentCtorFromObject(obj, objects)
  if (!baseCtor) {
    return null
  }

  if (isOwnedLineSegment(obj)) {
    return null
  }

  if (baseCtor.type === 'Point') {
    if (isEntityUnderCursor) {
      // Use twoD directly for entity under cursor
      // Note: currentCursorPosition comes from intersectionPoint.twoD which is in world coordinates and scaled to match current units
      return {
        type: 'Point',
        position: {
          x: {
            type: 'Var',
            value: roundOff(currentCursorPosition.x),
            units,
          },
          y: {
            type: 'Var',
            value: roundOff(currentCursorPosition.y),
            units,
          },
        },
      }
    } else {
      // Apply drag vector to current position
      const currentPos = {
        x: baseCtor.position.x,
        y: baseCtor.position.y,
      }
      const newPos = applyVectorToPoint2D(currentPos, dragVec)
      return {
        type: 'Point',
        position: newPos,
      }
    }
  } else if (baseCtor.type === 'Line') {
    // For lines, always apply the drag vector to both endpoints (translate the line)
    // This applies whether it's the entity under cursor or another selected entity
    const newStart = applyVectorToPoint2D(baseCtor.start, dragVec)
    const newEnd = applyVectorToPoint2D(baseCtor.end, dragVec)
    return {
      type: 'Line',
      start: newStart,
      end: newEnd,
    }
  } else if (baseCtor.type === 'Arc') {
    // For arcs, always apply the drag vector to center, start, and end points (translate the arc)
    // This applies whether it's the entity under cursor or another selected entity
    const newCenter = applyVectorToPoint2D(baseCtor.center, dragVec)
    const newStart = applyVectorToPoint2D(baseCtor.start, dragVec)
    const newEnd = applyVectorToPoint2D(baseCtor.end, dragVec)

    // When dragging the arc body (all points translate), we don't need to swap start/end
    // All points move together, so the relative positions stay the same

    return {
      type: 'Arc',
      center: newCenter,
      start: newStart,
      end: newEnd,
      direction: baseCtor.direction,
    }
  } else if (baseCtor.type === 'Circle') {
    const newCenter = applyVectorToPoint2D(baseCtor.center, dragVec)
    const newStart = applyVectorToPoint2D(baseCtor.start, dragVec)

    return {
      type: 'Circle',
      center: newCenter,
      start: newStart,
    }
  } else if (baseCtor.type === 'ControlPointSpline') {
    return {
      type: 'ControlPointSpline',
      points: baseCtor.points.map((point) =>
        applyVectorToPoint2D(point, dragVec)
      ),
      construction: baseCtor.construction,
    }
  }

  return baseCtor
}

function buildApiPoint2d(
  position: Vector2,
  units: NumericSuffix
): ApiPoint2d<ApiNumber> {
  return {
    x: {
      value: roundOff(position.x),
      units,
    },
    y: {
      value: roundOff(position.y),
      units,
    },
  }
}

function buildConstraintLabelPosition(
  position: Vector2,
  units: NumericSuffix
): ApiPoint2d<ApiNumber> {
  return buildApiPoint2d(position, units)
}

function buildSegmentDragAnchors({
  draggedEntityId,
  objects,
  target,
  units,
}: {
  draggedEntityId: number | null
  objects: Array<ApiObject>
  target: Vector2
  units: NumericSuffix
}): SegmentDragAnchor[] {
  if (draggedEntityId === null) {
    return []
  }

  const obj = objects[draggedEntityId]
  if (obj?.kind.type !== 'Segment') {
    return []
  }

  if (
    obj.kind.segment.type !== 'Line' &&
    obj.kind.segment.type !== 'Arc' &&
    obj.kind.segment.type !== 'Circle'
  ) {
    return []
  }

  return [
    {
      segmentId: draggedEntityId,
      target: buildApiPoint2d(target, units),
    },
  ]
}

function isConstraintWithDraggableLabel(
  obj: ApiObject | undefined
): obj is
  | DistanceConstraint
  | RadiusConstraint
  | DiameterConstraint
  | AngleConstraint {
  return (
    obj !== undefined &&
    (isDistanceConstraint(obj) ||
      isRadiusConstraint(obj) ||
      isDiameterConstraint(obj) ||
      isAngleConstraint(obj))
  )
}

function getConstraintLabelId(
  draggedEntityId: number | null,
  sceneGraphDelta?: SceneGraphDelta
): number | null {
  if (draggedEntityId === null || !sceneGraphDelta) {
    return null
  }

  const draggedObject = sceneGraphDelta.new_graph.objects[draggedEntityId]
  return isConstraintWithDraggableLabel(draggedObject) ? draggedEntityId : null
}

function buildConstraintLabelEditsForMovedSegments({
  objectsBeforeDrag,
  objectsAfterDrag,
  units,
}: {
  objectsBeforeDrag: ApiObject[]
  objectsAfterDrag: ApiObject[]
  units: NumericSuffix
}): ConstraintLabelPositionEdit[] {
  return objectsBeforeDrag.flatMap((obj) => {
    if (isDistanceConstraint(obj)) {
      return buildDistanceLabelEditsForMovedSegments({
        obj,
        objectsBeforeDrag,
        objectsAfterDrag,
        units,
      })
    }

    if (isRadiusConstraint(obj) || isDiameterConstraint(obj)) {
      return buildCircularLabelEditsForMovedSegments({
        obj,
        objectsBeforeDrag,
        objectsAfterDrag,
        units,
      })
    }

    if (isAngleConstraint(obj)) {
      return buildAngleLabelEditsForMovedSegments({
        obj,
        objectsBeforeDrag,
        objectsAfterDrag,
        units,
      })
    }

    return []
  })
}

function buildConstraintLabelEditsForSnappedPoint({
  objectsBeforeSnap,
  pointId,
  position,
  units,
}: {
  objectsBeforeSnap: ApiObject[]
  pointId: number
  position: Coords2d
  units: NumericSuffix
}): ConstraintLabelPositionEdit[] {
  const point = objectsBeforeSnap[pointId]
  if (!isPointSegment(point)) {
    return []
  }

  const objectsAtSnapPosition = [...objectsBeforeSnap]
  objectsAtSnapPosition[pointId] = {
    ...point,
    kind: {
      ...point.kind,
      segment: {
        ...point.kind.segment,
        position: buildConstraintLabelPosition(
          new Vector2(position[0], position[1]),
          units
        ),
      },
    },
  }

  return buildConstraintLabelEditsForMovedSegments({
    objectsBeforeDrag: objectsBeforeSnap,
    objectsAfterDrag: objectsAtSnapPosition,
    units,
  })
}

function buildDistanceLabelEditsForMovedSegments({
  obj,
  objectsBeforeDrag,
  objectsAfterDrag,
  units,
}: {
  obj: DistanceConstraint
  objectsBeforeDrag: ApiObject[]
  objectsAfterDrag: ApiObject[]
  units: NumericSuffix
}): ConstraintLabelPositionEdit[] {
  const { segments, labelPosition } = obj.kind.constraint
  if (!labelPosition) {
    return []
  }

  const pointPairs: Array<{ before: Vector2; after: Vector2 }> = []
  for (const segment of segments) {
    const before = getDistanceConstraintPointPosition(
      segment,
      objectsBeforeDrag
    )
    const after = getDistanceConstraintPointPosition(segment, objectsAfterDrag)
    if (!before || !after) {
      return []
    }
    pointPairs.push({ before, after })
  }

  if (
    !pointPairs.some(({ before, after }) => before.distanceTo(after) > 1e-4)
  ) {
    // The points in the distance constraint didn't change -> no need to update label
    return []
  }

  const transformedLabel = transformDistanceLabelFromPointPairs(
    obj.kind.constraint.type,
    new Vector2(labelPosition.x.value, labelPosition.y.value),
    pointPairs
  )

  if (!transformedLabel) {
    return []
  }

  return [
    {
      constraintId: obj.id,
      labelPosition: buildConstraintLabelPosition(transformedLabel, units),
    },
  ]
}

function buildCircularLabelEditsForMovedSegments({
  obj,
  objectsBeforeDrag,
  objectsAfterDrag,
  units,
}: {
  obj: RadiusConstraint | DiameterConstraint
  objectsBeforeDrag: ApiObject[]
  objectsAfterDrag: ApiObject[]
  units: NumericSuffix
}): ConstraintLabelPositionEdit[] {
  const { arc, labelPosition } = obj.kind.constraint
  if (!labelPosition) {
    return []
  }

  const beforeArc = objectsBeforeDrag[arc]
  const afterArc = objectsAfterDrag[arc]
  if (!isArcLikeSegment(beforeArc) || !isArcLikeSegment(afterArc)) {
    return []
  }

  const beforeCenter = getPointSegmentPosition(
    beforeArc.kind.segment.center,
    objectsBeforeDrag
  )
  const afterCenter = getPointSegmentPosition(
    afterArc.kind.segment.center,
    objectsAfterDrag
  )
  if (!beforeCenter || !afterCenter) {
    return []
  }

  if (beforeCenter.distanceTo(afterCenter) <= 1e-4) {
    return []
  }

  const transformedLabel = new Vector2(
    labelPosition.x.value,
    labelPosition.y.value
  ).add(afterCenter.clone().sub(beforeCenter))

  return [
    {
      constraintId: obj.id,
      labelPosition: buildConstraintLabelPosition(transformedLabel, units),
    },
  ]
}

function buildAngleLabelEditsForMovedSegments({
  obj,
  objectsBeforeDrag,
  objectsAfterDrag,
  units,
}: {
  obj: ApiObject
  objectsBeforeDrag: ApiObject[]
  objectsAfterDrag: ApiObject[]
  units: NumericSuffix
}): ConstraintLabelPositionEdit[] {
  if (!isAngleConstraint(obj)) {
    return []
  }

  const { labelPosition } = obj.kind.constraint
  if (!labelPosition) {
    return []
  }

  const afterObj = objectsAfterDrag[obj.id]
  if (!isAngleConstraint(afterObj)) {
    return []
  }

  const beforeArc = calculateArcRenderInput(obj, objectsBeforeDrag, 1)
  const afterArc = calculateArcRenderInput(afterObj, objectsAfterDrag, 1)
  if (!beforeArc || !afterArc || beforeArc.labelAngle === undefined) {
    return []
  }

  if (
    !lineSegmentMoved(beforeArc.line1, afterArc.line1) &&
    !lineSegmentMoved(beforeArc.line2, afterArc.line2)
  ) {
    return []
  }

  const labelRadius = new Vector2(
    labelPosition.x.value,
    labelPosition.y.value
  ).distanceTo(new Vector2(beforeArc.center[0], beforeArc.center[1]))
  const labelOffset = getArcLabelOffset(
    beforeArc.startAngle,
    beforeArc.sweepAngle,
    beforeArc.labelAngle
  )
  const labelAngle = afterArc.startAngle + labelOffset
  const transformedLabel = new Vector2(
    ...polar2d(afterArc.center, labelRadius, labelAngle)
  )

  return [
    {
      constraintId: obj.id,
      labelPosition: buildConstraintLabelPosition(transformedLabel, units),
    },
  ]
}

function lineSegmentMoved(
  before: readonly [Coords2d, Coords2d],
  after: readonly [Coords2d, Coords2d]
) {
  return (
    distance2d(before[0], after[0]) > 1e-4 ||
    distance2d(before[1], after[1]) > 1e-4
  )
}

function getDistanceConstraintPointPosition(
  point: number | 'ORIGIN',
  objects: ApiObject[]
): Vector2 | null {
  if (point === 'ORIGIN') {
    return new Vector2(0, 0)
  }

  return getPointSegmentPosition(point, objects)
}

function getPointSegmentPosition(pointId: number, objects: ApiObject[]) {
  const obj = objects[pointId]
  if (!isPointSegment(obj)) {
    return null
  }

  return new Vector2(
    obj.kind.segment.position.x.value,
    obj.kind.segment.position.y.value
  )
}

// Preserve the label's local position relative to the given points across the drag.
function transformDistanceLabelFromPointPairs(
  constraintType: 'Distance' | 'HorizontalDistance' | 'VerticalDistance',
  labelPosition: Vector2,
  pointPairs: Array<{ before: Vector2; after: Vector2 }>
): Vector2 | null {
  if (pointPairs.length !== 2) {
    return null
  }

  const beforeStart = pointPairs[0].before
  const beforeEnd = pointPairs[1].before
  const afterStart = pointPairs[0].after
  const afterEnd = pointPairs[1].after
  const beforeDir = beforeEnd.clone().sub(beforeStart)
  const afterDir = afterEnd.clone().sub(afterStart)
  const beforeLength = beforeDir.length()
  const afterLength = afterDir.length()

  if (constraintType === 'HorizontalDistance') {
    const beforeCenter = beforeStart.clone().lerp(beforeEnd, 0.5)
    const afterCenter = afterStart.clone().lerp(afterEnd, 0.5)
    return transformDistanceLabelWithAxes(
      labelPosition,
      beforeCenter,
      afterCenter,
      new Vector2(1, 0),
      new Vector2(1, 0)
    )
  }

  if (constraintType === 'VerticalDistance') {
    const beforeCenter = beforeStart.clone().lerp(beforeEnd, 0.5)
    const afterCenter = afterStart.clone().lerp(afterEnd, 0.5)
    return transformDistanceLabelWithAxes(
      labelPosition,
      beforeCenter,
      afterCenter,
      new Vector2(0, 1),
      new Vector2(0, 1)
    )
  }

  if (beforeLength === 0 || afterLength === 0) {
    return labelPosition.clone().add(afterStart.clone().sub(beforeStart))
  }

  const beforeAxis = beforeDir.clone().normalize()
  const afterAxis = afterDir.clone().normalize()

  return transformDistanceLabelWithAxes(
    labelPosition,
    beforeStart,
    afterStart,
    beforeAxis,
    afterAxis
  )
}

function transformDistanceLabelWithAxes(
  labelPosition: Vector2,
  beforePivot: Vector2,
  afterPivot: Vector2,
  beforeAxis: Vector2,
  afterAxis: Vector2
): Vector2 {
  const beforePerp = new Vector2(-beforeAxis.y, beforeAxis.x)
  const afterPerp = new Vector2(-afterAxis.y, afterAxis.x)
  const labelDelta = labelPosition.clone().sub(beforePivot)
  const offset = labelDelta.dot(beforeAxis)
  const perpOffset = labelDelta.dot(beforePerp)

  return afterPivot
    .clone()
    .add(afterAxis.multiplyScalar(offset))
    .add(afterPerp.multiplyScalar(perpOffset))
}

function mergeConstraintLabelPreviewEdits({
  pendingLabelEdits,
  movedLabelEdits,
}: {
  pendingLabelEdits: ConstraintLabelPositionEdit[]
  movedLabelEdits: ConstraintLabelPositionEdit[]
}): ConstraintLabelPositionEdit[] {
  const mergedEdits = new Map(
    pendingLabelEdits.map((edit) => [edit.constraintId, edit])
  )

  for (const edit of movedLabelEdits) {
    mergedEdits.set(edit.constraintId, edit)
  }

  return Array.from(mergedEdits.values())
}

function applyConstraintLabelPreviewEdits({
  result,
  labelEdits,
}: {
  result: DragSketchOutcome
  labelEdits: ConstraintLabelPositionEdit[]
}): DragSketchOutcome {
  // labelPosition is solver-neutral. Keep it as a UI-only override during the
  // drag, then commit it with the final segment edit in one AST execution.
  const labelPositions = new Map(
    labelEdits.map(({ constraintId, labelPosition }) => [
      constraintId,
      labelPosition,
    ])
  )
  const sceneGraph = result.sceneGraphDelta.new_graph
  const objects = sceneGraph.objects.map((obj) => {
    const labelPosition = labelPositions.get(obj.id)
    if (!labelPosition || !isConstraintWithDraggableLabel(obj)) {
      return obj
    }

    return {
      ...obj,
      kind: {
        ...obj.kind,
        constraint: {
          ...obj.kind.constraint,
          labelPosition,
        },
      },
    }
  })

  return {
    ...result,
    sceneGraphDelta: {
      ...result.sceneGraphDelta,
      new_graph: {
        ...sceneGraph,
        objects,
      },
    },
  }
}

function getDragPointSnappingCandidate({
  draggedEntityId,
  selectedIds,
  sceneGraphDelta,
  sketchId,
  mousePosition,
  sceneInfra,
  gridSnapOptions,
}: {
  draggedEntityId: number | null
  selectedIds: number[]
  sceneGraphDelta: SceneGraphDelta
  sketchId: number
  mousePosition: Coords2d
  sceneInfra: SceneInfra
  gridSnapOptions?: GridSnapOptions
}): SnappingCandidate | null {
  if (draggedEntityId === null) {
    return null
  }
  const draggedObject = sceneGraphDelta.new_graph.objects[draggedEntityId]
  if (!isPointSegment(draggedObject)) {
    // snapping only works with points for now
    return null
  }

  const selectedIdsWithoutOwner = selectedIds.filter(
    (selectedId) => selectedId !== draggedObject.kind.segment.owner
  )
  if (
    selectedIdsWithoutOwner.length >= 2 ||
    (selectedIdsWithoutOwner.length === 1 &&
      selectedIdsWithoutOwner[0] !== draggedEntityId)
  ) {
    // Drag snapping only supports a single dragged point, but allow the point's
    // owner segment to remain selected because arc/circle point drags often keep
    // the parent segment selected in the move tool.
    return null
  }

  const coincidentPointIds = getCoincidentCluster(
    draggedEntityId,
    sceneGraphDelta.new_graph.objects
  )
  const excludedPointIds = new Set<number>(coincidentPointIds)
  const allowedPointIds = new Set<number>()
  const excludedSegmentIds = new Set<number>()
  for (const pointId of coincidentPointIds) {
    const point = sceneGraphDelta.new_graph.objects[pointId]
    if (isPointSegment(point) && point.kind.segment.owner !== null) {
      excludedSegmentIds.add(point.kind.segment.owner)
    }
  }

  const ownerId = draggedObject.kind.segment.owner
  if (ownerId !== null) {
    const ownerObject = sceneGraphDelta.new_graph.objects[ownerId]
    if (isControlPointSplineSegment(ownerObject)) {
      const controls = ownerObject.kind.segment.controls
      const firstControlId = controls[0]
      const lastControlId = controls[controls.length - 1]
      if (draggedEntityId === firstControlId && lastControlId !== undefined) {
        allowedPointIds.add(lastControlId)
      } else if (
        draggedEntityId === lastControlId &&
        firstControlId !== undefined
      ) {
        allowedPointIds.add(firstControlId)
      }

      ownerObject.kind.segment.controls.forEach((controlId) => {
        if (!allowedPointIds.has(controlId)) {
          excludedPointIds.add(controlId)
        }
      })
      excludedSegmentIds.add(ownerObject.id)
    }
  }

  const currentSketchObjects = getCurrentSketchObjectsById(
    sceneGraphDelta.new_graph.objects,
    sketchId
  )
  // Find the closest point to snap to which is not already in the same
  // coincident point cluster as the dragged point.
  const candidate =
    getSnappingCandidates(
      mousePosition,
      currentSketchObjects,
      sceneInfra,
      gridSnapOptions
    ).find((candidate) => {
      if (candidate.target.type === 'point') {
        return (
          allowedPointIds.has(candidate.target.id) ||
          !excludedPointIds.has(candidate.target.id)
        )
      }

      const snapTargetSegmentId = getObjectIdForSnapTarget(candidate.target)
      if (snapTargetSegmentId === null) {
        return true
      }

      const snapTargetSegment = currentSketchObjects[snapTargetSegmentId]
      const snapTargetOwnerId =
        (isPointSegment(snapTargetSegment) ||
          isOwnedLineSegment(snapTargetSegment)) &&
        snapTargetSegment.kind.segment.owner != null
          ? snapTargetSegment.kind.segment.owner
          : null

      return (
        !excludedSegmentIds.has(snapTargetSegmentId) &&
        (snapTargetOwnerId == null ||
          !excludedSegmentIds.has(snapTargetOwnerId))
      )
    }) ?? null

  return candidate
}

function hasCoincidentConstraintWithOrigin(
  pointId: number,
  objects: ApiObject[]
) {
  return objects.some(
    (obj) =>
      isConstraint(obj, 'Coincident') &&
      obj.kind.constraint.segments.includes(pointId) &&
      obj.kind.constraint.segments.includes('ORIGIN')
  )
}

function hasCoincidentConstraintForSnapTarget(
  pointId: number,
  target: SnappingCandidate['target'],
  objects: ApiObject[]
) {
  const coincidentSegments = getCoincidentSegmentsForSnapTarget(pointId, target)
  if (coincidentSegments === null) {
    return false
  }

  return objects.some(
    (obj) =>
      isConstraint(obj, 'Coincident') &&
      coincidentSegments.every((segment) =>
        (obj.kind.constraint.segments as ConstraintSegment[]).includes(segment)
      )
  )
}

function hasMidpointConstraintForSnapTarget(
  pointId: number,
  target: SnappingCandidate['target'],
  objects: ApiObject[]
) {
  if (target.type !== 'midpoint') {
    return false
  }

  return objects.some(
    (obj) =>
      isConstraint(obj, 'Midpoint') &&
      obj.kind.constraint.point === pointId &&
      obj.kind.constraint.segment === target.id
  )
}

function getAxisConstraintWithOrigin(
  pointId: number,
  constraintType: 'Horizontal' | 'Vertical',
  objects: ApiObject[]
) {
  return (
    objects.find(
      (obj) =>
        isConstraint(obj, constraintType) &&
        getAxisConstraintPointIds(obj.kind.constraint).includes(pointId) &&
        axisConstraintIncludesOrigin(obj.kind.constraint)
    ) ?? null
  )
}

function hasSketchSolveIssues(sceneGraphDelta?: SceneGraphDelta): boolean {
  return getSketchSolveBlockingIssues(sceneGraphDelta).length > 0
}

function buildPreviewOutcomeWithPreservedGeometry({
  baseOutcome,
  previewResult,
}: {
  baseOutcome: DragSketchOutcome
  previewResult: DragSketchOutcome
}): DragSketchOutcome {
  return {
    kclSource: baseOutcome.kclSource,
    sceneGraphDelta: {
      ...baseOutcome.sceneGraphDelta,
      exec_outcome: previewResult.sceneGraphDelta.exec_outcome,
    },
  }
}

type CreateOnDragStartCallbackArgs = {
  // Seeds the drag anchor used to compute relative drag vectors.
  setLastSuccessfulDragFromPoint: (point: Vector2) => void
  // Clears any previously cached valid preview from an earlier drag session.
  setLastGoodPreview: (preview: DragCommitCandidate | null) => void
  // Stores the frontend sketch outcome at drag start for preview fallback.
  setDragStartOutcome: (outcome: DragSketchOutcome | null) => void
  // Stores the committed Rust checkpoint so invalid releases can restore to it.
  setPreDragCheckpointId: (checkpointId: number | null) => void
  // Starts a fresh drag session so stale preview responses can be ignored.
  beginDragSession: () => void
  // Reads the current frontend sketch outcome at the moment drag begins.
  getCurrentSketchOutcome: () => DragSketchOutcome | null
  // Reads the currently committed checkpoint backing undo/redo.
  getCurrentCommittedCheckpointId: () => number | null
  // Clears transient hover UI that should not remain visible during drag.
  dismissConstraintHoverPopup: () => void
  getDraggedEntityId: () => number | null
  onUpdateHoveredId: (hoveredId: number | null) => void
}

/**
 * Creates the onDragStart callback for sketch solve drag operations.
 * Captures the drag baseline used by preview and recovery logic:
 * - the current frontend sketch outcome
 * - the current committed Rust checkpoint
 * - the drag anchor point
 */
export function createOnDragStartCallback({
  setLastSuccessfulDragFromPoint,
  setLastGoodPreview,
  setDragStartOutcome,
  setPreDragCheckpointId,
  beginDragSession,
  getCurrentSketchOutcome,
  getCurrentCommittedCheckpointId,
  dismissConstraintHoverPopup,
  getDraggedEntityId,
  onUpdateHoveredId,
}: CreateOnDragStartCallbackArgs): (arg: {
  intersectionPoint: { twoD: Vector2; threeD: Vector3 }
  selected?: Object3D
  mouseEvent: MouseEvent
  intersects: Array<any>
}) => void | Promise<void> {
  return ({ intersectionPoint }) => {
    dismissConstraintHoverPopup()
    beginDragSession()
    const currentSketchOutcome = getCurrentSketchOutcome()
    const draggedConstraintLabelId = getConstraintLabelId(
      getDraggedEntityId(),
      currentSketchOutcome?.sceneGraphDelta
    )
    if (draggedConstraintLabelId !== null) {
      onUpdateHoveredId(draggedConstraintLabelId)
    }
    setLastSuccessfulDragFromPoint(intersectionPoint.twoD.clone())
    setLastGoodPreview(null)
    setDragStartOutcome(currentSketchOutcome)
    setPreDragCheckpointId(getCurrentCommittedCheckpointId())
  }
}

/**
 * Creates the onDragEnd callback for sketch solve drag operations.
 * Syncs all necessary state between the frontend and the solver.
 *
 * @param sketchExecuteMock - Function to send updated state to Rust side
 */
export function createOnDragEndCallback({
  getDraggedEntityId,
  setDraggedEntityId,
  invalidateDragSession,
  onComplete,
}: {
  getDraggedEntityId: () => number | null
  setDraggedEntityId: (entityId: number | null) => void
  invalidateDragSession: () => void
  onComplete: (data: {
    draggedEntityId: number | null
    intersectionPoint?: Partial<{ twoD: Vector2; threeD: Vector3 }>
    mouseEvent: MouseEvent
  }) => Promise<unknown>
}): (arg: {
  intersectionPoint?: Partial<{ twoD: Vector2; threeD: Vector3 }>
  selected?: Object3D
  mouseEvent: MouseEvent
  intersects: Array<any>
}) => void | Promise<void> {
  return async ({ intersectionPoint, mouseEvent }) => {
    const draggedEntityId = getDraggedEntityId()
    invalidateDragSession()
    setDraggedEntityId(null)
    try {
      await onComplete({
        draggedEntityId,
        intersectionPoint,
        mouseEvent,
      })
    } finally {
      setDraggedEntityId(null)
    }
  }
}

/**
 * Creates the onClick callback for sketch solve click operations.
 * Handles selecting segments when clicked and clearing selection when clicking on empty space.
 *
 * @param onUpdateSelectedIds - Function to update the selected IDs in the state machine
 * @returns The onClick callback function
 */
export function createOnClickCallback({
  getApiObjects,
  sceneInfra,
  onUpdateSelectedIds,
  onEditConstraint,
}: {
  getApiObjects: () => ApiObject[]
  sceneInfra: SceneInfra
  onUpdateSelectedIds: (data: {
    selectedIds: Array<SketchSolveSelectionId>
    duringAreaSelectIds: Array<number>
    replaceExistingSelection?: boolean
    selectionCoordinates?: SelectionCoordinates
  }) => void
  onEditConstraint: (constraintId: number) => void
}): (arg: {
  selected?: Object3D
  mouseEvent: MouseEvent
  intersectionPoint?: { twoD: Vector2; threeD: Vector3 }
  intersects: Array<unknown>
}) => Promise<void> {
  return async ({ mouseEvent, intersectionPoint }) => {
    let closestSelection: ClosestSelectionTarget | null = null
    let mousePosition: Coords2d | undefined

    if (intersectionPoint) {
      mousePosition = [
        intersectionPoint.twoD.x,
        intersectionPoint.twoD.y,
      ] as Coords2d

      closestSelection = getClosestSelectionTarget(
        mousePosition,
        getApiObjects(),
        sceneInfra
      )
    }

    const selectedApiObject = closestSelection?.apiObject ?? undefined

    if (
      mouseEvent.detail === 2 &&
      isConstraint(selectedApiObject) &&
      !isInvisibleConstraintObject(selectedApiObject)
    ) {
      // Double clicking on Constraint
      onEditConstraint(selectedApiObject.id)
    } else {
      const shouldReplaceSelection = isConstraint(selectedApiObject)
      if (
        mousePosition &&
        selectedApiObject &&
        isInvisibleConstraintObject(selectedApiObject)
      ) {
        pinSelectedInvisibleConstraintPopup(
          selectedApiObject.id,
          mousePosition,
          getApiObjects(),
          sceneInfra
        )
      }
      const selectionCoordinates =
        closestSelection &&
        typeof closestSelection.selectionId === 'number' &&
        isLineSegment(selectedApiObject) &&
        mousePosition
          ? { [closestSelection.selectionId]: mousePosition }
          : undefined
      onUpdateSelectedIds({
        selectedIds: closestSelection ? [closestSelection.selectionId] : [],
        duringAreaSelectIds: [],
        ...(shouldReplaceSelection ? { replaceExistingSelection: true } : {}),
        ...(selectionCoordinates ? { selectionCoordinates } : {}),
      })
    }
  }
}

type ScreenRectHitObject = {
  type: 'screenRect'
  center: [number, number, number]
  sizePx: [number, number]
}

function isScreenRectHitObject(
  hitObject: unknown
): hitObject is ScreenRectHitObject {
  return (
    typeof hitObject === 'object' &&
    hitObject !== null &&
    'type' in hitObject &&
    hitObject.type === 'screenRect' &&
    'center' in hitObject &&
    isArray(hitObject.center) &&
    hitObject.center.length === 3 &&
    'sizePx' in hitObject &&
    isArray(hitObject.sizePx) &&
    hitObject.sizePx.length === 2 &&
    hitObject.sizePx.every((value) => typeof value === 'number')
  )
}

function pinSelectedInvisibleConstraintPopup(
  constraintId: number,
  mousePosition: Coords2d,
  objects: ApiObject[],
  sceneInfra: SceneInfra
) {
  const camera = sceneInfra.camControls?.camera
  const rendererElement = sceneInfra.renderer?.domElement
  if (!camera || !rendererElement) {
    return
  }

  const constraintGroup = sceneInfra.scene.getObjectByName(String(constraintId))
  if (!(constraintGroup instanceof Group) || !constraintGroup.visible) {
    return
  }

  const sketchSolveGroupObject =
    sceneInfra.scene.getObjectByName(SKETCH_SOLVE_GROUP)
  const sketchSolveGroup =
    sketchSolveGroupObject instanceof Group ? sketchSolveGroupObject : null
  const viewportSize = new Vector2(
    rendererElement.clientWidth,
    rendererElement.clientHeight
  )
  const mouseScreenPosition = localToScreen(
    [mousePosition[0], mousePosition[1], 0],
    camera,
    viewportSize,
    sketchSolveGroup
  )
  const closestPopup = findClosestConstraintHoverPopup(
    constraintGroup,
    mouseScreenPosition,
    camera,
    viewportSize,
    sketchSolveGroup
  )

  if (closestPopup) {
    const relatedConstraintIds = findInvisibleConstraintsForSegment(
      objects[closestPopup.segmentId],
      objects
    )
    relatedConstraintIds.forEach((relatedConstraintId) => {
      const relatedConstraintGroup = sceneInfra.scene.getObjectByName(
        String(relatedConstraintId)
      )
      if (!(relatedConstraintGroup instanceof Group)) {
        return
      }

      relatedConstraintGroup.userData.selectedInvisibleConstraintPopup = {
        ownerConstraintId: constraintId,
        segmentId: closestPopup.segmentId,
        position: closestPopup.position,
      }
    })
  }
}

function findClosestConstraintHoverPopup(
  constraintGroup: Group,
  mouseScreenPosition: Vector2,
  camera: Parameters<typeof project3DToScreen>[1],
  viewportSize: Vector2,
  sketchSolveGroup: Group | null
): ConstraintHoverPopup | null {
  let closestPopup: ConstraintHoverPopup | null = null
  let closestDistance = Number.POSITIVE_INFINITY

  constraintGroup.traverse((child) => {
    const hitObjects = child.userData.hitObjects
    const popup = child.userData.constraintHoverPopup
    if (!isArray(hitObjects) || !isConstraintHoverPopup(popup)) {
      return
    }

    hitObjects.forEach((hitObject) => {
      if (!isScreenRectHitObject(hitObject)) {
        return
      }

      const hitScreenPosition = localToScreen(
        hitObject.center,
        camera,
        viewportSize,
        sketchSolveGroup
      )
      const distance = mouseScreenPosition.distanceTo(hitScreenPosition)
      if (distance < closestDistance) {
        closestDistance = distance
        closestPopup = popup
      }
    })
  })

  return closestPopup
}

function localToScreen(
  point: [number, number, number],
  camera: Parameters<typeof project3DToScreen>[1],
  viewportSize: Vector2,
  sketchSolveGroup: Group | null
) {
  const worldPoint = new Vector3(point[0], point[1], point[2])
  if (sketchSolveGroup) {
    sketchSolveGroup.localToWorld(worldPoint)
  }

  return project3DToScreen(worldPoint, camera, viewportSize)
}

type ConstraintHoverPopupEntry = {
  popup: ConstraintHoverPopup
  sourcePosition: Coords2d
}

export function isPointerWithinConstraintPopupBridge(
  popup: ConstraintHoverPopup,
  sourcePosition: Coords2d,
  mousePosition: Coords2d,
  {
    scene,
    camera,
    viewportSize,
    sketchSolveGroup,
  }: {
    scene: Object3D
    camera: Parameters<typeof project3DToScreen>[1]
    viewportSize: Vector2
    sketchSolveGroup: Group | null
  }
): boolean {
  const source = localToScreen(
    [sourcePosition[0], sourcePosition[1], 0],
    camera,
    viewportSize,
    sketchSolveGroup
  )
  const pointer = localToScreen(
    [mousePosition[0], mousePosition[1], 0],
    camera,
    viewportSize,
    sketchSolveGroup
  )
  // Connect the source to the actual icon hit rectangles so crossing the gap
  // keeps them usable, without retaining a popup after the pointer leaves.
  let left = source.x - 4
  let right = source.x + 4
  let top = source.y - 4
  let bottom = source.y + 4
  let hasIcons = false
  scene.traverse((child) => {
    const owner = child.userData.constraintHoverPopup
    const hitObjects = child.userData.hitObjects
    if (
      !isConstraintHoverPopup(owner) ||
      owner.segmentId !== popup.segmentId ||
      !isArray(hitObjects)
    ) {
      return
    }
    for (const hitObject of hitObjects) {
      if (!isScreenRectHitObject(hitObject)) continue
      const center = localToScreen(
        hitObject.center,
        camera,
        viewportSize,
        sketchSolveGroup
      )
      hasIcons = true
      left = Math.min(left, center.x - hitObject.sizePx[0] / 2 - 4)
      right = Math.max(right, center.x + hitObject.sizePx[0] / 2 + 4)
      top = Math.min(top, center.y - hitObject.sizePx[1] / 2 - 4)
      bottom = Math.max(bottom, center.y + hitObject.sizePx[1] / 2 + 4)
    }
  })
  return (
    hasIcons &&
    pointer.x >= left &&
    pointer.x <= right &&
    pointer.y >= top &&
    pointer.y <= bottom
  )
}

function areSameConstraintHoverPopups(
  popups: ConstraintHoverPopup[],
  previousPopups: ConstraintHoverPopup[]
) {
  return (
    popups.length === previousPopups.length &&
    popups.every((popup, index) => {
      const previousPopup = previousPopups[index]
      return (
        popup.segmentId === previousPopup?.segmentId &&
        popup.position[0] === previousPopup?.position?.[0] &&
        popup.position[1] === previousPopup?.position?.[1]
      )
    })
  )
}

/**
 * Creates the onDrag callback for sketch solve drag operations.
 * Handles dragging segments by calculating drag vectors and updating segment positions.
 *
 * @param getIsSolveInProgress - Getter to check if a solve is already in progress
 * @param setIsSolveInProgress - Setter to mark solve as in progress/complete
 * @param getLastSuccessfulDragFromPoint - Getter for the last successful drag start point
 * @param setLastSuccessfulDragFromPoint - Setter to update the last successful drag start point
 * @param getDraggedEntityId - Getter for the entity captured at drag start
 * @param getContextData - Function to get the current context data (selectedIds, sketchId, sketchExecOutcome)
 * @param editSegments - Function to edit segments via Rust context
 * @param onNewSketchOutcome - Callback function called when a new sketch outcome is available
 * @param getDefaultLengthUnit - Function to get the default length unit for unit conversion
 * @param getJsAppSettings - Function to get app settings (async)
 */
export function createOnDragCallback({
  getIsDragActive,
  getIsSolveInProgress,
  setIsSolveInProgress,
  getLastSuccessfulDragFromPoint,
  setLastSuccessfulDragFromPoint,
  getDraggedEntityId,
  getActiveDragSessionId,
  getLastGoodPreview,
  setLastGoodPreview,
  getDragStartOutcome,
  getContextData,
  editSegments,
  editDistanceConstraintLabelPosition = async () => null,
  onNewSketchOutcome,
  getDefaultLengthUnit,
  getJsAppSettings,
  getGridSnapOptions,
  sceneInfra,
  onClearDragSnapping,
  onUpdateDragSnapping,
  onPreviewSolveStarted,
  onPreviewSolveSettled,
}: {
  getIsDragActive: () => boolean
  getIsSolveInProgress: () => boolean
  setIsSolveInProgress: (value: boolean) => void
  getLastSuccessfulDragFromPoint: () => Vector2
  setLastSuccessfulDragFromPoint: (point: Vector2) => void
  getDraggedEntityId: () => number | null
  getActiveDragSessionId: () => number
  getLastGoodPreview: () => DragCommitCandidate | null
  setLastGoodPreview: (preview: DragCommitCandidate | null) => void
  getDragStartOutcome: () => DragSketchOutcome | null
  getContextData: () => {
    selectedIds: Array<number>
    sketchId: number
    sketchExecOutcome?: {
      sourceDelta?: SourceDelta
      sceneGraphDelta: SceneGraphDelta
    }
  }
  editSegments: (
    version: number,
    sketchId: number,
    segments: Array<ExistingSegmentCtor>,
    settings: DeepPartial<Configuration>,
    dragAnchorSegmentIds?: number[],
    dragAnchors?: SegmentDragAnchor[]
  ) => Promise<{
    kclSource: SourceDelta
    sceneGraphDelta: SceneGraphDelta
  } | null>
  editDistanceConstraintLabelPosition?: (
    version: number,
    sketchId: number,
    constraintId: number,
    labelPosition: ApiPoint2d<ApiNumber>,
    settings: DeepPartial<Configuration>,
    anchorSegmentIds?: number[]
  ) => Promise<{
    kclSource: SourceDelta
    sceneGraphDelta: SceneGraphDelta
  } | null>
  onNewSketchOutcome: (outcome: {
    kclSource: SourceDelta
    sceneGraphDelta: SceneGraphDelta
    writeToDisk?: boolean
    suppressExecOutcomeIssues?: boolean
  }) => void
  getDefaultLengthUnit: () => UnitLength | undefined
  getJsAppSettings: () => Promise<DeepPartial<Configuration>>
  getGridSnapOptions: () => GridSnapOptions | undefined
  sceneInfra: SceneInfra
  onClearDragSnapping: () => void
  onUpdateDragSnapping: (candidate: SnappingCandidate | null) => void
  onPreviewSolveStarted?: () => void
  onPreviewSolveSettled?: () => void
}): (arg: {
  intersectionPoint: { twoD: Vector2; threeD: Vector3 }
  selected?: Object3D
  mouseEvent: MouseEvent
  intersects: Array<unknown>
}) => Promise<void> {
  return async ({ intersectionPoint, mouseEvent }) => {
    if (!getIsDragActive()) {
      return
    }

    // Prevent concurrent drag operations
    if (getIsSolveInProgress()) {
      return
    }

    const contextData = getContextData()
    const selectedIds = contextData.selectedIds
    const sceneGraphDelta = contextData.sketchExecOutcome?.sceneGraphDelta

    if (!sceneGraphDelta) {
      onUpdateDragSnapping(null)
      return
    }

    const entityUnderCursorId = getDraggedEntityId()
    const draggedConstraintLabelId = getConstraintLabelId(
      entityUnderCursorId,
      sceneGraphDelta
    )
    if (draggedConstraintLabelId != null) {
      setIsSolveInProgress(true)
      onPreviewSolveStarted?.()
      try {
        const dragSessionId = getActiveDragSessionId()
        const isActiveDragSession = () =>
          getIsDragActive() && getActiveDragSessionId() === dragSessionId
        const settings = await getJsAppSettings()
        if (!isActiveDragSession()) {
          return
        }

        const labelPosition = buildConstraintLabelPosition(
          intersectionPoint.twoD,
          baseUnitToNumericSuffix(getDefaultLengthUnit())
        )
        const result = await editDistanceConstraintLabelPosition(
          0,
          contextData.sketchId,
          draggedConstraintLabelId,
          labelPosition,
          settings
        ).catch((err) => {
          if (!isActiveDragSession()) {
            return null
          }
          console.error('failed to edit constraint label', err)
          toastSketchSolveError(err)
          return null
        })

        if (result && isActiveDragSession()) {
          onClearDragSnapping()
          onNewSketchOutcome({
            ...result,
            writeToDisk: false,
            suppressExecOutcomeIssues: true,
          })
          await new Promise((resolve) => requestAnimationFrame(resolve))
        }
      } finally {
        onPreviewSolveSettled?.()
        setIsSolveInProgress(false)
      }
      return
    }

    const coincidentClusterPointIds =
      entityUnderCursorId !== null
        ? getCoincidentCluster(
            entityUnderCursorId,
            sceneGraphDelta.new_graph.objects
          )
        : []

    // If no entity under cursor and no selectedIds, nothing to do
    if (entityUnderCursorId === null && selectedIds.length === 0) {
      onUpdateDragSnapping(null)
      return
    }

    setIsSolveInProgress(true)
    onPreviewSolveStarted?.()
    try {
      const dragSessionId = getActiveDragSessionId()
      const isActiveDragSession = () =>
        getIsDragActive() && getActiveDragSessionId() === dragSessionId
      const twoD = intersectionPoint.twoD
      const snappingCandidate = !allowSnapping(mouseEvent)
        ? null
        : getDragPointSnappingCandidate({
            draggedEntityId: entityUnderCursorId,
            selectedIds,
            sceneGraphDelta,
            sketchId: contextData.sketchId,
            mousePosition: [twoD.x, twoD.y],
            sceneInfra,
            gridSnapOptions: getGridSnapOptions(),
          })
      onUpdateDragSnapping(snappingCandidate)

      const objects = sceneGraphDelta.new_graph.objects
      const draggedObject =
        entityUnderCursorId === null ? undefined : objects[entityUnderCursorId]
      const dragTarget = snappingCandidate
        ? new Vector2(...snappingCandidate.position)
        : twoD
      // Snap previews move the point to the same target used on release. Keep
      // the selected geometry and coincident points aligned with that movement.
      const dragFromPoint =
        snappingCandidate && isPointSegment(draggedObject)
          ? new Vector2(...pointToCoords2d(draggedObject))
          : getLastSuccessfulDragFromPoint()
      const dragVec = dragTarget.clone().sub(dragFromPoint)

      const segmentsToEdit: ExistingSegmentCtor[] = []

      // Collect all IDs to edit (entity under cursor + coincident points + selectedIds)
      const idsToEdit = new Set<number>()
      coincidentClusterPointIds.forEach((id) => {
        idsToEdit.add(id)
      })
      selectedIds.forEach((id) => {
        idsToEdit.add(id)
      })

      // Build ctors for each segment with drag applied
      const units = baseUnitToNumericSuffix(getDefaultLengthUnit())
      const dragAnchors = buildSegmentDragAnchors({
        draggedEntityId: entityUnderCursorId,
        objects,
        target: dragTarget,
        units,
      })
      const dragAnchorIds = new Set(
        dragAnchors.map((anchor) => anchor.segmentId)
      )
      const dragAnchorSegmentIds = Array.from(
        new Set(
          [entityUnderCursorId, ...selectedIds].filter(
            (id): id is number =>
              id !== null &&
              objects[id]?.kind.type === 'Segment' &&
              !dragAnchorIds.has(id)
          )
        )
      )

      for (const id of idsToEdit) {
        const obj = objects[id]
        if (!obj) {
          continue
        }

        // Skip if not a segment
        if (obj.kind.type !== 'Segment') {
          continue
        }

        const isEntityUnderCursor = id === entityUnderCursorId

        const ctor = buildSegmentCtorWithDrag({
          objUnderCursor: obj,
          selectedObjects: objects,
          isEntityUnderCursor,
          currentCursorPosition: dragTarget,
          dragVec: dragVec,
          units,
        })

        if (ctor) {
          segmentsToEdit.push({ id, ctor })
        }
      }

      if (segmentsToEdit.length === 0) {
        setIsSolveInProgress(false)
        return
      }

      // Edit segments via Rust context
      const settings = await getJsAppSettings()
      if (!isActiveDragSession()) {
        return
      }
      // Get sketchId from context data (needed for editSegments)
      const sketchId = getContextData().sketchId
      let result = await editSegments(
        0,
        sketchId,
        segmentsToEdit,
        settings,
        dragAnchorSegmentIds,
        dragAnchors
      ).catch((err) => {
        if (!isActiveDragSession()) {
          return null
        }
        console.error('failed to edit segment', err)
        toastSketchSolveError(err)
        return null
      })

      // Notify about new sketch outcome if edit was successful
      if (result && isActiveDragSession()) {
        if (!hasSketchSolveIssues(result.sceneGraphDelta)) {
          const labelEditBaselineObjects =
            getDragStartOutcome()?.sceneGraphDelta.new_graph.objects ?? objects
          const movedConstraintLabelEdits =
            buildConstraintLabelEditsForMovedSegments({
              objectsBeforeDrag: labelEditBaselineObjects,
              objectsAfterDrag: result.sceneGraphDelta.new_graph.objects,
              units,
            })
          const constraintLabelEdits = mergeConstraintLabelPreviewEdits({
            // A sub-threshold endpoint movement produces no new transform.
            // Keep the prior transient label instead of reverting to the
            // persisted label returned by Rust.
            pendingLabelEdits: getLastGoodPreview()?.constraintLabelEdits ?? [],
            movedLabelEdits: movedConstraintLabelEdits,
          })
          if (constraintLabelEdits.length > 0) {
            result = applyConstraintLabelPreviewEdits({
              result,
              labelEdits: constraintLabelEdits,
            })
          }

          setLastGoodPreview({
            ...result,
            segmentsToEdit,
            constraintLabelEdits,
            dragAnchorSegmentIds,
            dragAnchors,
          })
          // Only advance the drag anchor on a valid solve.
          setLastSuccessfulDragFromPoint(dragTarget.clone())
          onNewSketchOutcome({
            ...result,
            writeToDisk: false,
            suppressExecOutcomeIssues: true,
          })
        } else {
          const fallbackOutcome =
            getLastGoodPreview() ??
            getDragStartOutcome() ??
            (contextData.sketchExecOutcome
              ? {
                  kclSource:
                    contextData.sketchExecOutcome.sourceDelta ??
                    result.kclSource,
                  sceneGraphDelta:
                    contextData.sketchExecOutcome.sceneGraphDelta,
                }
              : null)

          onNewSketchOutcome({
            ...(fallbackOutcome
              ? buildPreviewOutcomeWithPreservedGeometry({
                  baseOutcome: fallbackOutcome,
                  previewResult: result,
                })
              : result),
            writeToDisk: false,
            suppressExecOutcomeIssues: true,
          })
        }
        await new Promise((resolve) => requestAnimationFrame(resolve))
      }
    } finally {
      onPreviewSolveSettled?.()
      setIsSolveInProgress(false)
    }
  }
}

export function setUpOnDragAndSelectionClickCallbacks({
  self,
  context,
}: SolveActionArgs): void {
  const createGetSet = <T>(initial: T): [() => T, (a: T) => void] => {
    let value: T = initial
    return [
      () => value,
      (newValue: T) => {
        value = newValue
      },
    ]
  }
  // Closure-scoped mutex to prevent concurrent async editSegment operations.
  // Not in XState context since it's purely an implementation detail for race condition prevention.
  const [getIsSolveInProgress, setIsSolveInProgress] = createGetSet(false)
  const [getIsDragActive, setIsDragActive] = createGetSet(false)
  const [getLastSuccessfulDragFromPoint, setLastSuccessfulDragFromPoint] =
    createGetSet<Vector2>(new Vector2())
  const [getDraggedEntityId, setDraggedEntityId] = createGetSet<number | null>(
    null
  )
  const [getActiveDragSessionId, setActiveDragSessionId] =
    createGetSet<number>(0)
  const [getInFlightPreviewSolve, setInFlightPreviewSolve] =
    createGetSet<DeferredVoid | null>(null)
  const [getLastGoodPreview, setLastGoodPreview] =
    createGetSet<DragCommitCandidate | null>(null)
  const [getDragStartOutcome, setDragStartOutcome] =
    createGetSet<DragSketchOutcome | null>(null)
  const [getPreDragCheckpointId, setPreDragCheckpointId] = createGetSet<
    number | null
  >(null)
  const constraintHoverPopupState: {
    lastHoveredTargetId: number | null
    entries: ConstraintHoverPopupEntry[]
  } = {
    lastHoveredTargetId: null,
    entries: [],
  }

  // Selection box visual element
  const [getSelectionBoxObject, setSelectionBoxObject] =
    createGetSet<CSS2DObject | null>(null)
  const [getSelectionBoxGroup, setSelectionBoxGroup] =
    createGetSet<Group | null>(null)
  const [getLabelsWrapper, setLabelsWrapper] = createGetSet<HTMLElement | null>(
    null
  )
  const [getBoxDiv, setBoxDiv] = createGetSet<HTMLElement | null>(null)
  const [getVerticalLine, setVerticalLine] = createGetSet<HTMLElement | null>(
    null
  )
  const [getHorizontalLine, setHorizontalLine] =
    createGetSet<HTMLElement | null>(null)
  const selectionBoxState: SelectionBoxVisualState = {
    getSelectionBoxObject,
    setSelectionBoxObject,
    getSelectionBoxGroup,
    setSelectionBoxGroup,
    getLabelsWrapper,
    setLabelsWrapper,
    getBoxDiv,
    setBoxDiv,
    getVerticalLine,
    setVerticalLine,
    getHorizontalLine,
    setHorizontalLine,
  }

  const getConstraintHoverPopups = () =>
    constraintHoverPopupState.entries.map((entry) => entry.popup)

  const getConstraintHoverPopupEntry = (segmentId: number) =>
    constraintHoverPopupState.entries.find(
      (entry) => entry.popup.segmentId === segmentId
    )

  const removeConstraintHoverPopup = (segmentId: number) => {
    const index = constraintHoverPopupState.entries.findIndex(
      (entry) => entry.popup.segmentId === segmentId
    )
    if (index === -1) {
      return false
    }

    constraintHoverPopupState.entries.splice(index, 1)

    return true
  }

  const getConstraintHoverPopupEventData = () => {
    const snapshot = self.getSnapshot()
    const popups = getConstraintHoverPopups()
    const shouldIncludeConstraintHoverPopup =
      popups.length > 0 || snapshot.context.constraintHoverPopups.length > 0

    if (!shouldIncludeConstraintHoverPopup) {
      return {}
    }

    return {
      constraintHoverPopups: popups,
    }
  }

  const sendHoveredState = (hoveredId: SketchSolveSelectionId | null) => {
    self.send({
      type: 'update hovered id',
      data: {
        hoveredId,
        ...getConstraintHoverPopupEventData(),
      },
    })
  }

  const getSketchSolveGroup = () => {
    const sketchSolveGroup =
      context.sceneInfra.scene.getObjectByName(SKETCH_SOLVE_GROUP)
    return sketchSolveGroup instanceof Group ? sketchSolveGroup : null
  }

  const clearDragSnappingState = () => {
    const sketchSolveGroup = getSketchSolveGroup()
    if (sketchSolveGroup) {
      updateSnappingPreviewSprite({
        sketchSolveGroup,
        sceneInfra: context.sceneInfra,
        snappingCandidate: null,
      })
    }
  }

  const updateDragSnappingState = (candidate: SnappingCandidate | null) => {
    const sketchSolveGroup = getSketchSolveGroup()
    if (sketchSolveGroup) {
      updateSnappingPreviewSprite({
        sketchSolveGroup,
        sceneInfra: context.sceneInfra,
        snappingCandidate: candidate,
      })
    }

    sendHoveredState(
      candidate?.target?.type === ORIGIN_TARGET
        ? ORIGIN_TARGET
        : getObjectIdForSnapTarget(candidate?.target)
    )
  }

  const clearConstraintHoverPopups = () => {
    constraintHoverPopupState.entries = []
  }

  const useEngineExecution = context.rustContext.usesEngineKclExecution
  const usePreparedDrag = useEngineExecution
  let preparedGestureId: string | null = null
  let lastPreparedGestureId: string | null = null
  let isPreparedCurvedBodyDrag = false
  let dragEngineSession: string | undefined
  const engine = context.kclManager.engineCommandManager
  const isDragEngineCurrent = () =>
    !useEngineExecution ||
    (dragEngineSession !== undefined &&
      dragEngineSession === engine.engineSessionId &&
      engine.isReady &&
      !engine.isReconnectPending)

  const beginDragSession = () => {
    preparedGestureId = usePreparedDrag ? crypto.randomUUID() : null
    lastPreparedGestureId = null
    isPreparedCurvedBodyDrag = false
    dragEngineSession = useEngineExecution ? engine.engineSessionId : undefined
    setIsDragActive(true)
    const nextDragSessionId = getActiveDragSessionId() + 1
    setActiveDragSessionId(nextDragSessionId)
  }

  const invalidateDragSession = () => {
    preparedGestureId = null
    setIsDragActive(false)
    const nextDragSessionId = getActiveDragSessionId() + 1
    setActiveDragSessionId(nextDragSessionId)
  }

  const isDragBaselineCurrent = () =>
    getPreDragCheckpointId() === context.kclManager.currentSketchCheckpointId

  const markPreviewSolveStarted = () => {
    setInFlightPreviewSolve(createDeferredVoid())
  }

  const markPreviewSolveSettled = () => {
    const pendingPreviewSolve = getInFlightPreviewSolve()
    pendingPreviewSolve?.resolve()
    setInFlightPreviewSolve(null)
  }

  const dismissConstraintHoverPopupOnDragStart = () => {
    const snapshot = self.getSnapshot()
    const hadConstraintHoverPopup =
      constraintHoverPopupState.entries.length > 0 ||
      snapshot.context.constraintHoverPopups.length > 0

    clearConstraintHoverPopups()
    constraintHoverPopupState.lastHoveredTargetId = null
    clearDragSnappingState()

    if (hadConstraintHoverPopup) {
      sendHoveredState(snapshot.context.hoveredId)
    }
  }

  const getCurrentGridSnapOptions = () =>
    getGridSnapOptionsFromModelingSettings(
      context.rustContext.settingsActor.getSnapshot().context.modeling,
      context.sceneInfra
    )

  const startConstraintHoverPopup = (segmentId: number, position: Coords2d) => {
    const existingIndex = constraintHoverPopupState.entries.findIndex(
      (entry) => entry.popup.segmentId === segmentId
    )
    const entry = (existingIndex === -1
      ? null
      : constraintHoverPopupState.entries.splice(existingIndex, 1)[0]) ?? {
      popup: { segmentId, position },
      sourcePosition: position,
    }

    entry.popup = { segmentId, position }
    entry.sourcePosition = position
    constraintHoverPopupState.entries.push(entry)
  }

  context.sceneInfra.setCallbacks({
    // This fires on raycast-object changes, including crossing the popup gap.
    // onMove owns dismissal using the source-to-badge corridor.
    onMouseLeave: () => {},
    onDragStart: createOnDragStartCallback({
      setLastSuccessfulDragFromPoint,
      setLastGoodPreview,
      setDragStartOutcome,
      setPreDragCheckpointId,
      beginDragSession,
      getCurrentSketchOutcome: () => {
        const sketchExecOutcome = self.getSnapshot().context.sketchExecOutcome
        if (
          !sketchExecOutcome?.sceneGraphDelta ||
          !sketchExecOutcome.sourceDelta
        ) {
          return null
        }
        return {
          kclSource: sketchExecOutcome.sourceDelta,
          sceneGraphDelta: sketchExecOutcome.sceneGraphDelta,
        }
      },
      getCurrentCommittedCheckpointId: () =>
        context.kclManager.currentSketchCheckpointId,
      dismissConstraintHoverPopup: dismissConstraintHoverPopupOnDragStart,
      getDraggedEntityId,
      onUpdateHoveredId: sendHoveredState,
    }),
    onDragEnd: createOnDragEndCallback({
      getDraggedEntityId,
      setDraggedEntityId,
      invalidateDragSession,
      // Send the last up-to-date state from the frontend to Rust. It doesn't know
      // about this last feedback loop yet!
      onComplete: async ({
        draggedEntityId,
        intersectionPoint,
        mouseEvent,
      }) => {
        try {
          const releaseSession = getActiveDragSessionId()
          const pendingPreviewSolve = getInFlightPreviewSolve()
          if (pendingPreviewSolve) {
            await pendingPreviewSolve.promise
          }

          if (
            releaseSession !== getActiveDragSessionId() ||
            !isDragBaselineCurrent()
          ) {
            return
          }
          clearDragSnappingState()
          sendHoveredState(null)

          if (!isDragEngineCurrent()) {
            context.kclManager.discardEngineDragPreview()
            return
          }

          const snapshot = self.getSnapshot()
          const currentSceneGraphDelta =
            snapshot.context.sketchExecOutcome?.sceneGraphDelta
          const draggedConstraintLabelId = getConstraintLabelId(
            draggedEntityId,
            currentSceneGraphDelta
          )
          if (draggedConstraintLabelId != null) {
            // Directly dragging a constraint -> shortcut
            if (!intersectionPoint?.twoD) {
              return
            }

            const labelPosition = buildConstraintLabelPosition(
              intersectionPoint.twoD,
              baseUnitToNumericSuffix(
                context.kclManager.fileSettings.defaultLengthUnit
              )
            )
            const result =
              await context.rustContext.editDistanceConstraintLabelPosition(
                SKETCH_FILE_VERSION,
                context.sketchId,
                draggedConstraintLabelId,
                labelPosition,
                jsAppSettings(context.rustContext.settingsActor),
                true
              )

            self.send({
              type: 'update sketch outcome',
              data: {
                sourceDelta: result.kclSource,
                sceneGraphDelta: result.sceneGraphDelta,
                checkpointId: result.checkpointId ?? null,
              },
            })
            return
          }

          const snappingCandidate =
            allowSnapping(mouseEvent) &&
            currentSceneGraphDelta &&
            intersectionPoint?.twoD
              ? getDragPointSnappingCandidate({
                  draggedEntityId,
                  selectedIds: getObjectSelectionIds(
                    snapshot.context.selectedIds
                  ),
                  sceneGraphDelta: currentSceneGraphDelta,
                  sketchId: snapshot.context.sketchId,
                  mousePosition: [
                    intersectionPoint.twoD.x,
                    intersectionPoint.twoD.y,
                  ],
                  sceneInfra: context.sceneInfra,
                  gridSnapOptions: getCurrentGridSnapOptions(),
                })
              : null

          const units = baseUnitToNumericSuffix(
            context.kclManager.fileSettings.defaultLengthUnit
          )
          const snapConstraints =
            snappingCandidate && draggedEntityId !== null
              ? getConstraintsForSnapTarget(
                  draggedEntityId,
                  snappingCandidate.target
                )
              : []
          const settings = jsAppSettings(context.rustContext.settingsActor)
          let result: {
            kclSource: SourceDelta
            sceneGraphDelta: SceneGraphDelta
            checkpointId?: number | null
          }
          const lastGoodPreview = getLastGoodPreview()
          if (isPreparedCurvedBodyDrag && !lastGoodPreview) return
          const preDragCheckpointId = getPreDragCheckpointId()
          const previewHasIssues = hasSketchSolveIssues(currentSceneGraphDelta)
          const shouldRecoverInvalidPreview = previewHasIssues
          let restoredPreDragOutcome: DragSketchOutcome | null = null
          const commitSegmentAndLabelEdits = async (
            segmentsToEdit: ExistingSegmentCtor[],
            constraintLabelEdits: ConstraintLabelPositionEdit[] = [],
            dragAnchorSegmentIds = segmentsToEdit.map(({ id }) => id),
            dragAnchors: SegmentDragAnchor[] = []
          ) => {
            if (useEngineExecution && lastPreparedGestureId) {
              const committed =
                await context.rustContext.commitPreparedPointDragOnEngine(
                  lastPreparedGestureId,
                  context.sketchId,
                  segmentsToEdit,
                  dragAnchorSegmentIds,
                  settings,
                  dragAnchors,
                  constraintLabelEdits
                )
              if (committed) return committed
            }
            return context.rustContext.editSegments(
              0,
              context.sketchId,
              segmentsToEdit,
              settings,
              true,
              dragAnchorSegmentIds,
              true,
              dragAnchors,
              constraintLabelEdits,
              true
            )
          }

          const ensureRestoredBaseline = async () => {
            if (restoredPreDragOutcome) {
              return restoredPreDragOutcome
            }

            if (preDragCheckpointId != null) {
              restoredPreDragOutcome =
                await context.rustContext.restoreSketchCheckpoint(
                  preDragCheckpointId
                )
            }

            return restoredPreDragOutcome ?? getDragStartOutcome()
          }

          const recoverKnownGoodResult = async (reason: string) => {
            const restored = await ensureRestoredBaseline()

            if (lastGoodPreview?.segmentsToEdit.length) {
              const recoveredCommit = await commitSegmentAndLabelEdits(
                lastGoodPreview.segmentsToEdit,
                lastGoodPreview.constraintLabelEdits,
                lastGoodPreview.dragAnchorSegmentIds,
                lastGoodPreview.dragAnchors
              )

              if (
                !hasSketchSolveIssues(recoveredCommit.sceneGraphDelta) &&
                recoveredCommit.checkpointId != null
              ) {
                return recoveredCommit
              }
            }

            if (restored) {
              return {
                kclSource: restored.kclSource,
                sceneGraphDelta: restored.sceneGraphDelta,
                checkpointId: preDragCheckpointId,
              }
            }

            return context.rustContext.sketchExecuteMock(
              SKETCH_FILE_VERSION,
              context.sketchId
            )
          }

          if (shouldRecoverInvalidPreview) {
            // Current preview is invalid -> recover last good result to prevent an invalid result becoming the committed sketch
            result = await recoverKnownGoodResult('invalid preview on drag end')
          } else if (
            snappingCandidate &&
            currentSceneGraphDelta &&
            draggedEntityId !== null &&
            (snappingCandidate.target.type === GRID_TARGET ||
              snapConstraints.length > 0)
          ) {
            try {
              const [x, y] = snappingCandidate.position
              const objectsBeforeSnap = currentSceneGraphDelta.new_graph.objects
              const snapConstraintLabelEdits = mergeConstraintLabelPreviewEdits(
                {
                  pendingLabelEdits:
                    lastGoodPreview?.constraintLabelEdits ?? [],
                  movedLabelEdits: buildConstraintLabelEditsForSnappedPoint({
                    objectsBeforeSnap,
                    pointId: draggedEntityId,
                    position: snappingCandidate.position,
                    units,
                  }),
                }
              )
              const shouldFinalizeConstraintLabels =
                snapConstraintLabelEdits.length > 0
              const editResult = await context.rustContext.editSegments(
                0,
                context.sketchId,
                [
                  ...(lastGoodPreview?.segmentsToEdit.filter(
                    ({ id }) => id !== draggedEntityId
                  ) ?? []),
                  {
                    id: draggedEntityId,
                    ctor: {
                      type: 'Point',
                      position: {
                        x: {
                          type: 'Var',
                          value: roundOff(x),
                          units,
                        },
                        y: {
                          type: 'Var',
                          value: roundOff(y),
                          units,
                        },
                      },
                    },
                  },
                ],
                settings,
                !shouldFinalizeConstraintLabels,
                [
                  ...new Set([
                    ...(lastGoodPreview?.dragAnchorSegmentIds ?? []),
                    draggedEntityId,
                  ]),
                ],
                true,
                [],
                snapConstraintLabelEdits,
                true
              )

              const axisConstraint = snapConstraints.find(
                (constraint) =>
                  constraint.type === 'Horizontal' ||
                  constraint.type === 'Vertical'
              )

              if (axisConstraint) {
                const existingSameConstraint = getAxisConstraintWithOrigin(
                  draggedEntityId,
                  axisConstraint.type,
                  objectsBeforeSnap
                )
                if (existingSameConstraint) {
                  // Same zero distance constraint already exists -> don't add it again
                  result = editResult
                } else {
                  const oppositeConstraintType =
                    axisConstraint.type === 'Horizontal'
                      ? 'Vertical'
                      : 'Horizontal'
                  const existingOppositeConstraint =
                    getAxisConstraintWithOrigin(
                      draggedEntityId,
                      oppositeConstraintType,
                      objectsBeforeSnap
                    )
                  if (existingOppositeConstraint) {
                    // If there is already a 0 distance opposite constraint:
                    // delete that and add a Coincident constraint instead.
                    const deleteResult =
                      await context.rustContext.deleteObjects(
                        SKETCH_FILE_VERSION,
                        context.sketchId,
                        [existingOppositeConstraint.id],
                        [],
                        settings
                      )

                    const addResult = await context.rustContext.addConstraint(
                      SKETCH_FILE_VERSION,
                      context.sketchId,
                      {
                        type: 'Coincident',
                        segments: [draggedEntityId, 'ORIGIN'],
                      },
                      settings,
                      true
                    )

                    result = {
                      kclSource: addResult.kclSource,
                      sceneGraphDelta: {
                        ...addResult.sceneGraphDelta,
                        invalidates_ids:
                          deleteResult.sceneGraphDelta.invalidates_ids ||
                          addResult.sceneGraphDelta.invalidates_ids,
                      },
                      checkpointId: addResult.checkpointId,
                    }
                  } else {
                    result = await context.rustContext.addConstraint(
                      SKETCH_FILE_VERSION,
                      context.sketchId,
                      axisConstraint,
                      settings,
                      !shouldFinalizeConstraintLabels
                    )
                  }
                }
              } else {
                const constraintsToAdd = snapConstraints.filter(
                  (constraint) => {
                    if (constraint.type === 'Coincident') {
                      return !hasCoincidentConstraintForSnapTarget(
                        draggedEntityId,
                        snappingCandidate.target,
                        objectsBeforeSnap
                      )
                    }

                    if (constraint.type === 'Midpoint') {
                      return !hasMidpointConstraintForSnapTarget(
                        draggedEntityId,
                        snappingCandidate.target,
                        objectsBeforeSnap
                      )
                    }

                    return true
                  }
                )

                if (constraintsToAdd.length === 0) {
                  result = editResult
                } else {
                  let latestResult = editResult

                  for (const [
                    index,
                    constraint,
                  ] of constraintsToAdd.entries()) {
                    latestResult = await context.rustContext.addConstraint(
                      SKETCH_FILE_VERSION,
                      context.sketchId,
                      constraint,
                      settings,
                      !shouldFinalizeConstraintLabels &&
                        index === constraintsToAdd.length - 1
                    )
                  }

                  result = latestResult
                }
              }

              if (
                shouldFinalizeConstraintLabels &&
                !result.sceneGraphDelta.invalidates_ids &&
                !hasSketchSolveIssues(result.sceneGraphDelta)
              ) {
                const movedConstraintLabelEdits =
                  buildConstraintLabelEditsForMovedSegments({
                    objectsBeforeDrag: objectsBeforeSnap,
                    objectsAfterDrag: result.sceneGraphDelta.new_graph.objects,
                    units,
                  })
                const finalConstraintLabelEdits =
                  mergeConstraintLabelPreviewEdits({
                    pendingLabelEdits: snapConstraintLabelEdits,
                    movedLabelEdits: movedConstraintLabelEdits,
                  })

                // The snap and any added constraint have now settled the final
                // endpoint positions into the AST. Commit the labels from those
                // exact endpoints and create one checkpoint for the whole snap.
                result = await context.rustContext.editSegments(
                  0,
                  context.sketchId,
                  [],
                  settings,
                  true,
                  [draggedEntityId],
                  true,
                  [],
                  finalConstraintLabelEdits
                )
              }
            } catch (error) {
              if (!isDragBaselineCurrent()) return
              // A snap can be rejected after its position was solved. Restore the
              // checkpoint before committing the last preview without the snap.
              result = await recoverKnownGoodResult('snap constraint rejected')
              toastSketchSolveError(error)
            }
          } else {
            if (!lastGoodPreview?.segmentsToEdit.length) {
              return
            }
            result = await commitSegmentAndLabelEdits(
              lastGoodPreview.segmentsToEdit,
              lastGoodPreview.constraintLabelEdits,
              lastGoodPreview.dragAnchorSegmentIds,
              lastGoodPreview.dragAnchors
            )
          }

          if (hasSketchSolveIssues(result.sceneGraphDelta)) {
            result = await recoverKnownGoodResult(
              'invalid final drag-end result'
            )
          } else if (
            result.checkpointId == null &&
            (Boolean(lastGoodPreview?.segmentsToEdit.length) ||
              snapConstraints.length > 0 ||
              draggedEntityId !== null)
          ) {
            result = await recoverKnownGoodResult(
              'missing checkpoint on drag end'
            )
          }

          if (!isDragEngineCurrent()) {
            context.kclManager.discardEngineDragPreview()
            return
          }
          if (useEngineExecution) context.kclManager.clearEngineDragPreview()

          // Send the event to update the sketch outcome
          self.send({
            type: 'update sketch outcome',
            data: {
              sourceDelta: result.kclSource,
              sceneGraphDelta: result.sceneGraphDelta,
              checkpointId: result.checkpointId ?? null,
            },
          })
        } catch (err) {
          if (useEngineExecution) context.kclManager.discardEngineDragPreview()
          console.error('error in onDragEnd sketchExecuteMock', err)
          toastSketchSolveError(err)
        }
      },
    }),
    onDrag: createOnDragCallback({
      getIsDragActive: () => getIsDragActive() && isDragBaselineCurrent(),
      getIsSolveInProgress,
      setIsSolveInProgress,
      getLastSuccessfulDragFromPoint,
      setLastSuccessfulDragFromPoint,
      getDraggedEntityId,
      getActiveDragSessionId,
      getLastGoodPreview,
      setLastGoodPreview,
      getDragStartOutcome,
      getContextData: () => {
        const snapshot = self.getSnapshot()
        return {
          selectedIds: getObjectSelectionIds(snapshot.context.selectedIds),
          sketchId: snapshot.context.sketchId,
          sketchExecOutcome: snapshot.context.sketchExecOutcome,
        }
      },
      editSegments: async (
        _version,
        sketchId,
        segments,
        settings,
        dragAnchorSegmentIds,
        dragAnchors
      ) => {
        if (!isDragEngineCurrent()) return null
        if (
          preparedGestureId &&
          segments.every(
            ({ ctor }) =>
              ctor.type === 'Point' ||
              ctor.type === 'Line' ||
              ctor.type === 'Arc' ||
              ctor.type === 'Circle' ||
              ctor.type === 'ControlPointSpline'
          )
        ) {
          const gestureId = preparedGestureId
          isPreparedCurvedBodyDrag ||=
            useEngineExecution &&
            segments.some(
              ({ ctor }) =>
                ctor.type === 'Arc' ||
                ctor.type === 'Circle' ||
                ctor.type === 'ControlPointSpline'
            )
          performance.mark('prepared-sketch-drag-attempt')
          const preview = await context.rustContext
            .previewPreparedPointDrag(
              gestureId,
              sketchId,
              segments,
              dragAnchorSegmentIds ?? segments.map(({ id }) => id),
              settings,
              dragAnchors
            )
            .catch((error: unknown) => {
              console.warn('Could not solve prepared point drag', error)
              return null
            })
          if (preparedGestureId !== gestureId || !isDragEngineCurrent())
            return null
          if (preview) {
            lastPreparedGestureId = gestureId
            performance.mark('prepared-sketch-drag-preview')
            return preview
          }
          // A later cursor position can be solvable again. The browser lacks
          // the interpreter bindings needed to retry this Engine sketch locally.
          if (isPreparedCurvedBodyDrag) return null
        }
        if (useEngineExecution) return null
        return context.rustContext.previewSketchDrag(
          sketchId,
          segments,
          dragAnchorSegmentIds ?? segments.map(({ id }) => id),
          dragAnchors ?? []
        )
      },
      editDistanceConstraintLabelPosition: (
        _version,
        sketchId,
        constraintId,
        labelPosition
      ) =>
        context.rustContext.previewConstraintLabelDrag(
          sketchId,
          constraintId,
          labelPosition
        ),
      onNewSketchOutcome: (outcome) => {
        if (!isDragEngineCurrent()) return
        const baseline = getDragStartOutcome()?.kclSource.text
        if (useEngineExecution && baseline !== undefined) {
          context.kclManager.trackEngineDragPreview(
            baseline,
            outcome.kclSource.text
          )
        }
        self.send({
          type: 'update sketch outcome',
          data: {
            sourceDelta: outcome.kclSource,
            sceneGraphDelta: outcome.sceneGraphDelta,
            writeToDisk: false,
            suppressExecOutcomeIssues: outcome.suppressExecOutcomeIssues,
            refreshLintDiagnostics: false,
          },
        })
      },
      getDefaultLengthUnit: () =>
        context.kclManager.fileSettings.defaultLengthUnit,
      getJsAppSettings: async () =>
        jsAppSettings(context.rustContext.settingsActor),
      getGridSnapOptions: getCurrentGridSnapOptions,
      sceneInfra: context.sceneInfra,
      onClearDragSnapping: clearDragSnappingState,
      onUpdateDragSnapping: updateDragSnappingState,
      onPreviewSolveStarted: markPreviewSolveStarted,
      onPreviewSolveSettled: markPreviewSolveSettled,
    }),
    onMouseDownSelection: () => {
      setDraggedEntityId(null)
      const snapshot = self.getSnapshot()
      const planeIntersectPoint = context.sceneInfra.getPlaneIntersectPoint()
      if (!planeIntersectPoint?.twoD) {
        return false
      }
      const objects =
        snapshot.context.sketchExecOutcome?.sceneGraphDelta.new_graph.objects ??
        []
      // Mouse-down has the current pointer even if asynchronous move handling
      // has not published its hover state yet.
      const target = getClosestSelectionTarget(
        [planeIntersectPoint.twoD.x, planeIntersectPoint.twoD.y],
        getCurrentSketchObjectsById(objects, snapshot.context.sketchId),
        context.sceneInfra
      )
      const targetId = target?.selectionId ?? null
      if (!isObjectSelectionId(targetId)) {
        // Only api objects can be dragged, ORIGIN cannot be.
        return false
      }
      const targetObject = objects[targetId]
      if (isConstraintWithDraggableLabel(targetObject)) {
        // Allow dragging the label of a constraint
        const labelHitDistance = getClosestConstraintLabelHitDistance(
          [planeIntersectPoint.twoD.x, planeIntersectPoint.twoD.y],
          targetId,
          context.sceneInfra
        )
        if (labelHitDistance !== null) {
          setDraggedEntityId(targetId)
          return true
        }
        return false
      }
      // If it's a point which is already coincident with ORIGIN -> don't allow dragging
      const canDrag = !(
        isPointSegment(targetObject) &&
        hasCoincidentConstraintWithOrigin(targetId, objects)
      )
      if (canDrag) {
        setDraggedEntityId(targetId)
      }
      return canDrag
    },
    onClick: createOnClickCallback({
      getApiObjects: () => {
        const snapshot = self.getSnapshot()
        return getCurrentSketchObjectsById(
          snapshot.context.sketchExecOutcome?.sceneGraphDelta.new_graph
            .objects ?? [],
          snapshot.context.sketchId
        )
      },
      sceneInfra: context.sceneInfra,
      onUpdateSelectedIds: (data: {
        selectedIds: Array<SketchSolveSelectionId>
        duringAreaSelectIds: Array<number>
        replaceExistingSelection?: boolean
        selectionCoordinates?: SelectionCoordinates
      }) => self.send({ type: 'update selected ids', data }),
      onEditConstraint: (constraintId: number) => {
        self.send({
          type: 'start editing constraint',
          data: { constraintId },
        })
      },
    }),
    onMove: ({ intersectionPoint }: OnMoveCallbackArgs) => {
      if (context.sceneInfra.isAreaSelectActive) {
        return
      }

      const snapshot = self.getSnapshot()
      const mousePosition = [
        intersectionPoint.twoD.x,
        intersectionPoint.twoD.y,
      ] as Coords2d

      const apiObjects = getCurrentSketchObjectsById(
        snapshot.context.sketchExecOutcome?.sceneGraphDelta.new_graph.objects ??
          [],
        snapshot.context.sketchId
      )
      const hoveredTarget = getClosestSelectionTarget(
        mousePosition,
        apiObjects,
        context.sceneInfra
      )
      const hoveredApiObject = hoveredTarget?.apiObject ?? null
      const hoveredId = hoveredTarget?.selectionId ?? null
      const lastHoveredId = snapshot.context.hoveredId
      const constraintHoverPopupSegmentId =
        hoveredApiObject !== null && !isConstraint(hoveredApiObject)
          ? hoveredApiObject.id
          : null
      const previousConstraintHoverPopups =
        snapshot.context.constraintHoverPopups

      if (
        constraintHoverPopupSegmentId !==
          constraintHoverPopupState.lastHoveredTargetId &&
        constraintHoverPopupSegmentId !== null &&
        // If this segment already has a visible popup, keep that popup pinned where it is.
        !getConstraintHoverPopupEntry(constraintHoverPopupSegmentId) &&
        !snapshot.context.showNonVisualConstraints &&
        findInvisibleConstraintsForSegment(hoveredApiObject, apiObjects)
          .length > 0
      ) {
        startConstraintHoverPopup(constraintHoverPopupSegmentId, mousePosition)
      }
      constraintHoverPopupState.lastHoveredTargetId =
        constraintHoverPopupSegmentId

      const sketchSolveGroupObject =
        context.sceneInfra.scene.getObjectByName(SKETCH_SOLVE_GROUP)
      const sketchSolveGroup =
        sketchSolveGroupObject instanceof Group ? sketchSolveGroupObject : null
      const viewportSize = new Vector2(
        context.sceneInfra.renderer.domElement.clientWidth,
        context.sceneInfra.renderer.domElement.clientHeight
      )
      for (const entry of [...constraintHoverPopupState.entries]) {
        const isHoveringSourceSegment =
          constraintHoverPopupSegmentId === entry.popup.segmentId
        const isHoveringConstraintHoverPopup =
          isInvisibleConstraintObject(hoveredApiObject) &&
          isConstrainingSegment(
            hoveredApiObject,
            apiObjects[entry.popup.segmentId],
            apiObjects
          )

        if (isHoveringSourceSegment) entry.sourcePosition = mousePosition
        if (
          !isHoveringSourceSegment &&
          !isHoveringConstraintHoverPopup &&
          !isPointerWithinConstraintPopupBridge(
            entry.popup,
            entry.sourcePosition,
            mousePosition,
            {
              scene: context.sceneInfra.scene,
              camera: context.sceneInfra.camControls.camera,
              viewportSize,
              sketchSolveGroup,
            }
          )
        ) {
          removeConstraintHoverPopup(entry.popup.segmentId)
        }
      }

      const currentConstraintHoverPopups = getConstraintHoverPopups()
      const constraintHoverPopupsChanged = !areSameConstraintHoverPopups(
        currentConstraintHoverPopups,
        previousConstraintHoverPopups
      )

      if (hoveredId !== lastHoveredId || constraintHoverPopupsChanged) {
        sendHoveredState(hoveredId)
      }
    },
    onAreaSelectStart: ({ startPoint, mouseEvent }) => {
      if (mouseEvent && (mouseEvent.buttons & 1) === 0) {
        return
      }

      const scaledStartPoint = startPoint.threeD
        .clone()
        .multiplyScalar(context.sceneInfra.baseUnitMultiplier)
      // Area select started - create the selection box visual and clear any previous area select
      if (startPoint.threeD) {
        updateSelectionBox({
          startPoint3D: scaledStartPoint,
          currentPoint3D: scaledStartPoint,
          sceneInfra: context.sceneInfra,
          selectionBoxState,
        })
        // Clear any previous duringAreaSelectIds
        self.send({
          type: 'update selected ids',
          data: { duringAreaSelectIds: [] },
        })
      }
    },
    onAreaSelect: ({ startPoint, currentPoint, mouseEvent }) => {
      if (mouseEvent && (mouseEvent.buttons & 1) === 0) {
        return
      }

      const startCoords: Coords2d = [startPoint.twoD.x, startPoint.twoD.y]
      const currentCoords: Coords2d = [currentPoint.twoD.x, currentPoint.twoD.y]
      const scaledStartPoint = startPoint.threeD
        .clone()
        .multiplyScalar(context.sceneInfra.baseUnitMultiplier)
      const scaledCurrentPoint = currentPoint.threeD
        .clone()
        .multiplyScalar(context.sceneInfra.baseUnitMultiplier)
      // Update selection box visual during drag
      if (scaledStartPoint && scaledCurrentPoint) {
        updateSelectionBox({
          startPoint3D: scaledStartPoint,
          currentPoint3D: scaledCurrentPoint,
          sceneInfra: context.sceneInfra,
          selectionBoxState,
        })

        const snapshot = self.getSnapshot()
        const apiObjects = getCurrentSketchObjectsById(
          snapshot.context.sketchExecOutcome?.sceneGraphDelta.new_graph
            .objects ?? [],
          snapshot.context.sketchId
        )

        // Calculate selection box bounds in screen space for contains check
        const camera = context.sceneInfra.camControls.camera
        const renderer = context.sceneInfra.renderer
        const viewportSize = new Vector2(
          renderer.domElement.clientWidth,
          renderer.domElement.clientHeight
        )

        const startPx = project3DToScreen(
          scaledStartPoint,
          camera,
          viewportSize
        )
        const currentPx = project3DToScreen(
          scaledCurrentPoint,
          camera,
          viewportSize
        )

        // Determine selection mode based on drag direction
        const isIntersectionBox = isIntersectionSelectionMode(
          startPx,
          currentPx
        )
        const duringAreaSelectIds = isIntersectionBox
          ? findIntersectingSegments(apiObjects, startCoords, currentCoords)
          : findContainedSegments(apiObjects, startCoords, currentCoords)

        // Update duringAreaSelectIds (temporary selection during drag)
        self.send({
          type: 'update selected ids',
          data: { duringAreaSelectIds },
        })
      }
    },
    onAreaSelectEnd: ({ mouseEvent }) => {
      // Remove selection box visual
      removeSelectionBox(selectionBoxState)

      // Ignore non-primary button drags so right-click pan doesn't modify selection.
      if (mouseEvent && mouseEvent.button !== 0) {
        self.send({
          type: 'update selected ids',
          data: { duringAreaSelectIds: [] },
        })
        return
      }

      // Merge duringAreaSelectIds into selectedIds and clear duringAreaSelectIds
      const snapshot = self.getSnapshot()
      const duringAreaSelectIds = snapshot.context.duringAreaSelectIds

      if (duringAreaSelectIds.length > 0) {
        // Merge duringAreaSelectIds into selectedIds
        const mergedIds = Array.from(
          new Set([...snapshot.context.selectedIds, ...duringAreaSelectIds])
        )
        self.send({
          type: 'update selected ids',
          data: { selectedIds: mergedIds, duringAreaSelectIds: [] },
        })
      } else {
        // Just clear duringAreaSelectIds
        self.send({
          type: 'update selected ids',
          data: { duringAreaSelectIds: [] },
        })
      }
    },
  })
}
