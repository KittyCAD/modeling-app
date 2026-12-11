import type {
  ApiConstraint,
  ApiObject,
} from '@rust/kcl-lib/bindings/FrontendApi'
import type { Coords2d } from '@src/lang/util'
import { getAngleDiff, lerp2d } from '@src/lib/utils2d'
import { Vector3 } from 'three'

import { SKETCH_HIGHLIGHT_SECONDARY_COLOR } from '@src/lib/constants'
import {
  axisConstraintIncludesOrigin,
  coincidentContainsSegment,
  getArcPoints,
  getAxisConstraintLineId,
  getAxisConstraintPointIds,
  getCoincidentCluster,
  getCoincidentSegmentIds,
  getLinePoints,
  isArcLikeSegment,
  isArcSegment,
  isConstraint,
  isConstraintSegmentId,
  isControlPointSplineSegment,
  isLineSegment,
  isPointSegment,
  pointToVec3,
} from '@src/machines/sketchSolve/constraints/constraintUtils'

export type InvisibleConstraint = Extract<
  ApiConstraint,
  {
    type:
      | 'Coincident'
      | 'Horizontal'
      | 'Vertical'
      | 'LinesEqualLength'
      | 'Midpoint'
      | 'EqualRadius'
      | 'Parallel'
      | 'Perpendicular'
      | 'Tangent'
      | 'Symmetric'
      | 'Mirror'
      | 'Pattern'
      | 'PatternMate'
  }
>

export type InvisibleConstraintObject = ApiObject & {
  kind: { type: 'Constraint'; constraint: InvisibleConstraint }
}

// Pinned hover-preview state for hidden non-visual constraints.
export type ConstraintHoverPopup = {
  segmentId: number
  position: Coords2d
}

export function isInvisibleConstraintObject(
  obj: ApiObject | undefined | null,
  objects?: ApiObject[]
): obj is InvisibleConstraintObject {
  if (!obj || !isConstraint(obj)) {
    return false
  }

  if (
    obj.kind.constraint.type === 'Coincident' &&
    objects &&
    isInternalControlPointSplineCoincident(obj.kind.constraint, objects)
  ) {
    return false
  }

  switch (obj.kind.constraint.type) {
    case 'Coincident':
    case 'Horizontal':
    case 'Vertical':
    case 'LinesEqualLength':
    case 'Midpoint':
    case 'EqualRadius':
    case 'Parallel':
    case 'Perpendicular':
    case 'Tangent':
    case 'Symmetric':
    case 'Mirror':
    case 'Pattern':
    case 'PatternMate':
      return true
    case 'Distance':
    case 'Angle':
    case 'Diameter':
    case 'Fixed':
    case 'HorizontalDistance':
    case 'VerticalDistance':
    case 'Radius':
    default:
      return false
  }
}

// Returns the (sketch space) position of a non-visual anchor determined by the segments
// the constraint is constraining.
export function getInvisibleConstraintAnchor(
  obj: InvisibleConstraintObject,
  objects: ApiObject[]
): Vector3 | null {
  const constraint = obj.kind.constraint

  switch (constraint.type) {
    case 'Coincident': {
      const coincidentSegmentIds = getCoincidentSegmentIds(constraint)
      const pointAnchors = coincidentSegmentIds
        .map((segmentId) => objects[segmentId])
        .filter(isPointSegment)
        .map(pointToVec3)

      if (pointAnchors.length > 0) {
        return averageVectors(pointAnchors)
      }

      return averageVectors(
        coincidentSegmentIds
          .map((segmentId) => getObjectAnchor(segmentId, objects))
          .filter(isVector3)
      )
    }
    case 'Horizontal':
    case 'Vertical':
      return getAxisConstraintAnchor(constraint, objects)
    case 'LinesEqualLength':
    case 'Perpendicular':
      return averageVectors(
        constraint.lines
          .map((lineId) => getLineAnchor(lineId, objects))
          .filter(isVector3)
      )
    case 'EqualRadius':
      return averageVectors(
        constraint.input
          .map((objectId) => getObjectAnchor(objectId, objects))
          .filter(isVector3)
      )
    case 'Symmetric':
      return averageVectors(
        [...constraint.input, constraint.axis]
          .map((objectId) => getObjectAnchor(objectId, objects))
          .filter(isVector3)
      )
    case 'Mirror':
      return averageVectors(
        [...constraint.input.flat(), constraint.axis]
          .map((objectId) => getObjectAnchor(objectId, objects))
          .filter(isVector3)
      )
    case 'Pattern':
    case 'PatternMate':
      return averageVectors(
        [...constraint.input.flat(), constraint.guide]
          .map((objectId) => getObjectAnchor(objectId, objects))
          .filter(isVector3)
      )
    case 'Midpoint':
      return getMidpointTargetAnchor(constraint.segment, objects)
    case 'Parallel':
      return (
        getLineAnchor(constraint.lines[0], objects, 0.7) ??
        averageVectors(
          constraint.lines
            .map((lineId) => getLineAnchor(lineId, objects))
            .filter(isVector3)
        )
      )
    case 'Tangent': {
      const sharedPoint = getSharedEndpointAnchor(constraint.input, objects)
      if (sharedPoint) {
        return sharedPoint
      }

      return averageVectors(
        constraint.input
          .map((objectId) => getObjectAnchor(objectId, objects))
          .filter(isVector3)
      )
    }
  }
}

