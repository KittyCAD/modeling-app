import type {
  ApiConstraint,
  ApiObject,
  Coincident,
  Expr,
  FixedPoint,
} from '@rust/kcl-lib/bindings/FrontendApi'
import { DISTANCE_CONSTRAINT_LABEL } from '@src/clientSideScene/sceneConstants'
import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import type { Coords2d } from '@src/lang/util'
import { isArray, roundOff } from '@src/lib/utils'
import { getSignedAngleBetweenVec, length2d, subVec } from '@src/lib/utils2d'
import type { modelingMachine } from '@src/machines/modelingMachine'
import type { sketchSolveMachine } from '@src/machines/sketchSolve/sketchSolveDiagram'
import {
  getObjectSelectionIds,
  type SketchSolveSelectionId,
} from '@src/machines/sketchSolve/sketchSolveSelection'
import type { ConstraintSegment } from '@src/machines/sketchSolve/types'
import type { Object3D, SpriteMaterial, Texture } from 'three'
import { Sprite, Vector3 } from 'three'
import type { SnapshotFrom, StateFrom } from 'xstate'

export const CONSTRAINT_TYPE = 'CONSTRAINT'

export function canBreakMirrorSelection(
  selectedIds: readonly SketchSolveSelectionId[],
  objects: readonly ApiObject[]
): boolean {
  return (
    selectedIds.length > 0 &&
    selectedIds.every((id) => {
      const object = typeof id === 'number' ? objects[id] : undefined
      return (
        object?.kind.type === 'Constraint' &&
        object.kind.constraint.type === 'Mirror'
      )
    })
  )
}

export function canBreakPatternSelection(
  selectedIds: readonly SketchSolveSelectionId[],
  objects: readonly ApiObject[]
): boolean {
  return (
    selectedIds.length > 0 &&
    selectedIds.every((id) => {
      const object = typeof id === 'number' ? objects[id] : undefined
      return (
        object?.kind.type === 'Constraint' &&
        object.kind.constraint.type === 'Pattern'
      )
    })
  )
}

export function getSelectedPattern(
  selectedIds: readonly SketchSolveSelectionId[],
  objects: readonly ApiObject[]
): { id: number; count: number } | undefined {
  if (selectedIds.length !== 1) return
  const id = selectedIds[0]
  const object = typeof id === 'number' ? objects[id] : undefined
  if (
    object?.kind.type === 'Constraint' &&
    object.kind.constraint.type === 'Pattern'
  ) {
    return {
      id: object.id,
      count: object.kind.constraint.input[0]?.length ?? 0,
    }
  }
}

export function isPointSegment(
  obj: ApiObject | undefined | null
): obj is PointSegment {
  return obj?.kind.type === 'Segment' && obj.kind.segment.type === 'Point'
}

export type PointSegment = ApiObject & {
  kind: { type: 'Segment'; segment: { type: 'Point' } }
}

export function pointToVec3(obj: PointSegment) {
  const position = obj.kind.segment.position
  return new Vector3(position.x.value, position.y.value, 0)
}

export function isLineSegment(
  obj: ApiObject | undefined | null
): obj is LineSegment {
  return obj?.kind.type === 'Segment' && obj.kind.segment.type === 'Line'
}

export type LineSegment = ApiObject & {
  kind: { type: 'Segment'; segment: { type: 'Line' } }
}

export function isOwnedLineSegment(
  obj: ApiObject | undefined | null
): obj is LineSegment & {
  kind: { type: 'Segment'; segment: { type: 'Line'; owner: number } }
} {
  return isLineSegment(obj) && obj.kind.segment.owner != null
}

export function isArcSegment(
  obj: ApiObject | undefined | null
): obj is ArcSegment {
  return obj?.kind.type === 'Segment' && obj.kind.segment.type === 'Arc'
}

export type ArcSegment = ApiObject & {
  kind: { type: 'Segment'; segment: { type: 'Arc' } }
}

export function isCircleSegment(
  obj: ApiObject | undefined | null
): obj is CircleSegment {
  return obj?.kind.type === 'Segment' && obj.kind.segment.type === 'Circle'
}

export type CircleSegment = ApiObject & {
  kind: { type: 'Segment'; segment: { type: 'Circle' } }
}

