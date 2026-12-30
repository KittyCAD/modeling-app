import type {
  ApiConstraint,
  ApiObject,
  ConstraintSegment,
  SceneGraphDelta,
  SourceDelta,
} from '@rust/kcl-lib/bindings/FrontendApi'
import type { NumericSuffix } from '@rust/kcl-lib/bindings/NumericSuffix'
import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import type { KclManager } from '@src/lang/KclManager'
import type { Coords2d } from '@src/lang/util'
import { baseUnitToNumericSuffix } from '@src/lang/wasm'
import { SKETCH_FILE_VERSION } from '@src/lib/constants'
import type RustContext from '@src/lib/rustContext'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import { toastToolbar } from '@src/lib/toolbarToast'
import { roundOff } from '@src/lib/utils'
import {
  distancePointToLine2d,
  dot2d,
  getCcwSweep,
  getLineIntersection,
  length2d,
  linesAreParallel,
  normalizeVec,
  scaleVec,
  subVec,
} from '@src/lib/utils2d'
import {
  buildCircularSizeDimensionConstraintInput,
  findMatchingDimensionConstraint,
  getArcPoints,
  getLinePoints,
  isArcSegment,
  isCircleSegment,
  isLineSegment,
  isPointSegment,
} from '@src/machines/sketchSolve/constraints/constraintUtils'
import { getCurrentSketchObjectsById } from '@src/machines/sketchSolve/sceneGraphUtils'
import { toastSketchSolveError } from '@src/machines/sketchSolve/sketchSolveErrors'
import type { SketchSolveMachineEvent } from '@src/machines/sketchSolve/sketchSolveImpl'
import {
  ORIGIN_TARGET,
  type SelectionCoordinates,
  type SketchSolveSelectionId,
} from '@src/machines/sketchSolve/sketchSolveSelection'
import {
  getSnappingCandidates,
  type SnappingCandidate,
} from '@src/machines/sketchSolve/snapping'
import type { BaseToolEvent } from '@src/machines/sketchSolve/tools/sharedToolTypes'
import { fromPromise, setup } from 'xstate'

type DimensionToolContext = {
  sceneInfra: SceneInfra
  rustContext: RustContext
  kclManager: KclManager
  sketchId: number
  initialSelectionIds: SketchSolveSelectionId[]
  initialSelectionCoordinates: SelectionCoordinates
  initialObjects: ApiObject[]
  getCurrentObjects?: () => ApiObject[]
  keepSelection: boolean
  runtime: DraftRuntime
}

type DimensionToolInput = {
  sceneInfra: SceneInfra
  rustContext: RustContext
  kclManager: KclManager
  sketchId: number
  initialSelectionIds?: SketchSolveSelectionId[]
  initialSelectionCoordinates?: SelectionCoordinates
  initialObjects?: ApiObject[]
  getCurrentObjects?: () => ApiObject[]
  sceneGraphDelta?: SceneGraphDelta
  keepSelection?: boolean
}

type DimensionToolEvent =
  | BaseToolEvent
  | { type: 'invalidate' }
  | {
      type: 'done'
    }

type ParentSketchSolveSender = {
  _parent?: { send: (event: SketchSolveMachineEvent) => void }
}

type DimensionToolSelf = ParentSketchSolveSender & {
  send: (event: DimensionToolEvent) => void
}

export type LineSelection = {
  type: 'line'
  id: number
  clickPoint: Coords2d
}

export type PointSelection = {
  type: 'point'
  id: SketchSolveSelectionId
  point: Coords2d
}

type CircularSelection = {
  type: 'arc' | 'circle'
  id: number
  clickPoint: Coords2d
}

type DimensionSelection = LineSelection | PointSelection | CircularSelection

type DimensionSnapCandidate = Omit<SnappingCandidate, 'target'> & {
  target:
    | { type: 'line' | 'point' | 'arc' | 'circle'; id: number }
    | { type: typeof ORIGIN_TARGET }
}

function isDimensionToolCandidate(
  candidate: SnappingCandidate
): candidate is DimensionSnapCandidate {
  return (
    candidate.target.type === 'line' ||
    candidate.target.type === 'point' ||
    candidate.target.type === 'arc' ||
    candidate.target.type === 'circle' ||
    candidate.target.type === ORIGIN_TARGET
  )
}

export type AngleSector = 1 | 2 | 3 | 4

export type DimensionAngleDraftContext = {
  line0Id: number
  line1Id: number
  line0Direction: Coords2d
  line1Direction: Coords2d
  vertex: Coords2d
  baseSelection: DimensionAngleSelection
}

type DimensionAngleDirections = {
  line0Direction: Coords2d
  line1Direction: Coords2d
}

type DimensionAngleSelection = {
  sector: AngleSector
  inverse: boolean
}

export type DimensionDistanceDraftContext =
  | {
      kind: 'pointPoint'
      point0: PointSelection
      point1: PointSelection
    }
  | {
      kind: 'pointLine'
      point: PointSelection
      line: LineSelection
      distance: number
    }
  | {
      kind: 'lineLine'
      line0: LineSelection
      line1: LineSelection
      distance: number
    }

type DimensionDraftContext =
  | { type: 'angle'; angle: DimensionAngleDraftContext }
  | { type: 'distance'; distance: DimensionDistanceDraftContext }

type DraftRuntime = {
  firstSelection: DimensionSelection | null
  secondSelection: DimensionSelection | null
  draftContext: DimensionDraftContext | null
  draftConstraintId: number | null
  lastDraftKey: string | null
  previewWork: Promise<void> | null
  commitWork: Promise<void> | null
  queuedMousePoint: Coords2d | null
  matchingConstraintId: number | null
  pointerOnPlane: boolean
  // Used by async api calls in case tool got deactivated since
  active: boolean
  cancelled: boolean
  invalidated: boolean
}

type ApiAngleConstraint = Extract<ApiConstraint, { type: 'Angle' }>
type ApiDistanceConstraint = Extract<
  ApiConstraint,
  { type: 'Distance' | 'HorizontalDistance' | 'VerticalDistance' }
>
type ApiDimensionConstraint = ApiAngleConstraint | ApiDistanceConstraint
export type DimensionDistanceType = ApiDistanceConstraint['type']