export function findInvisibleConstraintsForSegment(
  segment: ApiObject | undefined | null,
  objects: ApiObject[]
): number[] {
  if (isPointSegment(segment)) {
    const coincidentPointIds = getCoincidentCluster(segment.id, objects)

    return objects
      .filter(
        (constraint): constraint is InvisibleConstraintObject =>
          isInvisibleConstraintObject(constraint, objects) &&
          isConstrainingPointCluster(constraint, coincidentPointIds)
      )
      .map((constraint) => constraint.id)
  }

  return objects
    .filter(
      (constraint): constraint is InvisibleConstraintObject =>
        isInvisibleConstraintObject(constraint, objects) &&
        isConstrainingSegment(constraint, segment, objects)
    )
    .map((constraint) => constraint.id)
}

export function findInvisibleConstraintClusterIds(
  constraint: InvisibleConstraintObject,
  objects: ApiObject[]
): number[] {
  const constraintIds = new Set<number>([constraint.id])

  findSegmentsForInvisibleConstraint(constraint, objects).forEach(
    (segmentId) => {
      findInvisibleConstraintsForSegment(objects[segmentId], objects).forEach(
        (constraintId) => {
          constraintIds.add(constraintId)
        }
      )
    }
  )

  return [...constraintIds].sort((a, b) => a - b)
}

export function findSegmentsForInvisibleConstraint(
  constraint: InvisibleConstraintObject,
  objects: ApiObject[]
): number[] {
  const constrainedIds = (() => {
    switch (constraint.kind.constraint.type) {
      case 'Coincident':
        return getCoincidentHighlightedSegmentIds(
          constraint.kind.constraint,
          objects
        )
      case 'Horizontal':
      case 'Vertical':
        return getAxisConstraintHighlightedSegmentIds(
          constraint.kind.constraint,
          objects
        )
      case 'LinesEqualLength':
      case 'Parallel':
      case 'Perpendicular':
        return constraint.kind.constraint.lines
      case 'Midpoint':
        return [
          constraint.kind.constraint.point,
          constraint.kind.constraint.segment,
        ].filter(isConstraintSegmentId)
      case 'EqualRadius':
      case 'Tangent':
        return constraint.kind.constraint.input
      case 'Symmetric':
        return [
          ...constraint.kind.constraint.input,
          constraint.kind.constraint.axis,
        ]
      case 'Mirror':
        return [
          ...constraint.kind.constraint.input.flat(),
          constraint.kind.constraint.axis,
        ]
      case 'Pattern':
      case 'PatternMate':
        return [
          ...constraint.kind.constraint.input.flat(),
          constraint.kind.constraint.guide,
        ]
    }
  })()

  return Array.from(
    new Set(constrainedIds.filter((id) => objects[id]?.kind.type === 'Segment'))
  )
}