export function isControlPointSplineSegment(
  obj: ApiObject | undefined | null
): obj is ControlPointSplineSegment {
  return (
    obj?.kind.type === 'Segment' &&
    obj.kind.segment.type === 'ControlPointSpline'
  )
}

export type ControlPointSplineSegment = ApiObject & {
  kind: { type: 'Segment'; segment: { type: 'ControlPointSpline' } }
}

export function isArcLikeSegment(
  obj: ApiObject | undefined | null
): obj is ArcSegment | CircleSegment {
  return isArcSegment(obj) || isCircleSegment(obj)
}

export function isConstruction(obj: ApiObject | undefined | null): boolean {
  return (
    (isLineSegment(obj) ||
      isArcSegment(obj) ||
      isCircleSegment(obj) ||
      isControlPointSplineSegment(obj)) &&
    obj.kind.segment.construction === true
  )
}

export function getLinePointSegments(
  lineObj: ApiObject | undefined | null,
  objects: ApiObject[]
): [PointSegment, PointSegment] | null {
  if (!isLineSegment(lineObj)) {
    return null
  }

  const startObj = objects[lineObj.kind.segment.start]
  const endObj = objects[lineObj.kind.segment.end]
  if (!isPointSegment(startObj) || !isPointSegment(endObj)) {
    return null
  }

  return [startObj, endObj]
}

export function getLinePoints(
  lineObj: ApiObject | undefined | null,
  objects: ApiObject[]
) {
  const pointSegments = getLinePointSegments(lineObj, objects)
  if (!pointSegments) {
    return null
  }
  return [
    pointToCoords2d(pointSegments[0]),
    pointToCoords2d(pointSegments[1]),
  ] as const
}

/**
 * Returns the arc's defining points with start and end in counterclockwise
 * sweep order: sweeping CCW from the returned start to the returned end
 * traverses the arc. For a clockwise arc, this is the reverse of its declared
 * start and end.
 */
export function getArcPoints(
  arcObj: ApiObject | undefined | null,
  objects: ApiObject[]
) {
  if (isCircleSegment(arcObj)) {
    const startObj = objects[arcObj.kind.segment.start]
    const centerObj = objects[arcObj.kind.segment.center]
    if (
      !isPointSegment(startObj) ||
      arcObj.kind.segment.ctor.type !== 'Circle'
    ) {
      return null
    }

    const start = pointToCoords2d(startObj)
    const centerCoords = isPointSegment(centerObj)
      ? pointToCoords2d(centerObj)
      : null
    const centerX =
      centerCoords?.[0] ?? exprToNumber(arcObj.kind.segment.ctor.center.x)
    const centerY =
      centerCoords?.[1] ?? exprToNumber(arcObj.kind.segment.ctor.center.y)
    if (centerX === null || centerY === null) {
      return null
    }
    const center: Coords2d = [centerX, centerY]

    return {
      center,
      start,
      end: start,
      isCircle: true,
    }
  }

  if (!isArcSegment(arcObj)) {
    return null
  }

  const centerObj = objects[arcObj.kind.segment.center]
  const startObj = objects[arcObj.kind.segment.start]
  const endObj = objects[arcObj.kind.segment.end]
  if (
    !isPointSegment(centerObj) ||
    !isPointSegment(startObj) ||
    !isPointSegment(endObj)
  ) {
    return null
  }

  const isClockwise = arcObj.kind.segment.direction === 'cw'
  const declaredStart = pointToCoords2d(startObj)
  const declaredEnd = pointToCoords2d(endObj)

  return {
    center: pointToCoords2d(centerObj),
    start: isClockwise ? declaredEnd : declaredStart,
    end: isClockwise ? declaredStart : declaredEnd,
    isCircle: false,
  }
}

export function getControlPointSplinePoints(
  splineObj: ApiObject | undefined | null,
  objects: ApiObject[]
): Coords2d[] | null {
  if (!isControlPointSplineSegment(splineObj)) {
    return null
  }

  const points: Coords2d[] = []
  for (const controlId of splineObj.kind.segment.controls) {
    const pointObj = objects[controlId]
    if (!isPointSegment(pointObj)) {
      return null
    }
    points.push(pointToCoords2d(pointObj))
  }

  return points
}