const ANGLE_SECTORS = [1, 2, 3, 4] as const satisfies readonly AngleSector[]
const DIMENSION_PLACEMENT_PROMPT_TOAST_ID = 'dimension-tool-placement-prompt'
const DIMENSION_ALREADY_EXISTS_TOAST_ID = 'dimension-tool-already-exists'

function getDefaultLengthUnit(kclManager: KclManager): NumericSuffix {
  return baseUnitToNumericSuffix(
    kclManager.fileSettings.defaultLengthUnit ?? 'mm'
  )
}

function getDimensionObjects(context: DimensionToolContext) {
  return context.getCurrentObjects?.() ?? context.initialObjects
}

function sendParent(
  self: ParentSketchSolveSender,
  event: SketchSolveMachineEvent
) {
  self._parent?.send(event)
}

function createRuntime(): DraftRuntime {
  return {
    firstSelection: null,
    secondSelection: null,
    draftContext: null,
    draftConstraintId: null,
    lastDraftKey: null,
    previewWork: null,
    commitWork: null,
    queuedMousePoint: null,
    matchingConstraintId: null,
    pointerOnPlane: false,
    active: true,
    cancelled: false,
    invalidated: false,
  }
}

function deactivateRuntime(runtime: DraftRuntime) {
  runtime.active = false
  runtime.queuedMousePoint = null
}

function isClickedRayDirectionForward(
  linePoints: readonly [Coords2d, Coords2d],
  vertex: Coords2d,
  clickPoint: Coords2d
): boolean {
  const lineDirection = normalizeVec(subVec(linePoints[1], linePoints[0]))
  const clickDirection = subVec(clickPoint, vertex)
  return dot2d(clickDirection, lineDirection) >= 0
}

// Given which side of line0 and line1 the user clicked, which semantic sector is that?
export function getBaseAngleSector(
  line0RayDirectionIsForward: boolean,
  line1RayDirectionIsForward: boolean
): AngleSector {
  if (line0RayDirectionIsForward && line1RayDirectionIsForward) {
    return 1
  }
  if (!line0RayDirectionIsForward && line1RayDirectionIsForward) {
    return 2
  }
  if (!line0RayDirectionIsForward && !line1RayDirectionIsForward) {
    return 3
  }
  return 4
}

// Given a sector number, what are the ordered start/end rays used to measure the angle?
export function getAngleSectorRays(
  angleContext: DimensionAngleDirections,
  sector: AngleSector
): [Coords2d, Coords2d] {
  switch (sector) {
    case 1:
      return [angleContext.line0Direction, angleContext.line1Direction]
    case 2:
      return [
        angleContext.line1Direction,
        scaleVec(angleContext.line0Direction, -1),
      ]
    case 3:
      return [
        scaleVec(angleContext.line0Direction, -1),
        scaleVec(angleContext.line1Direction, -1),
      ]
    case 4:
      return [
        scaleVec(angleContext.line1Direction, -1),
        angleContext.line0Direction,
      ]
  }
}

function getDimensionAngleContext(
  firstSelection: LineSelection,
  secondSelection: LineSelection,
  objects: ApiObject[]
): DimensionAngleDraftContext | null {
  const line0 = objects[firstSelection.id]
  const line1 = objects[secondSelection.id]
  const line0Points = getLinePoints(line0, objects)
  const line1Points = getLinePoints(line1, objects)
  if (!line0Points || !line1Points) {
    return null
  }

  const line0Vector = subVec(line0Points[1], line0Points[0])
  const line1Vector = subVec(line1Points[1], line1Points[0])
  if (length2d(line0Vector) === 0 || length2d(line1Vector) === 0) {
    return null
  }

  const vertex = getLineIntersection(line0Points, line1Points)
  if (!vertex) {
    return null
  }

  const line0RayDirectionIsForward = isClickedRayDirectionForward(
    line0Points,
    vertex,
    firstSelection.clickPoint
  )
  const line1RayDirectionIsForward = isClickedRayDirectionForward(
    line1Points,
    vertex,
    secondSelection.clickPoint
  )

  const angleContextBase = {
    line0Id: firstSelection.id,
    line1Id: secondSelection.id,
    line0Direction: normalizeVec(line0Vector),
    line1Direction: normalizeVec(line1Vector),
    vertex,
  }
  return {
    ...angleContextBase,
    baseSelection: getVisibleAngleSelection(
      angleContextBase,
      getBaseAngleSector(line0RayDirectionIsForward, line1RayDirectionIsForward)
    ),
  }
}

function getFarthestLinePointFromVertex(
  linePoints: readonly [Coords2d, Coords2d],
  vertex: Coords2d
): Coords2d {
  return length2d(subVec(linePoints[1], vertex)) >=
    length2d(subVec(linePoints[0], vertex))
    ? linePoints[1]
    : linePoints[0]
}

function getInitialAngleLineSelections(
  selectionIds: readonly SketchSolveSelectionId[],
  selectionCoordinates: SelectionCoordinates,
  objects: ApiObject[]
): [LineSelection, LineSelection] | null {
  const lineIds = selectionIds.filter(
    (id): id is number => typeof id === 'number'
  )
  if (lineIds.length !== 2) {
    return null
  }

  const line0Points = getLinePoints(objects[lineIds[0]], objects)
  const line1Points = getLinePoints(objects[lineIds[1]], objects)
  if (!line0Points || !line1Points) {
    return null
  }

  const vertex = getLineIntersection(line0Points, line1Points)
  if (!vertex) {
    return null
  }

  return [
    {
      type: 'line',
      id: lineIds[0],
      clickPoint:
        selectionCoordinates[lineIds[0]] ??
        getFarthestLinePointFromVertex(line0Points, vertex),
    },
    {
      type: 'line',
      id: lineIds[1],
      clickPoint:
        selectionCoordinates[lineIds[1]] ??
        getFarthestLinePointFromVertex(line1Points, vertex),
    },
  ]
}

function pointSelectionFromObject(object: ApiObject | undefined) {
  if (!isPointSegment(object)) {
    return null
  }

  return {
    type: 'point' as const,
    id: object.id,
    point: [
      object.kind.segment.position.x.value,
      object.kind.segment.position.y.value,
    ] as Coords2d,
  }
}