export function getInvisibleConstraintSegmentHoverColor(
  segmentId: number,
  constraint: InvisibleConstraintObject | null
): number | undefined {
  if (
    ((constraint?.kind.constraint.type === 'Symmetric' ||
      constraint?.kind.constraint.type === 'Mirror') &&
      constraint.kind.constraint.axis === segmentId) ||
    ((constraint?.kind.constraint.type === 'Pattern' ||
      constraint?.kind.constraint.type === 'PatternMate') &&
      constraint.kind.constraint.guide === segmentId)
  ) {
    return SKETCH_HIGHLIGHT_SECONDARY_COLOR
  }

  return undefined
}

export function isInvisibleConstraintSegmentSecondaryHovered(
  segmentId: number,
  constraint: InvisibleConstraintObject | null
): boolean {
  return (
    ((constraint?.kind.constraint.type === 'Symmetric' ||
      constraint?.kind.constraint.type === 'Mirror') &&
      constraint.kind.constraint.axis === segmentId) ||
    ((constraint?.kind.constraint.type === 'Pattern' ||
      constraint?.kind.constraint.type === 'PatternMate') &&
      constraint.kind.constraint.guide === segmentId)
  )
}

function getCoincidentHighlightedSegmentIds(
  constraint: Extract<InvisibleConstraint, { type: 'Coincident' }>,
  objects: ApiObject[]
) {
  const coincidentSegmentIds = getCoincidentSegmentIds(constraint)
  const pointIds = coincidentSegmentIds.filter((id) =>
    isPointSegment(objects[id])
  )
  const ownerSegmentIds = pointIds.flatMap((pointId) => {
    const point = objects[pointId]
    if (!isPointSegment(point)) {
      return []
    }

    const ownerId = point.kind.segment.owner
    return ownerId !== null ? [ownerId] : []
  })

  return [...coincidentSegmentIds, ...ownerSegmentIds]
}

function isInternalControlPointSplineCoincident(
  constraint: Extract<InvisibleConstraint, { type: 'Coincident' }>,
  objects: ApiObject[]
): boolean {
  const ownerSplineIds = getCoincidentSegmentIds(constraint)
    .map((segmentId) => getOwningControlPointSplineId(segmentId, objects))
    .filter((ownerId): ownerId is number => ownerId !== null)

  return (
    ownerSplineIds.length === getCoincidentSegmentIds(constraint).length &&
    new Set(ownerSplineIds).size === 1
  )
}

function getOwningControlPointSplineId(
  segmentId: number,
  objects: ApiObject[]
): number | null {
  const segment = objects[segmentId]
  if (!segment || segment.kind.type !== 'Segment') {
    return null
  }

  if (isControlPointSplineSegment(segment)) {
    return segment.id
  }

  if (!isPointSegment(segment) && !isLineSegment(segment)) {
    return null
  }

  const ownerId = segment.kind.segment.owner
  if (ownerId == null) {
    return null
  }

  return isControlPointSplineSegment(objects[ownerId]) ? ownerId : null
}

// Returns if the given non-visual constraint is constraining the given segment.
// If yes, the constraint is shown when hovering the segment.
export function isConstrainingSegment(
  constraint: InvisibleConstraintObject,
  segment: ApiObject | undefined | null,
  objects: ApiObject[]
): boolean {
  if (!segment) {
    return false
  }

  if (isPointSegment(segment)) {
    return isConstrainingPointCluster(
      constraint,
      getCoincidentCluster(segment.id, objects)
    )
  }

  switch (constraint.kind.constraint.type) {
    case 'Coincident':
      return coincidentContainsSegment(constraint.kind.constraint, segment.id)
    case 'Horizontal':
    case 'Vertical':
      return getAxisConstraintHighlightedSegmentIds(
        constraint.kind.constraint,
        objects
      ).includes(segment.id)
    case 'LinesEqualLength':
    case 'Parallel':
    case 'Perpendicular':
      return (
        isLineSegment(segment) &&
        constraint.kind.constraint.lines.includes(segment.id)
      )
    case 'Midpoint':
      return (
        (isLineSegment(segment) || isArcSegment(segment)) &&
        constraint.kind.constraint.segment === segment.id
      )
    case 'EqualRadius':
      return (
        isArcLikeSegment(segment) &&
        constraint.kind.constraint.input.includes(segment.id)
      )
    case 'Symmetric':
      return (
        ((isLineSegment(segment) || isArcLikeSegment(segment)) &&
          constraint.kind.constraint.input.includes(segment.id)) ||
        (isLineSegment(segment) &&
          constraint.kind.constraint.axis === segment.id)
      )
    case 'Mirror':
      return (
        constraint.kind.constraint.input.flat().includes(segment.id) ||
        constraint.kind.constraint.axis === segment.id
      )
    case 'Tangent':
      return (
        (isLineSegment(segment) || isArcLikeSegment(segment)) &&
        constraint.kind.constraint.input.includes(segment.id)
      )
    case 'Pattern':
    case 'PatternMate':
      return (
        constraint.kind.constraint.input.flat().includes(segment.id) ||
        constraint.kind.constraint.guide === segment.id
      )
  }
}