function buildOpenUniformKnotVector(
  pointCount: number,
  degree: number
): number[] {
  const order = degree + 1
  const knotCount = pointCount + order
  const interiorCount = knotCount - 2 * order
  const knots = new Array<number>(knotCount)

  for (let index = 0; index < knotCount; index++) {
    if (index < order) {
      knots[index] = 0
    } else if (index >= knotCount - order) {
      knots[index] = 1
    } else {
      knots[index] = (index - degree) / (interiorCount + 1)
    }
  }

  return knots
}

function findKnotSpan(u: number, degree: number, knots: number[]): number {
  const pointCount = knots.length - degree - 1
  const lastSpan = pointCount - 1
  if (u >= knots[lastSpan + 1]) {
    return lastSpan
  }
  if (u <= knots[degree]) {
    return degree
  }

  let low = degree
  let high = lastSpan + 1
  let mid = Math.floor((low + high) / 2)
  while (u < knots[mid] || u >= knots[mid + 1]) {
    if (u < knots[mid]) {
      high = mid
    } else {
      low = mid
    }
    mid = Math.floor((low + high) / 2)
  }

  return mid
}

function deBoorPoint(
  points: Coords2d[],
  degree: number,
  knots: number[],
  u: number
): Coords2d {
  const span = findKnotSpan(u, degree, knots)
  const d = Array.from({ length: degree + 1 }, (_, offset) => {
    const point = points[span - degree + offset]
    return [point[0], point[1]] as Coords2d
  })

  for (let r = 1; r <= degree; r++) {
    for (let j = degree; j >= r; j--) {
      const knotIndex = span - degree + j
      const denom = knots[knotIndex + degree - r + 1] - knots[knotIndex]
      const alpha = denom === 0 ? 0 : (u - knots[knotIndex]) / denom
      d[j] = [
        (1 - alpha) * d[j - 1][0] + alpha * d[j][0],
        (1 - alpha) * d[j - 1][1] + alpha * d[j][1],
      ]
    }
  }

  return d[degree]
}

export function sampleControlPointSplinePoints(
  points: Coords2d[],
  degree: number,
  samplesPerSpan = 24
): Coords2d[] {
  if (points.length < 2) {
    return points
  }

  const effectiveDegree = Math.max(1, Math.min(degree, points.length - 1))
  if (effectiveDegree === 1) {
    return points
  }

  const knots = buildOpenUniformKnotVector(points.length, effectiveDegree)
  const spanCount = Math.max(1, points.length - effectiveDegree)
  const sampleCount = Math.max(spanCount * samplesPerSpan, 2)
  const result: Coords2d[] = []

  for (let index = 0; index <= sampleCount; index++) {
    const u = index === sampleCount ? 1 : index / sampleCount
    result.push(deBoorPoint(points, effectiveDegree, knots, u))
  }

  return result
}

// Returns the current signed angle between 2 lines in degrees, normalized to [0, 360]
function calculateCurrentAngleBetweenLines(
  line1: ApiObject,
  line2: ApiObject,
  objects: ApiObject[]
): number | null {
  const line1Points = getLinePoints(line1, objects)
  const line2Points = getLinePoints(line2, objects)
  if (!line1Points || !line2Points) {
    return null
  }

  const v1 = subVec(line1Points[1], line1Points[0])
  const v2 = subVec(line2Points[1], line2Points[0])
  const v1Length = length2d(v1)
  const v2Length = length2d(v2)
  if (v1Length === 0 || v2Length === 0) {
    return null
  }

  const angleRad = getSignedAngleBetweenVec(v1, v2)
  const angleDeg = (angleRad * 180) / Math.PI
  const normalizedDegrees = ((angleDeg % 360) + 360) % 360
  return roundOff(normalizedDegrees)
}

export function buildAngleConstraintInput(
  line1: ApiObject,
  line2: ApiObject,
  objects: ApiObject[]
) {
  if (!isLineSegment(line1) || !isLineSegment(line2)) {
    return null
  }

  const angle = calculateCurrentAngleBetweenLines(line1, line2, objects)
  if (angle === null) {
    return null
  }

  const shouldFlipLineOrder = angle > 180
  const constraintLines = shouldFlipLineOrder
    ? [line2.id, line1.id]
    : [line1.id, line2.id]
  const constraintAngle = shouldFlipLineOrder ? roundOff(360 - angle) : angle

  return {
    type: 'Angle' as const,
    lines: constraintLines,
    angle: { value: constraintAngle, units: 'Deg' as const },
    source: {
      expr: `${constraintAngle}deg`,
      is_literal: true as const,
    },
  }
}