function getLineLengthDraftContext(
  selection: LineSelection,
  objects: ApiObject[]
): DimensionDraftContext | null {
  const line = objects[selection.id]
  if (!isLineSegment(line)) {
    return null
  }

  const point0 = pointSelectionFromObject(objects[line.kind.segment.start])
  const point1 = pointSelectionFromObject(objects[line.kind.segment.end])
  if (!point0 || !point1) {
    return null
  }

  return {
    type: 'distance',
    distance: { kind: 'pointPoint', point0, point1 },
  }
}

function getCircularSizeDimensionConstraint(
  selection: CircularSelection,
  objects: ApiObject[],
  units: NumericSuffix
) {
  const segment = objects[selection.id]
  const arcPoints = getArcPoints(segment, objects)
  if (!arcPoints || (!isArcSegment(segment) && !isCircleSegment(segment))) {
    return null
  }

  return buildCircularSizeDimensionConstraintInput({
    segment,
    radius: roundOff(length2d(subVec(arcPoints.start, arcPoints.center))),
    units,
  })
}

function getInitialDistanceSelections(
  selectionIds: readonly SketchSolveSelectionId[],
  selectionCoordinates: SelectionCoordinates,
  objects: ApiObject[]
): [DimensionSelection, DimensionSelection] | null {
  if (selectionIds.length !== 2) {
    return null
  }

  const firstId = selectionIds[0]
  const secondId = selectionIds[1]

  const selectionFromId = (
    id: SketchSolveSelectionId
  ): DimensionSelection | null => {
    if (id === ORIGIN_TARGET) {
      return { type: 'point', id, point: [0, 0] }
    }

    const point = pointSelectionFromObject(objects[id])
    if (point) {
      return point
    }

    const linePoints = getLinePoints(objects[id], objects)
    if (!linePoints) {
      return null
    }

    return {
      type: 'line',
      id,
      clickPoint: selectionCoordinates[id] ?? linePoints[0],
    }
  }

  const first = selectionFromId(firstId)
  const second = selectionFromId(secondId)
  if (!first || !second) {
    return null
  }

  return [first, second]
}

function getVisibleAngleSelection(
  angleContext: DimensionAngleDirections,
  sector: AngleSector
): DimensionAngleSelection {
  const [start, end] = getAngleSectorRays(angleContext, sector)
  return {
    sector,
    inverse: getCcwSweep(start, end) > Math.PI,
  }
}

function getVisibleAngleSectorRays(
  angleContext: DimensionAngleDirections,
  selection: DimensionAngleSelection
): [Coords2d, Coords2d] {
  const [start, end] = getAngleSectorRays(angleContext, selection.sector)
  return selection.inverse ? [end, start] : [start, end]
}

function getHoveredAngleSelection(
  mousePoint: Coords2d,
  angleContext: DimensionAngleDraftContext
): DimensionAngleSelection {
  const mouseDirection = subVec(mousePoint, angleContext.vertex)
  if (length2d(mouseDirection) === 0) {
    return angleContext.baseSelection
  }

  return (
    ANGLE_SECTORS.map((sector) =>
      getVisibleAngleSelection(angleContext, sector)
    ).find((selection) => {
      const [start, end] = getVisibleAngleSectorRays(angleContext, selection)
      const isDirectionInSector =
        getCcwSweep(start, mouseDirection) <= getCcwSweep(start, end) + 1e-9

      return isDirectionInSector
    }) ?? angleContext.baseSelection
  )
}

function invertAngleSelection(
  selection: DimensionAngleSelection
): DimensionAngleSelection {
  return {
    sector: selection.sector,
    inverse: !selection.inverse,
  }
}

export function getDimensionAngleSelection(
  mousePoint: Coords2d,
  angleContext: DimensionAngleDraftContext
): DimensionAngleSelection {
  const hoveredSelection = getHoveredAngleSelection(mousePoint, angleContext)
  const oppositeBaseSector = ((angleContext.baseSelection.sector + 1) % 4) + 1

  if (hoveredSelection.sector === oppositeBaseSector) {
    return invertAngleSelection(angleContext.baseSelection)
  }

  return hoveredSelection
}

function getDimensionAngleDegrees(
  angleContext: DimensionAngleDraftContext,
  selection: DimensionAngleSelection
) {
  let [start, end] = getAngleSectorRays(angleContext, selection.sector)
  if (selection.inverse) {
    ;[start, end] = [end, start]
  }

  return roundOff((getCcwSweep(start, end) * 180) / Math.PI)
}

function toNumber(value: number, units: NumericSuffix) {
  return {
    value: roundOff(value),
    units,
  }
}

function toConstraintSegment(id: SketchSolveSelectionId): ConstraintSegment {
  return id === ORIGIN_TARGET ? 'ORIGIN' : id
}

export function buildDimensionAngleConstraint(
  angleContext: DimensionAngleDraftContext,
  mousePoint: Coords2d,
  units: NumericSuffix
): ApiAngleConstraint {
  const selection = getDimensionAngleSelection(mousePoint, angleContext)
  const angle = getDimensionAngleDegrees(angleContext, selection)

  return {
    type: 'Angle',
    lines: [angleContext.line0Id, angleContext.line1Id],
    angle: { value: angle, units: 'Deg' },
    sector: selection.sector,
    inverse: selection.inverse,
    labelPosition: {
      x: toNumber(mousePoint[0], units),
      y: toNumber(mousePoint[1], units),
    },
    source: {
      expr: `${angle}deg`,
      is_literal: true,
    },
  }
}

function isBetween(value: number, first: number, second: number) {
  return value >= Math.min(first, second) && value <= Math.max(first, second)
}