function isConstrainingPointCluster(
  constraint: InvisibleConstraintObject,
  pointIds: number[]
) {
  switch (constraint.kind.constraint.type) {
    case 'Coincident':
      return getCoincidentSegmentIds(constraint.kind.constraint).some((id) =>
        pointIds.includes(id)
      )
    case 'Horizontal':
    case 'Vertical':
      return getAxisConstraintPointIds(constraint.kind.constraint).some((id) =>
        pointIds.includes(id)
      )
    case 'Symmetric':
      return constraint.kind.constraint.input.some((id) =>
        pointIds.includes(id)
      )
    case 'Mirror':
      return constraint.kind.constraint.input
        .flat()
        .some((id) => pointIds.includes(id))
    case 'Midpoint':
      return (
        isConstraintSegmentId(constraint.kind.constraint.point) &&
        pointIds.includes(constraint.kind.constraint.point)
      )
    case 'Pattern':
    case 'PatternMate':
      return constraint.kind.constraint.input
        .flat()
        .some((id) => pointIds.includes(id))
    case 'EqualRadius':
    case 'LinesEqualLength':
    case 'Parallel':
    case 'Perpendicular':
    case 'Tangent':
    default:
      return false
  }
}

function getObjectAnchor(
  objectId: number,
  objects: ApiObject[]
): Vector3 | null {
  const object = objects[objectId]

  if (isPointSegment(object)) {
    return pointToVec3(object)
  }

  if (isLineSegment(object)) {
    return getLineAnchor(objectId, objects)
  }

  if (isControlPointSplineSegment(object)) {
    return averageVectors(
      object.kind.segment.controls
        .map((id) => objects[id])
        .filter(isPointSegment)
        .map(pointToVec3)
    )
  }

  if (isArcLikeSegment(object)) {
    const arcPoints = getArcPoints(object, objects)
    if (!arcPoints) {
      return null
    }

    return new Vector3(arcPoints.center[0], arcPoints.center[1], 0)
  }

  return null
}

function getLineAnchor(
  lineId: number,
  objects: ApiObject[],
  positionAlongLine = 0.5
): Vector3 | null {
  const linePoints = getLinePoints(objects[lineId], objects)
  if (!linePoints) {
    return null
  }

  const anchor = lerp2d(linePoints[0], linePoints[1], positionAlongLine)
  return new Vector3(anchor[0], anchor[1], 0)
}

function getMidpointTargetAnchor(
  segmentId: number,
  objects: ApiObject[]
): Vector3 | null {
  const segment = objects[segmentId]

  if (isLineSegment(segment)) {
    return getLineAnchor(segmentId, objects)
  }

  if (isArcSegment(segment)) {
    const arcPoints = getArcPoints(segment, objects)
    if (!arcPoints) {
      return null
    }

    const startAngle = Math.atan2(
      arcPoints.start[1] - arcPoints.center[1],
      arcPoints.start[0] - arcPoints.center[0]
    )
    const endAngle = Math.atan2(
      arcPoints.end[1] - arcPoints.center[1],
      arcPoints.end[0] - arcPoints.center[0]
    )
    const midpointAngle =
      startAngle + getAngleDiff(startAngle, endAngle, true) / 2
    const radius = Math.hypot(
      arcPoints.start[0] - arcPoints.center[0],
      arcPoints.start[1] - arcPoints.center[1]
    )

    return new Vector3(
      arcPoints.center[0] + Math.cos(midpointAngle) * radius,
      arcPoints.center[1] + Math.sin(midpointAngle) * radius,
      0
    )
  }

  return null
}