export function buildTangentConstraintInput(
  selectedIds: number[],
  objects: ApiObject[]
) {
  if (selectedIds.length !== 2) {
    return null
  }

  const selectedObjects = selectedIds.map((id) => objects[id])
  const lineObj = selectedObjects.find(isLineSegment)
  const arcObjects = selectedObjects.filter(isArcLikeSegment)
  if (lineObj && arcObjects.length === 1) {
    // tangent(line, arc)
    const arcObj = arcObjects[0]
    return {
      type: 'Tangent' as const,
      input: [lineObj.id, arcObj.id] as [number, number],
    }
  }

  if (arcObjects.length === 2) {
    // tangent(arc, arc)
    return {
      type: 'Tangent' as const,
      input: [arcObjects[0].id, arcObjects[1].id] as [number, number],
    }
  }

  return null
}

type SymmetricConstraintInput = Extract<ApiConstraint, { type: 'Symmetric' }>

function buildSymmetricConstraintInputFromPair({
  input,
  axis,
}: {
  input: [number, number]
  axis: number
}): SymmetricConstraintInput {
  return {
    type: 'Symmetric',
    input,
    axis,
  }
}

export function buildSymmetricConstraintInput(
  selectedIds: number[],
  objects: ApiObject[]
) {
  if (selectedIds.length !== 3) {
    return null
  }

  const selectedObjects = selectedIds.map((id) => objects[id])
  if (selectedObjects.some((object) => !object)) {
    return null
  }

  const selectedLines = selectedObjects.filter(isLineSegment)
  const selectedPoints = selectedObjects.filter(isPointSegment)
  const selectedArcLikes = selectedObjects.filter(isArcLikeSegment)

  if (selectedPoints.length === 2 && selectedLines.length === 1) {
    return buildSymmetricConstraintInputFromPair({
      input: [selectedPoints[0].id, selectedPoints[1].id],
      axis: selectedLines[0].id,
    })
  }

  if (selectedArcLikes.length === 2 && selectedLines.length === 1) {
    return buildSymmetricConstraintInputFromPair({
      input: [selectedArcLikes[0].id, selectedArcLikes[1].id],
      axis: selectedLines[0].id,
    })
  }

  return null
}

export function buildSymmetricConstraintInputWithExplicitAxis({
  selectedIds,
  axisId,
  objects,
}: {
  selectedIds: number[]
  axisId: number
  objects: ApiObject[]
}) {
  const axis = objects[axisId]
  if (!isLineSegment(axis)) {
    return null
  }

  const selectedWithoutAxis = selectedIds
    .filter((id) => id !== axisId)
    .map((id) => objects[id])

  if (
    selectedWithoutAxis.length !== 2 ||
    selectedWithoutAxis.some((object) => !object)
  ) {
    return null
  }

  const selectedPoints = selectedWithoutAxis.filter(isPointSegment)
  if (selectedPoints.length === 2) {
    return buildSymmetricConstraintInputFromPair({
      input: [selectedPoints[0].id, selectedPoints[1].id],
      axis: axisId,
    })
  }

  const selectedArcLikes = selectedWithoutAxis.filter(isArcLikeSegment)
  if (selectedArcLikes.length === 2) {
    return buildSymmetricConstraintInputFromPair({
      input: [selectedArcLikes[0].id, selectedArcLikes[1].id],
      axis: axisId,
    })
  }

  const selectedLines = selectedWithoutAxis.filter(isLineSegment)
  if (selectedLines.length === 2) {
    // Current Symmetric tool policy: never infer the axis from a three-line
    // candidate set. The line the user explicitly clicks is the axis.
    //
    // If the team later wants to auto-pick an axis heuristically instead,
    // this is the single policy point to replace with logic such as:
    // - preferring a construction line
    // - picking the spatially middle line
    // - using first- or last-selected line ordering
    return buildSymmetricConstraintInputFromPair({
      input: [selectedLines[0].id, selectedLines[1].id],
      axis: axisId,
    })
  }

  return null
}