export function getDimensionDistanceType(
  mousePoint: Coords2d,
  distanceContext: DimensionDistanceDraftContext
): DimensionDistanceType {
  // HorizontalDistance and VerticalDistance apply only to point pairs.
  // Use Distance for point-line and line-line dimensions.
  if (
    distanceContext.kind === 'pointLine' ||
    distanceContext.kind === 'lineLine'
  ) {
    return 'Distance'
  }

  const point0 = distanceContext.point0.point
  const point1 = distanceContext.point1.point
  const betweenPointsX = isBetween(mousePoint[0], point0[0], point1[0])
  const betweenPointsY = isBetween(mousePoint[1], point0[1], point1[1])

  // Above or below both points, the label selects their horizontal separation.
  if (betweenPointsX && !betweenPointsY) {
    return 'HorizontalDistance'
  }
  // Left or right of both points, the label selects their vertical separation.
  if (betweenPointsY && !betweenPointsX) {
    return 'VerticalDistance'
  }
  // Inside their bounding box or in a diagonal corner, use absolute distance.
  return 'Distance'
}

export function buildDimensionDistanceConstraint(
  distanceContext: DimensionDistanceDraftContext,
  mousePoint: Coords2d,
  units: NumericSuffix
): ApiDistanceConstraint {
  const type = getDimensionDistanceType(mousePoint, distanceContext)
  let distance: number
  let constraintSegments: [ConstraintSegment, ConstraintSegment]
  if (distanceContext.kind === 'pointLine') {
    distance = roundOff(distanceContext.distance)
    constraintSegments = [
      toConstraintSegment(distanceContext.point.id),
      distanceContext.line.id,
    ]
  } else if (distanceContext.kind === 'lineLine') {
    distance = roundOff(distanceContext.distance)
    constraintSegments = [distanceContext.line0.id, distanceContext.line1.id]
  } else {
    const delta = subVec(
      distanceContext.point1.point,
      distanceContext.point0.point
    )
    const signedDistance =
      type === 'HorizontalDistance'
        ? delta[0]
        : type === 'VerticalDistance'
          ? delta[1]
          : length2d(delta)
    distance = roundOff(Math.abs(signedDistance))
    const point0 = toConstraintSegment(distanceContext.point0.id)
    const point1 = toConstraintSegment(distanceContext.point1.id)
    // HorizontalDistance and VerticalDistance are signed (second - first).
    // Order the points so the distance is positive regardless of click order.
    constraintSegments =
      signedDistance < 0 ? [point1, point0] : [point0, point1]
  }

  return {
    type,
    segments: constraintSegments,
    distance: { value: distance, units },
    labelPosition: {
      x: toNumber(mousePoint[0], units),
      y: toNumber(mousePoint[1], units),
    },
    source: {
      expr: distance.toString(),
      is_literal: true,
    },
  }
}

function buildDimensionConstraint(
  draftContext: DimensionDraftContext,
  mousePoint: Coords2d,
  units: NumericSuffix
): ApiDimensionConstraint {
  return draftContext.type === 'angle'
    ? buildDimensionAngleConstraint(draftContext.angle, mousePoint, units)
    : buildDimensionDistanceConstraint(draftContext.distance, mousePoint, units)
}

function getConstraintIdFromResult(
  result: { sceneGraphDelta: SceneGraphDelta },
  constraintType: ApiConstraint['type']
): number | null {
  return (
    [...result.sceneGraphDelta.new_objects].reverse().find((objectId) => {
      const object = result.sceneGraphDelta.new_graph.objects[objectId]
      return (
        object?.kind.type === 'Constraint' &&
        object.kind.constraint.type === constraintType
      )
    }) ?? null
  )
}

function sendCommittedDimensionResult(
  context: DimensionToolContext,
  self: DimensionToolSelf,
  result: Awaited<ReturnType<RustContext['addConstraint']>>,
  constraintId: number | null
) {
  if (context.runtime.invalidated) {
    return
  }
  sendParent(self, {
    type: 'update sketch outcome',
    data: {
      origin: 'dimensionTool',
      sourceDelta: result.kclSource,
      sceneGraphDelta: result.sceneGraphDelta,
      checkpointId: result.checkpointId ?? null,
    },
  })
  sendParent(self, { type: 'clear draft entities' })
  sendParent(self, {
    type: 'update selected ids',
    data: context.keepSelection
      ? { duringAreaSelectIds: [] }
      : { selectedIds: [], duringAreaSelectIds: [] },
  })
  sendParent(self, {
    type: 'update hovered id',
    data: { hoveredId: constraintId },
  })
  toastToolbar.dismiss(DIMENSION_PLACEMENT_PROMPT_TOAST_ID)
  self.send({ type: 'done' })
}

function showMatchingDimension(
  self: ParentSketchSolveSender,
  constraintId: number,
  { notify = false }: { notify?: boolean } = {}
) {
  sendParent(self, {
    type: 'update hovered id',
    data: { hoveredId: constraintId },
  })
  if (notify) {
    toastToolbar('That dimension already exists.', {
      id: DIMENSION_ALREADY_EXISTS_TOAST_ID,
    })
  }
}

async function commitCircularDimension(
  runtime: DraftRuntime,
  context: DimensionToolContext,
  self: DimensionToolSelf,
  selection: CircularSelection
) {
  if (!runtime.active) {
    return
  }

  const constraint = getCircularSizeDimensionConstraint(
    selection,
    getDimensionObjects(context),
    getDefaultLengthUnit(context.kclManager)
  )
  if (!constraint) {
    runtime.firstSelection = null
    return
  }

  const matchingConstraint = findMatchingDimensionConstraint(
    constraint,
    getDimensionObjects(context)
  )
  if (matchingConstraint) {
    deactivateRuntime(runtime)
    showMatchingDimension(self, matchingConstraint.id, { notify: true })
    self.send({ type: 'done' })
    return
  }

  try {
    deactivateRuntime(runtime)
    const result = await context.rustContext.addConstraint(
      SKETCH_FILE_VERSION,
      context.sketchId,
      constraint,
      jsAppSettings(context.rustContext.settingsActor),
      true
    )
    sendCommittedDimensionResult(
      context,
      self,
      result,
      getConstraintIdFromResult(result, constraint.type)
    )
  } catch (error) {
    if (!runtime.cancelled) {
      runtime.active = true
    }
    runtime.firstSelection = null
    if (!runtime.invalidated) {
      toastSketchSolveError(error)
    }
  }
}