function getAxisConstraintAnchor(
  constraint: Extract<InvisibleConstraint, { type: 'Horizontal' | 'Vertical' }>,
  objects: ApiObject[]
): Vector3 | null {
  const pointAnchors = getAxisConstraintPointAnchors(constraint, objects)
  if (pointAnchors.length > 0) {
    return averageVectors(pointAnchors)
  }

  const lineId = getAxisConstraintLineId(constraint)
  return lineId === null ? null : getLineAnchor(lineId, objects)
}

function getAxisConstraintHighlightedSegmentIds(
  constraint: Extract<InvisibleConstraint, { type: 'Horizontal' | 'Vertical' }>,
  objects: ApiObject[]
) {
  const pointIds = getAxisConstraintPointIds(constraint)
  if (pointIds.length === 0 && !axisConstraintIncludesOrigin(constraint)) {
    const lineId = getAxisConstraintLineId(constraint)
    return lineId === null ? [] : [lineId]
  }

  const ownerSegmentIds = pointIds.flatMap((pointId) => {
    const point = objects[pointId]
    if (!isPointSegment(point)) {
      return []
    }

    const ownerId = point.kind.segment.owner
    return ownerId !== null ? [ownerId] : []
  })

  return [...pointIds, ...ownerSegmentIds]
}

function getAxisConstraintPointAnchors(
  constraint: Extract<InvisibleConstraint, { type: 'Horizontal' | 'Vertical' }>,
  objects: ApiObject[]
) {
  const pointAnchors = getAxisConstraintPointIds(constraint)
    .map((pointId) => objects[pointId])
    .filter(isPointSegment)
    .map(pointToVec3)

  if (axisConstraintIncludesOrigin(constraint)) {
    pointAnchors.push(new Vector3(0, 0, 0))
  }

  return pointAnchors
}

function getSharedEndpointAnchor(
  objectIds: number[],
  objects: ApiObject[]
): Vector3 | null {
  if (objectIds.length < 2) {
    return null
  }

  const endpointSets = objectIds
    .map((objectId) => getEndpointIds(objects[objectId]))
    .filter((ids): ids is number[] => ids.length > 0)

  if (endpointSets.length < 2) {
    return null
  }

  const sharedIds = endpointSets.reduce<number[]>((sharedIds, endpointIds) => {
    if (sharedIds.length === 0) {
      return [...endpointIds]
    }

    return sharedIds.filter((endpointId) => endpointIds.includes(endpointId))
  }, [])

  return averageVectors(
    sharedIds
      .map((pointId) => objects[pointId])
      .filter(isPointSegment)
      .map(pointToVec3)
  )
}

function getEndpointIds(obj: ApiObject | undefined | null): number[] {
  if (isLineSegment(obj)) {
    return [obj.kind.segment.start, obj.kind.segment.end]
  }

  if (obj?.kind.type === 'Segment' && obj.kind.segment.type === 'Arc') {
    return [obj.kind.segment.start, obj.kind.segment.end]
  }

  if (obj?.kind.type === 'Segment' && obj.kind.segment.type === 'Circle') {
    return [obj.kind.segment.start]
  }

  if (isPointSegment(obj)) {
    return [obj.id]
  }

  return []
}

function averageVectors(vectors: Vector3[]): Vector3 | null {
  if (vectors.length === 0) {
    return null
  }

  return vectors
    .reduce((sum, vector) => sum.add(vector), new Vector3())
    .multiplyScalar(1 / vectors.length)
}

function isVector3(value: Vector3 | null): value is Vector3 {
  return value instanceof Vector3
}