export type SymmetricToolSelectionStep = 'select-pair' | 'select-axis'

export function getSymmetricToolSelectionStep(
  selectedIds: number[],
  objects: ApiObject[]
): SymmetricToolSelectionStep | null {
  if (selectedIds.length <= 1) {
    return 'select-pair'
  }

  const selectedObjects = selectedIds.map((id) => objects[id])
  if (selectedObjects.some((object) => !object)) {
    return null
  }

  const selectedLines = selectedObjects.filter(isLineSegment)
  const selectedPoints = selectedObjects.filter(isPointSegment)
  const selectedArcLikes = selectedObjects.filter(isArcLikeSegment)

  if (
    selectedIds.length === 2 &&
    (selectedPoints.length === 2 ||
      selectedArcLikes.length === 2 ||
      selectedLines.length === 2)
  ) {
    return 'select-axis'
  }

  if (
    selectedIds.length === 3 &&
    ((selectedPoints.length === 2 && selectedLines.length === 1) ||
      (selectedArcLikes.length === 2 && selectedLines.length === 1) ||
      selectedLines.length === 3)
  ) {
    return 'select-axis'
  }

  return null
}

type EqualLengthConstraintInput =
  | Extract<ApiConstraint, { type: 'LinesEqualLength' }>
  | Extract<ApiConstraint, { type: 'EqualRadius' }>

type ArcSizeDimensionConstraintInput =
  | Extract<ApiConstraint, { type: 'Radius' }>
  | Extract<ApiConstraint, { type: 'Diameter' }>

type ArcSizeDimensionUnit = Extract<
  ApiConstraint,
  { type: 'Radius' }
>['radius']['units']

export function buildCircularSizeDimensionConstraintInput({
  segment,
  radius,
  units,
}: {
  segment: ApiObject | undefined
  radius: number
  units: ArcSizeDimensionUnit
}): ArcSizeDimensionConstraintInput | null {
  if (isArcSegment(segment)) {
    const source = {
      expr: radius.toString(),
      is_literal: true,
    }

    return {
      type: 'Radius',
      radius: { value: radius, units },
      arc: segment.id,
      source,
    }
  }

  if (isCircleSegment(segment)) {
    const diameter = roundOff(radius * 2)
    const source = {
      expr: diameter.toString(),
      is_literal: true,
    }

    return {
      type: 'Diameter',
      diameter: { value: diameter, units },
      arc: segment.id,
      source,
    }
  }

  return null
}

export function buildEqualLengthConstraintInput(
  selectedIds: number[],
  objects: ApiObject[]
): EqualLengthConstraintInput | null {
  if (selectedIds.length < 2) {
    return null
  }

  const selectedObjects = selectedIds.map((id) => objects[id])

  if (selectedObjects.every(isLineSegment)) {
    return {
      type: 'LinesEqualLength',
      lines: selectedIds,
    }
  }

  if (selectedObjects.every(isArcLikeSegment)) {
    return {
      type: 'EqualRadius',
      input: selectedIds,
    }
  }

  return null
}

export function buildFixedConstraintInput(
  selectedIds: number[],
  objects: ApiObject[]
): FixedPoint[] | null {
  if (selectedIds.length === 0) {
    return null
  }

  const fixedPoints: FixedPoint[] = []
  for (const id of selectedIds) {
    const point = objects[id]
    if (!isPointSegment(point)) {
      return null
    }

    fixedPoints.push({
      point: point.id,
      position: point.kind.segment.position,
    })
  }

  return fixedPoints
}

type DistanceConstraintTypes =
  | 'Distance'
  | 'HorizontalDistance'
  | 'VerticalDistance'
type AxisConstraintTypes = 'Horizontal' | 'Vertical'

export type ConstraintObject = ApiObject & {
  kind: { type: 'Constraint' }
}

export type AxisConstraintObject = ApiObject & {
  kind: { type: 'Constraint'; constraint: { type: AxisConstraintTypes } }
}

/**
 * Utility to filter a scene graph to a typed array of
 * Constraint ApiObjects.
 */
export function isConstraint<C extends ApiConstraint['type']>(
  obj: ApiObject | undefined,
  targetType?: C
): obj is ConstraintObject &
  (C extends undefined
    ? object
    : {
        kind: { constraint: { type: C } }
      }) {
  return (
    obj?.kind.type === 'Constraint' &&
    (targetType ? obj.kind.constraint.type === targetType : true)
  )
}