function getDraftKey(constraint: ApiDimensionConstraint) {
  if (constraint.type === 'Angle') {
    return [
      constraint.type,
      constraint.lines.join(','),
      constraint.angle.value,
      constraint.sector ?? '',
      constraint.inverse === true ? 'inverse' : 'direct',
      constraint.labelPosition?.x.value ?? '',
      constraint.labelPosition?.y.value ?? '',
    ].join(':')
  }

  return [
    constraint.type,
    constraint.segments.join(','),
    constraint.distance.value,
    constraint.labelPosition?.x.value ?? '',
    constraint.labelPosition?.y.value ?? '',
  ].join(':')
}

async function deleteVisiblePreviewConstraint(
  runtime: DraftRuntime,
  context: DimensionToolContext,
  self: ParentSketchSolveSender
) {
  const constraintId = runtime.draftConstraintId
  if (constraintId === null || runtime.invalidated) {
    return
  }

  const result = await context.rustContext.deleteObjects(
    SKETCH_FILE_VERSION,
    context.sketchId,
    [constraintId],
    [],
    jsAppSettings(context.rustContext.settingsActor),
    false
  )
  if (runtime.invalidated) {
    return
  }
  runtime.draftConstraintId = null
  runtime.lastDraftKey = null
  sendPreviewResultToParent(self, result)
  sendParent(self, { type: 'clear draft entities' })
}

function sendPreviewResultToParent(
  self: ParentSketchSolveSender,
  result: {
    kclSource: SourceDelta
    sceneGraphDelta: SceneGraphDelta
    checkpointId?: number | null
  }
) {
  sendParent(self, {
    type: 'update sketch outcome',
    data: {
      origin: 'dimensionTool',
      sourceDelta: result.kclSource,
      sceneGraphDelta: result.sceneGraphDelta,
      checkpointId: result.checkpointId ?? null,
      writeToDisk: false,
      addToHistory: false,
      suppressExecOutcomeIssues: true,
    },
  })
}

async function editDimensionConstraint(
  context: DimensionToolContext,
  constraintId: number,
  constraint: ApiDimensionConstraint,
  createCheckpoint: boolean,
  commitSolverResults: boolean
) {
  const settings = jsAppSettings(context.rustContext.settingsActor)
  if (constraint.type === 'Angle') {
    return context.rustContext.editAngleConstraint(
      SKETCH_FILE_VERSION,
      context.sketchId,
      constraintId,
      constraint,
      settings,
      createCheckpoint,
      commitSolverResults
    )
  }

  return context.rustContext.editDistanceConstraint(
    SKETCH_FILE_VERSION,
    context.sketchId,
    constraintId,
    constraint,
    settings,
    createCheckpoint,
    commitSolverResults
  )
}

async function updateDraftConstraint(
  runtime: DraftRuntime,
  context: DimensionToolContext,
  self: ParentSketchSolveSender,
  mousePoint: Coords2d
) {
  if (!runtime.active || !runtime.draftContext) {
    return
  }

  const constraint = buildDimensionConstraint(
    runtime.draftContext,
    mousePoint,
    getDefaultLengthUnit(context.kclManager)
  )
  let matchingConstraint = findMatchingDimensionConstraint(
    constraint,
    getDimensionObjects(context),
    runtime.draftConstraintId
  )
  if (matchingConstraint) {
    await deleteVisiblePreviewConstraint(runtime, context, self)
    if (!runtime.active || runtime.cancelled || !runtime.pointerOnPlane) {
      return
    }
    matchingConstraint = findMatchingDimensionConstraint(
      constraint,
      getDimensionObjects(context),
      runtime.draftConstraintId
    )
    if (matchingConstraint) {
      if (runtime.matchingConstraintId !== matchingConstraint.id) {
        showMatchingDimension(self, matchingConstraint.id)
      }
      runtime.matchingConstraintId = matchingConstraint.id
      return
    }
  }
  toastToolbar.dismiss(DIMENSION_ALREADY_EXISTS_TOAST_ID)
  if (runtime.matchingConstraintId !== null) {
    sendParent(self, {
      type: 'update hovered id',
      data: { hoveredId: null },
    })
    runtime.matchingConstraintId = null
  }
  const draftKey = getDraftKey(constraint)
  // Skip constraint edits when the mouse moved too little to change the draft.
  if (draftKey === runtime.lastDraftKey) {
    return
  }

  const settings = jsAppSettings(context.rustContext.settingsActor)
  const existingConstraintId = runtime.draftConstraintId
  const result =
    existingConstraintId === null
      ? await context.rustContext.addConstraint(
          SKETCH_FILE_VERSION,
          context.sketchId,
          constraint,
          settings,
          false
        )
      : await editDimensionConstraint(
          context,
          existingConstraintId,
          constraint,
          false,
          false
        )

  const constraintId =
    existingConstraintId ?? getConstraintIdFromResult(result, constraint.type)
  if (constraintId === null || runtime.invalidated) {
    return
  }
  runtime.draftConstraintId = constraintId
  if (runtime.cancelled) {
    return
  }

  runtime.lastDraftKey = draftKey

  sendPreviewResultToParent(self, result)
  if (existingConstraintId === null) {
    sendParent(self, {
      type: 'set draft entities',
      data: {
        segmentIds: [],
        constraintIds: [constraintId],
      },
    })
  }
}

function requestDraftPreview(
  runtime: DraftRuntime,
  context: DimensionToolContext,
  self: ParentSketchSolveSender,
  mousePoint: Coords2d
) {
  if (!runtime.active) {
    return
  }

  runtime.queuedMousePoint = mousePoint
  if (runtime.previewWork) {
    return
  }

  const previewWork = (async () => {
    try {
      while (runtime.active && runtime.queuedMousePoint) {
        const nextMousePoint = runtime.queuedMousePoint
        runtime.queuedMousePoint = null
        await updateDraftConstraint(runtime, context, self, nextMousePoint)
      }
    } catch (error) {
      if (!runtime.invalidated) {
        toastSketchSolveError(error)
      }
    } finally {
      runtime.previewWork = null
    }
  })()
  runtime.previewWork = previewWork
}

async function commitDraftConstraint(
  runtime: DraftRuntime,
  context: DimensionToolContext,
  self: DimensionToolSelf,
  mousePoint: Coords2d
) {
  if (!runtime.active || !runtime.draftContext) {
    return
  }

  const constraint = buildDimensionConstraint(
    runtime.draftContext,
    mousePoint,
    getDefaultLengthUnit(context.kclManager)
  )

  deactivateRuntime(runtime)
  try {
    if (runtime.previewWork) {
      await runtime.previewWork
    }
    if (runtime.cancelled) {
      return
    }

    const matchingConstraint = findMatchingDimensionConstraint(
      constraint,
      getDimensionObjects(context),
      runtime.draftConstraintId
    )
    if (matchingConstraint) {
      await deleteVisiblePreviewConstraint(runtime, context, self)
      if (runtime.cancelled) {
        return
      }
      const currentMatch = findMatchingDimensionConstraint(
        constraint,
        getDimensionObjects(context),
        runtime.draftConstraintId
      )
      if (currentMatch) {
        showMatchingDimension(self, currentMatch.id, { notify: true })
        self.send({ type: 'done' })
        return
      }
    }

    const settings = jsAppSettings(context.rustContext.settingsActor)
    // This is normally never null, except for edge cases:
    // - click is faster than draft preview creation
    // - draft preview creation failed
    const existingConstraintId = runtime.draftConstraintId
    const result =
      existingConstraintId === null
        ? await context.rustContext.addConstraint(
            SKETCH_FILE_VERSION,
            context.sketchId,
            constraint,
            settings,
            true
          )
        : await editDimensionConstraint(
            context,
            existingConstraintId,
            constraint,
            true,
            true
          )

    const constraintId =
      existingConstraintId ?? getConstraintIdFromResult(result, constraint.type)
    runtime.draftConstraintId = null
    sendCommittedDimensionResult(context, self, result, constraintId)
  } catch (error) {
    if (!runtime.cancelled) {
      runtime.active = true
    }
    if (!runtime.invalidated) {
      toastSketchSolveError(error)
    }
  }
}

function getClosestDimensionSelection(
  mousePoint: Coords2d,
  context: DimensionToolContext
): DimensionSelection | null {
  const currentSketchObjects = getCurrentSketchObjectsById(
    getDimensionObjects(context),
    context.sketchId
  )
  const closestCandidate = getSnappingCandidates(
    mousePoint,
    currentSketchObjects,
    context.sceneInfra
  ).find(isDimensionToolCandidate)

  if (!closestCandidate) {
    return null
  }

  if (closestCandidate.target.type === ORIGIN_TARGET) {
    return { type: 'point', id: ORIGIN_TARGET, point: [0, 0] }
  }

  const closestObject = currentSketchObjects[closestCandidate.target.id]
  const pointSelection = pointSelectionFromObject(closestObject)
  if (pointSelection) {
    return pointSelection
  }

  if (
    closestCandidate.target.type === 'arc' ||
    closestCandidate.target.type === 'circle'
  ) {
    return {
      type: closestCandidate.target.type,
      id: closestObject.id,
      clickPoint: mousePoint,
    }
  }

  return {
    type: 'line',
    id: closestObject.id,
    clickPoint: mousePoint,
  }
}

function getSelectionPoint(selection: DimensionSelection) {
  return selection.type === 'point' ? selection.point : selection.clickPoint
}

function getDimensionDraftContext(
  firstSelection: DimensionSelection,
  secondSelection: DimensionSelection,
  objects: ApiObject[]
): DimensionDraftContext | null {
  if (firstSelection.type === 'line' && secondSelection.type === 'line') {
    const line0 = getLinePoints(objects[firstSelection.id], objects)
    const line1 = getLinePoints(objects[secondSelection.id], objects)
    if (!line0 || !line1) {
      return null
    }

    if (linesAreParallel(line0, line1)) {
      const distance = distancePointToLine2d(line0[0], line1)
      return distance === null
        ? null
        : {
            type: 'distance',
            distance: {
              kind: 'lineLine',
              line0: firstSelection,
              line1: secondSelection,
              distance,
            },
          }
    }

    const angle = getDimensionAngleContext(
      firstSelection,
      secondSelection,
      objects
    )
    return angle ? { type: 'angle', angle } : null
  }

  if (firstSelection.type === 'point' && secondSelection.type === 'point') {
    return {
      type: 'distance',
      distance: {
        kind: 'pointPoint',
        point0: firstSelection,
        point1: secondSelection,
      },
    }
  }

  let point: PointSelection
  let line: LineSelection
  if (firstSelection.type === 'point' && secondSelection.type === 'line') {
    point = firstSelection
    line = secondSelection
  } else if (
    firstSelection.type === 'line' &&
    secondSelection.type === 'point'
  ) {
    point = secondSelection
    line = firstSelection
  } else {
    return null
  }

  const linePoints = getLinePoints(objects[line.id], objects)
  const distance = linePoints
    ? distancePointToLine2d(point.point, linePoints)
    : null
  if (distance === null) {
    return null
  }

  return {
    type: 'distance',
    distance: { kind: 'pointLine', point, line, distance },
  }
}

function updateSelectedEntities(
  self: ParentSketchSolveSender,
  selections: readonly DimensionSelection[]
) {
  const selectionCoordinates: SelectionCoordinates = {}
  for (const selection of selections) {
    if (typeof selection.id === 'number') {
      selectionCoordinates[selection.id] = getSelectionPoint(selection)
    }
  }

  sendParent(self, {
    type: 'update selected ids',
    data: {
      selectedIds: selections.map(({ id }) => id),
      replaceExistingSelection: true,
      selectionCoordinates,
    },
  })
}