export type DistanceConstraint = ApiObject & {
  kind: { type: 'Constraint'; constraint: { type: DistanceConstraintTypes } }
}

export function isDistanceConstraint(
  obj: ApiObject
): obj is DistanceConstraint {
  return (
    obj.kind.type === 'Constraint' &&
    (obj.kind.constraint.type === 'Distance' ||
      obj.kind.constraint.type === 'HorizontalDistance' ||
      obj.kind.constraint.type === 'VerticalDistance')
  )
}

export type RadiusConstraint = ApiObject & {
  kind: { type: 'Constraint'; constraint: { type: 'Radius' } }
}

export type DiameterConstraint = ApiObject & {
  kind: { type: 'Constraint'; constraint: { type: 'Diameter' } }
}

export type AngleConstraint = ApiObject & {
  kind: { type: 'Constraint'; constraint: { type: 'Angle' } }
}

export type CoincidentConstraint = ApiObject & {
  kind: { type: 'Constraint'; constraint: { type: 'Coincident' } }
}

export function isConstraintSegmentId(
  segment: ConstraintSegment
): segment is number {
  return typeof segment === 'number'
}

export const isCoincidentSegmentId = isConstraintSegmentId

export function getCoincidentSegmentIds(
  coincident: Pick<Coincident, 'segments'>
): number[] {
  return coincident.segments.filter(isConstraintSegmentId)
}

export function coincidentContainsSegment(
  coincident: Pick<Coincident, 'segments'>,
  segmentId: number
) {
  return getCoincidentSegmentIds(coincident).includes(segmentId)
}

type AxisConstraint = Extract<ApiConstraint, { type: AxisConstraintTypes }>

export function getAxisConstraintPoints(
  constraint: AxisConstraint
): ConstraintSegment[] | null {
  const direct = constraint as Partial<{ points: ConstraintSegment[] }>
  if (isArray(direct.points)) {
    return direct.points
  }

  const nested = constraint as Partial<{
    Points: { points: ConstraintSegment[] }
  }>
  return isArray(nested.Points?.points) ? nested.Points.points : null
}

export function getAxisConstraintPointIds(
  constraint: AxisConstraint
): number[] {
  return (getAxisConstraintPoints(constraint) ?? []).filter(
    isConstraintSegmentId
  )
}

export function getAxisConstraintLineId(constraint: AxisConstraint) {
  const direct = constraint as Partial<{ line: number }>
  if (typeof direct.line === 'number') {
    return direct.line
  }

  const nested = constraint as Partial<{
    Line: { line_id: number }
  }>
  return typeof nested.Line?.line_id === 'number' ? nested.Line.line_id : null
}

export function axisConstraintIncludesOrigin(constraint: AxisConstraint) {
  return (getAxisConstraintPoints(constraint) ?? []).includes('ORIGIN')
}

export function isRadiusConstraint(obj: ApiObject): obj is RadiusConstraint {
  return isConstraint(obj) && obj.kind.constraint.type === 'Radius'
}

export function isDiameterConstraint(
  obj: ApiObject
): obj is DiameterConstraint {
  return isConstraint(obj) && obj.kind.constraint.type === 'Diameter'
}

export function isAngleConstraint(obj: ApiObject): obj is AngleConstraint {
  return isConstraint(obj) && obj.kind.constraint.type === 'Angle'
}

export function isConstraintWithSource(obj: ApiObject) {
  return (
    isDistanceConstraint(obj) ||
    isRadiusConstraint(obj) ||
    isDiameterConstraint(obj) ||
    isAngleConstraint(obj)
  )
}

export function calculateDimensionLabelScreenPosition(
  constraintId: number,
  modelingState: StateFrom<typeof modelingMachine>,
  sceneInfra: SceneInfra
): [number, number] | undefined {
  const constraintObject = getConstraintObject(constraintId, modelingState)
  if (!constraintObject) {
    console.warn(`Constraint object not found`)
    return
  }

  const sketchSolveGroup = sceneInfra.scene.getObjectByName('sketchSolveGroup')
  const constraintGroup = sketchSolveGroup?.getObjectByName(
    constraintId.toString()
  )
  if (!constraintGroup) {
    console.warn(`Constraint group ${constraintId} not found in scene`)
    return
  }
  const label = constraintGroup.children.find(isSpriteLabel)
  if (!label) {
    console.warn(`Label not found in constraint group ${constraintId}`)
    return
  }

  const worldPosition = new Vector3()
  label.getWorldPosition(worldPosition)
  const screenPosition = worldPosition
    .clone()
    .project(sceneInfra.camControls.camera)

  const x =
    (screenPosition.x * 0.5 + 0.5) * sceneInfra.renderer.domElement.clientWidth
  const y =
    (-screenPosition.y * 0.5 + 0.5) *
    sceneInfra.renderer.domElement.clientHeight

  return [x, y]
}

export function getConstraintObject(
  constraintId: number,
  modelingState: StateFrom<typeof modelingMachine>
): ApiObject | undefined {
  const snapshot = getSketchSolveSnapshot(modelingState)
  const objects =
    snapshot?.context?.sketchExecOutcome?.sceneGraphDelta.new_graph.objects ||
    []

  const constraintObject = objects[constraintId]
  return constraintObject
}

export function getSketchSolveSnapshot(
  modelingState: StateFrom<typeof modelingMachine>
): SnapshotFrom<typeof sketchSolveMachine> | undefined {
  return modelingState.children.sketchSolveMachine?.getSnapshot() as
    | SnapshotFrom<typeof sketchSolveMachine>
    | undefined
}

export function getSelectedTangentConstraintInput(
  modelingState: StateFrom<typeof modelingMachine>
) {
  const snapshot = getSketchSolveSnapshot(modelingState)
  const selectedIds = snapshot?.context.selectedIds || []
  const objects =
    snapshot?.context.sketchExecOutcome?.sceneGraphDelta.new_graph.objects || []

  return buildTangentConstraintInput(
    getObjectSelectionIds(selectedIds),
    objects
  )
}

export function getSelectedSymmetricConstraintInput(
  modelingState: StateFrom<typeof modelingMachine>
) {
  const snapshot = getSketchSolveSnapshot(modelingState)
  const selectedIds = snapshot?.context.selectedIds || []
  const objects =
    snapshot?.context.sketchExecOutcome?.sceneGraphDelta.new_graph.objects || []

  return buildSymmetricConstraintInput(
    getObjectSelectionIds(selectedIds),
    objects
  )
}

export function getSelectedEqualLengthConstraintInput(
  modelingState: StateFrom<typeof modelingMachine>
) {
  const snapshot = getSketchSolveSnapshot(modelingState)
  const selectedIds = snapshot?.context.selectedIds || []
  const objects =
    snapshot?.context.sketchExecOutcome?.sceneGraphDelta.new_graph.objects || []

  return buildEqualLengthConstraintInput(
    getObjectSelectionIds(selectedIds),
    objects
  )
}

export function getSelectedFixedConstraintInput(
  modelingState: StateFrom<typeof modelingMachine>
) {
  const snapshot = getSketchSolveSnapshot(modelingState)
  const selectedIds = snapshot?.context.selectedIds || []
  const objects =
    snapshot?.context.sketchExecOutcome?.sceneGraphDelta.new_graph.objects || []

  return buildFixedConstraintInput(getObjectSelectionIds(selectedIds), objects)
}

export type SpriteLabel = Sprite & {
  userData: {
    type: typeof DISTANCE_CONSTRAINT_LABEL
    dimensionLabel: string
    constraintColor: number
    showFnIcon: boolean
    textWidthPx?: number
  }
  material: SpriteMaterial & {
    map: Texture<HTMLCanvasElement>
  }
}

export function isSpriteLabel(child: Object3D): child is SpriteLabel {
  return (
    child instanceof Sprite && child.userData.type === DISTANCE_CONSTRAINT_LABEL
  )
}

export function pointToCoords2d(point: PointSegment): Coords2d {
  return [
    point.kind.segment.position.x.value,
    point.kind.segment.position.y.value,
  ]
}

export function exprToNumber(expr: Expr): number | null {
  return expr.type === 'Number' || expr.type === 'Var' ? expr.value : null
}