async function deselectDimensionEntity(
  runtime: DraftRuntime,
  context: DimensionToolContext,
  self: ParentSketchSolveSender,
  remainingSelection: DimensionSelection | null
) {
  deactivateRuntime(runtime)
  try {
    if (runtime.previewWork) {
      await runtime.previewWork
    }
    if (runtime.cancelled) return
    if (runtime.draftConstraintId !== null) {
      await deleteVisiblePreviewConstraint(runtime, context, self)
    }
    if (runtime.cancelled) return
    runtime.firstSelection = remainingSelection
    runtime.secondSelection = null
    runtime.draftContext = null
    runtime.lastDraftKey = null
    runtime.matchingConstraintId = null
    toastToolbar.dismiss(DIMENSION_PLACEMENT_PROMPT_TOAST_ID)
    toastToolbar.dismiss(DIMENSION_ALREADY_EXISTS_TOAST_ID)
    updateSelectedEntities(self, remainingSelection ? [remainingSelection] : [])
    sendParent(self, { type: 'update hovered id', data: { hoveredId: null } })
  } catch (error) {
    if (!runtime.invalidated) toastSketchSolveError(error)
  } finally {
    if (!runtime.cancelled) runtime.active = true
  }
}

function addDimensionListener({
  context,
  self,
}: {
  context: DimensionToolContext
  self: DimensionToolSelf
}) {
  const runtime = context.runtime
  runtime.active = true
  runtime.cancelled = false
  toastToolbar.dismiss(DIMENSION_ALREADY_EXISTS_TOAST_ID)
  const initialObjects = getDimensionObjects(context)
  if (context.initialSelectionIds.length === 1) {
    const id = context.initialSelectionIds[0]
    const points =
      typeof id === 'number'
        ? getLinePoints(initialObjects[id], initialObjects)
        : null
    if (typeof id === 'number' && points) {
      const selection: LineSelection = {
        type: 'line',
        id,
        clickPoint: context.initialSelectionCoordinates[id] ?? points[0],
      }
      runtime.firstSelection = selection
      runtime.draftContext = getLineLengthDraftContext(
        selection,
        initialObjects
      )
      updateSelectedEntities(self, [selection])
    }
  }
  const initialSelections =
    getInitialAngleLineSelections(
      context.initialSelectionIds,
      context.initialSelectionCoordinates,
      initialObjects
    ) ??
    getInitialDistanceSelections(
      context.initialSelectionIds,
      context.initialSelectionCoordinates,
      initialObjects
    )
  if (initialSelections) {
    const [firstSelection, secondSelection] = initialSelections
    const draftContext = getDimensionDraftContext(
      firstSelection,
      secondSelection,
      initialObjects
    )
    if (draftContext) {
      runtime.firstSelection = firstSelection
      runtime.secondSelection = secondSelection
      runtime.draftContext = draftContext
      toastToolbar(
        draftContext.type === 'angle'
          ? 'Move mouse to choose sector, then click to place label.'
          : draftContext.distance.kind === 'pointPoint'
            ? 'Move mouse to choose distance type, then click to place label.'
            : 'Move mouse, then click to place label.',
        {
          id: DIMENSION_PLACEMENT_PROMPT_TOAST_ID,
          duration: Number.POSITIVE_INFINITY,
        }
      )
      sendParent(self, {
        type: 'update hovered id',
        data: { hoveredId: null },
      })
      updateSelectedEntities(self, initialSelections)
    }
  }

  context.sceneInfra.setCallbacks({
    onClick: (args) => {
      if (!runtime.active || !args || args.mouseEvent.which !== 1) {
        return
      }

      const twoD = args.intersectionPoint?.twoD
      if (!twoD) {
        return
      }

      const mousePoint: Coords2d = [twoD.x, twoD.y]
      runtime.pointerOnPlane = true
      const selection = getClosestDimensionSelection(mousePoint, context)
      if (
        args.mouseEvent.shiftKey &&
        selection &&
        (selection.id === runtime.firstSelection?.id ||
          selection.id === runtime.secondSelection?.id)
      ) {
        const remainingSelection =
          selection.id === runtime.firstSelection?.id
            ? runtime.secondSelection
            : runtime.firstSelection
        runtime.commitWork = deselectDimensionEntity(
          runtime,
          context,
          self,
          remainingSelection
        )
        return
      }
      if (!runtime.firstSelection) {
        // First click: choose a line, point, arc, or circle.
        if (selection) {
          runtime.firstSelection = selection
          updateSelectedEntities(self, [selection])

          if (selection.type === 'arc' || selection.type === 'circle') {
            runtime.commitWork = commitCircularDimension(
              runtime,
              context,
              self,
              selection
            )
            return
          }

          if (selection.type === 'line' && !args.mouseEvent.shiftKey) {
            const draftContext = getLineLengthDraftContext(
              selection,
              initialObjects
            )
            if (draftContext) {
              runtime.draftContext = draftContext
              sendParent(self, {
                type: 'update hovered id',
                data: { hoveredId: null },
              })
              requestDraftPreview(runtime, context, self, mousePoint)
            }
          }
        }
      } else if (!runtime.draftContext) {
        // Second click: complete a line/line, point/point, or point/line pair.
        if (selection && selection.id !== runtime.firstSelection.id) {
          const draftContext = getDimensionDraftContext(
            runtime.firstSelection,
            selection,
            initialObjects
          )

          if (draftContext) {
            runtime.secondSelection = selection
            runtime.draftContext = draftContext
            sendParent(self, {
              type: 'update hovered id',
              data: { hoveredId: null },
            })
            updateSelectedEntities(self, [runtime.firstSelection, selection])
            requestDraftPreview(runtime, context, self, mousePoint)
          }
        }
      } else {
        // Third click: commit the chosen dimension type and label position.
        // If 2 compatible entities were preselected, this is the first click.
        runtime.commitWork = commitDraftConstraint(
          runtime,
          context,
          self,
          mousePoint
        )
      }
    },
    onMove: (args) => {
      if (!runtime.active) {
        return
      }
      const twoD = args?.intersectionPoint?.twoD
      runtime.pointerOnPlane = !!twoD
      if (!twoD) {
        toastToolbar.dismiss(DIMENSION_ALREADY_EXISTS_TOAST_ID)
        runtime.matchingConstraintId = null
        sendParent(self, {
          type: 'update hovered id',
          data: { hoveredId: null },
        })
        return
      }

      const mousePoint: Coords2d = [twoD.x, twoD.y]
      if (runtime.draftContext) {
        // After the pair is selected, mouse movement updates the dimension draft.
        requestDraftPreview(runtime, context, self, mousePoint)
      } else {
        const selection = getClosestDimensionSelection(mousePoint, context)
        sendParent(self, {
          type: 'update hovered id',
          data: { hoveredId: selection?.id ?? null },
        })
      }
    },
  })
}