function getPointRoleIds(object: ApiObject | undefined): number[] {
  if (object?.kind.type !== 'Segment') return []
  const segment = object.kind.segment
  switch (segment.type) {
    case 'Point':
      return [object.id]
    case 'Line':
      return [segment.start, segment.end]
    case 'Arc':
      return [segment.start, segment.end, segment.center]
    case 'Circle':
      return [segment.start, segment.center]
    case 'ControlPointSpline':
      return segment.controls
  }
}

function getPatternCoincidentCluster(
  pointId: number,
  objects: ApiObject[],
  inputs: number[][][]
): number[] {
  const parents = new Map<number, number>()
  const root = (id: number): number => {
    const parent = parents.get(id)
    if (parent === undefined) return id
    const result = root(parent)
    parents.set(id, result)
    return result
  }
  const join = (a: number, b: number): boolean => {
    const first = root(a),
      second = root(b)
    if (first === second) return false
    parents.set(second, first)
    return true
  }
  for (const object of objects) {
    if (!isConstraint(object, 'Coincident')) continue
    const points = getCoincidentSegmentIds(object.kind.constraint).filter(
      (id) => isPointSegment(objects[id])
    )
    for (const point of points.slice(1)) join(points[0], point)
  }
  const instances: Array<Array<[number, number]>> = []
  for (const input of inputs) {
    for (let instance = 1; instance < (input[0]?.length ?? 0); instance++) {
      const pairs: Array<[number, number]> = []
      for (const row of input) {
        const source = objects[row[0]],
          copy = objects[row[instance]]
        if (
          source?.kind.type !== 'Segment' ||
          copy?.kind.type !== 'Segment' ||
          source.kind.segment.type !== copy.kind.segment.type
        )
          continue
        const originalPoints = getPointRoleIds(source),
          copiedPoints = getPointRoleIds(copy)
        if (
          originalPoints.length !== copiedPoints.length ||
          [...originalPoints, ...copiedPoints].some(
            (id) => !isPointSegment(objects[id])
          )
        )
          continue
        originalPoints.forEach((id, index) =>
          pairs.push([id, copiedPoints[index]])
        )
      }
      instances.push(pairs)
    }
  }
  let changed = true
  while (changed) {
    changed = false
    for (const instance of instances) {
      const copies = new Map<number, number>()
      for (const [source, copy] of instance) {
        const sourceRoot = root(source),
          first = copies.get(sourceRoot)
        if (first === undefined) copies.set(sourceRoot, copy)
        else changed = join(first, copy) || changed
      }
    }
  }
  const target = root(pointId)
  return [
    pointId,
    ...objects
      .filter(
        (object) =>
          isPointSegment(object) &&
          object.id !== pointId &&
          root(object.id) === target
      )
      .map((object) => object.id),
  ]
}

/**
 * Returns all points that are in the same coincident constraint as the given point,
 * or points that are in a coincident constraint with those point transitively.
 * Eg. coincident constraints:
 * [1, 2], [2, 3], [3, 5]
 * for param: 1 it will return: 1, 2, 3, 5
 *
 * Result includes the given point as well.
 */
export function getCoincidentCluster(
  pointId: number,
  objects: ApiObject[]
): number[] {
  const patterns = objects.flatMap((object) =>
    isConstraint(object, 'Pattern') ? [object.kind.constraint.input] : []
  )
  if (patterns.length && isPointSegment(objects[pointId]))
    return getPatternCoincidentCluster(pointId, objects, patterns)
  const connectedPointIds = new Set<number>([pointId])
  const pendingPointIds = [pointId]

  while (pendingPointIds.length > 0) {
    const currentPointId = pendingPointIds.pop()
    if (currentPointId === undefined) {
      continue
    }

    const coincidentPointIds = objects
      .filter(
        (obj): obj is CoincidentConstraint =>
          isConstraint(obj, 'Coincident') &&
          coincidentContainsSegment(obj.kind.constraint, currentPointId)
      )
      .flatMap((obj) => getCoincidentSegmentIds(obj.kind.constraint))

    coincidentPointIds.forEach((coincidentPointId) => {
      if (
        !connectedPointIds.has(coincidentPointId) &&
        isPointSegment(objects[coincidentPointId])
      ) {
        connectedPointIds.add(coincidentPointId)
        pendingPointIds.push(coincidentPointId)
      }
    })
  }

  return [...connectedPointIds]
}