function removeDimensionListener({
  context,
}: {
  context: DimensionToolContext
}) {
  deactivateRuntime(context.runtime)
  context.runtime.cancelled = true
  toastToolbar.dismiss(DIMENSION_PLACEMENT_PROMPT_TOAST_ID)
  context.sceneInfra.setCallbacks({
    onClick: () => {},
    onMove: () => {},
  })
}

function invalidateDimensionRuntime({
  context,
  self,
}: {
  context: DimensionToolContext
  self: ParentSketchSolveSender
}) {
  const runtime = context.runtime
  deactivateRuntime(runtime)
  runtime.cancelled = true
  runtime.invalidated = true
  runtime.firstSelection = null
  runtime.secondSelection = null
  runtime.draftContext = null
  runtime.draftConstraintId = null
  runtime.lastDraftKey = null
  runtime.matchingConstraintId = null
  toastToolbar.dismiss(DIMENSION_ALREADY_EXISTS_TOAST_ID)
  sendParent(self, { type: 'clear draft entities' })
  sendParent(self, {
    type: 'update selected ids',
    data: {
      selectedIds: [],
      duringAreaSelectIds: [],
      replaceExistingSelection: true,
      selectionCoordinates: {},
    },
  })
  sendParent(self, { type: 'update hovered id', data: { hoveredId: null } })
}

async function deleteDraftEntitiesAfterPendingWork({
  context,
  self,
}: {
  context: DimensionToolContext
  self: ParentSketchSolveSender
}) {
  await context.runtime.previewWork
  await context.runtime.commitWork
  try {
    await deleteVisiblePreviewConstraint(context.runtime, context, self)
  } catch {
    await deleteVisiblePreviewConstraint(context.runtime, context, self)
  }
}

export const machine = setup({
  types: {
    context: {} as DimensionToolContext,
    events: {} as DimensionToolEvent,
    input: {} as DimensionToolInput,
  },
  actions: {
    'add dimension listener': addDimensionListener,
    'remove dimension listener': removeDimensionListener,
    'invalidate dimension runtime': invalidateDimensionRuntime,
    'toast sketch solve error': ({ event }) => {
      toastSketchSolveError(event)
    },
  },
  actors: {
    'delete draft entities': fromPromise(
      ({
        input,
      }: {
        input: { context: DimensionToolContext; self: DimensionToolSelf }
      }) => deleteDraftEntitiesAfterPendingWork(input)
    ),
  },
}).createMachine({
  /** @xstate-layout N4IgpgJg5mDOIC5QBECWBbMA7WqD2WABAC554A2AxAK5ZgCO1qADgNoAMAuoqM3rsXxYeIAB6J2AGhABPCQF950tJhxCSZcgDoAhgHcdqQViiEAZqgBOsYoT6osxSjogQ7eB8Q7ckIPgKERcQQANgAWMK0AZgB2AFYYgE4ADhD2AEYQqIzpOQQo9PStGOT00rCQxMqAJijkuMVlDGxcAg0KXQMjQlgwAGMCN3tHZ1d3T28RfyNA32DwyNiElLTM7PTcxDC45K1qkLKQ5OqYqLj09iiwxpAVFvVSDoBhAgtLdAdTCGa1AlhKCAEMBaBwANzwAGtgXdfkRHtoXlg3h8TIRvqpWjgEGC8H0dIICN5Jr5pgThHNEHF2DE9ok4md9tUIuFkmFNghkjFqtFUiztmV9jcYZj2gjXlYUV8fpj-mBLJY8JYtMxyPizIr0FphQ9NFpEcjPmjpUJYNisOC8WSiVwpvwZgQglt2OwtCF6TFnYkomd0tU4uzStyyhF0lFEtVEuxqqzFEoQFg8BA4CJtW14baAg6KQgALRhZLsnOhorpL0xLKJeLh-NC41p3X6QzGUxvGzjRwZ+3k0DBKIHLThj0FCJxMIxMKxdm1bkxX1pEpxJnjhpx1NwhtdWy9AZYIYeDsku1kx35EI0kfsKkT9Ie8MhdkRGnHN3bdiRirR66ruvr57i96Gui9x-J2x7Zt6NJemEzp+icfr3rIiAHJEYTVDeo6ltUfqJIktYYjqHS0AwTDMMwnygbMPYSAGZwDr6VLjuElaLrG8hAA */
  context: ({ input }): DimensionToolContext => ({
    sceneInfra: input.sceneInfra,
    rustContext: input.rustContext,
    kclManager: input.kclManager,
    sketchId: input.sketchId,
    initialSelectionIds: input.initialSelectionIds ?? [],
    initialSelectionCoordinates: input.initialSelectionCoordinates ?? {},
    initialObjects:
      input.initialObjects ?? input.sceneGraphDelta?.new_graph.objects ?? [],
    getCurrentObjects: input.getCurrentObjects,
    keepSelection: input.keepSelection ?? false,
    runtime: createRuntime(),
  }),
  id: 'Dimension tool',
  initial: 'selecting entities',
  on: {
    invalidate: {
      target: '#Dimension tool.cleaning up',
      actions: 'invalidate dimension runtime',
    },
    unequip: {
      target: '#Dimension tool.cleaning up',
    },
    escape: {
      target: '#Dimension tool.cleaning up',
    },
  },
  description: 'Creates dimension constraints from sketch selections.',
  states: {
    'selecting entities': {
      entry: 'add dimension listener',
      on: {
        done: {
          target: 'unequipping',
        },
      },
      exit: 'remove dimension listener',
    },
    'cleaning up': {
      on: {
        unequip: {},
        escape: {},
        invalidate: { actions: 'invalidate dimension runtime' },
      },
      invoke: {
        src: 'delete draft entities',
        input: ({ context, self }) => ({ context, self }),
        onDone: 'unequipping',
        onError: { target: 'unequipping', actions: 'toast sketch solve error' },
      },
    },
    unequipping: {
      type: 'final',
      description: 'Any teardown logic should go here.',
    },
  },
})
