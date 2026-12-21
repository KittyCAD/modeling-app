import * as Effect from 'effect/Effect'
import {
  sketchCapabilities,
  nativeEdit,
  drafting,
} from '@src/lib/kcl/sketch/interaction'
import type {
  ApiObject,
  SceneGraphDelta,
} from '@rust/kcl-lib/bindings/FrontendApi'
import type {
  SketchHost,
  SketchTool,
  SketchEdit,
  PickStage,
} from '@src/lib/kcl/sketch/workflow'
import { TOOLBAR_COMMAND_IDS } from '@src/registry/extensions/commands/toolbarCommandIds'
import { arcCtor } from '@src/lib/kcl/sketch/arcGeometry'
import type { Coords2d } from '@src/lang/util'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import {
  addVec,
  cross2d,
  distance2d,
  isValidNumber,
  lerp2d,
  normalizeVec,
  perpendicular,
  scaleVec,
  subVec,
} from '@src/lib/utils2d'
import {
  isArcSegment,
  isLineSegment,
  isPointSegment,
} from '@src/machines/sketchSolve/constraints/constraintUtils'
import {
  type SnapTarget,
  applyConstraintsForSnapTarget,
} from '@src/machines/sketchSolve/snapping'
const EPSILON = 1e-8

type TangentInfo = {
  ownerId: number // the id of the previous owner segment the tangent will start from
  tangentStart: {
    pointId: number // the id of the point segment the tangent will start from
    position: Coords2d // the position of the point
  }
  tangentDirection: Coords2d
}

function isInvalidUnitVector(v: Coords2d): boolean {
  return (
    !isValidNumber(v[0]) ||
    !isValidNumber(v[1]) ||
    (Math.abs(v[0]) < EPSILON && Math.abs(v[1]) < EPSILON)
  )
}

function getPointFromObjects(
  objects: Array<ApiObject>,
  pointId: number
): Coords2d | null {
  const point = objects[pointId]
  if (point?.kind?.type !== 'Segment' || point.kind.segment.type !== 'Point') {
    return null
  }

  return [
    point.kind.segment.position.x.value,
    point.kind.segment.position.y.value,
  ]
}

function getLineTangentDirection({
  objects,
  segmentId,
  tangentPointId,
}: {
  objects: Array<ApiObject>
  segmentId: number
  tangentPointId: number
}): Coords2d | null {
  const lineObj = objects[segmentId]
  if (!isLineSegment(lineObj)) {
    return null
  }

  const startPoint = getPointFromObjects(objects, lineObj.kind.segment.start)
  const endPoint = getPointFromObjects(objects, lineObj.kind.segment.end)
  if (!startPoint || !endPoint) {
    return null
  }

  let tangentDirection: Coords2d | null = null
  if (lineObj.kind.segment.start === tangentPointId) {
    tangentDirection = normalizeVec(subVec(startPoint, endPoint))
  } else if (lineObj.kind.segment.end === tangentPointId) {
    tangentDirection = normalizeVec(subVec(endPoint, startPoint))
  }

  if (!tangentDirection) {
    return null
  }

  if (isInvalidUnitVector(tangentDirection)) {
    return null
  }

  return tangentDirection
}

function getArcTangentDirection({
  objects,
  segmentId,
  tangentPointId,
}: {
  objects: Array<ApiObject>
  segmentId: number
  tangentPointId: number
}): Coords2d | null {
  const arcObj = objects[segmentId]
  if (!isArcSegment(arcObj)) {
    return null
  }

  const centerPoint = getPointFromObjects(objects, arcObj.kind.segment.center)
  let tangentPoint: Coords2d | null = null
  let tangentDirection: Coords2d | null = null

  if (arcObj.kind.segment.start === tangentPointId) {
    tangentPoint = getPointFromObjects(objects, arcObj.kind.segment.start)
  } else if (arcObj.kind.segment.end === tangentPointId) {
    tangentPoint = getPointFromObjects(objects, arcObj.kind.segment.end)
  }

  if (!centerPoint || !tangentPoint) {
    return null
  }

  tangentDirection = perpendicular(subVec(tangentPoint, centerPoint))
  if (arcObj.kind.segment.start === tangentPointId) {
    tangentDirection = scaleVec(tangentDirection, -1)
  }
  if (arcObj.kind.segment.direction === 'cw') {
    tangentDirection = scaleVec(tangentDirection, -1)
  }

  tangentDirection = normalizeVec(tangentDirection)
  if (isInvalidUnitVector(tangentDirection)) {
    return null
  }

  return tangentDirection
}

export function findTangentialArcCenter({
  startPoint,
  endPoint,
  tangentDirection,
}: {
  startPoint: Coords2d
  endPoint: Coords2d
  tangentDirection: Coords2d
}): Coords2d | null {
  const tangentUnit = normalizeVec(tangentDirection)
  if (isInvalidUnitVector(tangentUnit)) {
    return null
  }

  const chord = subVec(endPoint, startPoint)
  if (distance2d(startPoint, endPoint) < EPSILON) {
    return null
  }

  const normal = perpendicular(tangentUnit)
  const midpoint = lerp2d(startPoint, endPoint, 0.5)
  const bisectorDirection = perpendicular(chord)

  const midpointOffset = subVec(midpoint, startPoint)
  const denominator = cross2d(normal, bisectorDirection)
  if (Math.abs(denominator) < EPSILON) {
    return null
  }

  const t = cross2d(midpointOffset, bisectorDirection) / denominator
  return addVec(startPoint, scaleVec(normal, t))
}

// A point on the right side of the tangent needs a clockwise arc.
export function resolveTangentialArcDirection(
  tangentStartPoint: Coords2d,
  endPoint: Coords2d,
  tangentDirection: Coords2d
): 'ccw' | 'cw' {
  const chord = subVec(endPoint, tangentStartPoint)
  return cross2d(tangentDirection, chord) < -EPSILON ? 'cw' : 'ccw'
}

export function resolveTangentInfoFromClick({
  clickedId,
  sceneGraphDelta,
}: {
  clickedId: number
  sceneGraphDelta: SceneGraphDelta
}): TangentInfo | null {
  const objects = sceneGraphDelta.new_graph.objects
  const clickedObj = objects[clickedId]
  if (!isPointSegment(clickedObj)) {
    return null
  }

  const pointId = clickedObj.id
  const ownerId = clickedObj.kind.segment.owner
  if (ownerId === null) {
    return null
  }

  const owner = objects[ownerId]
  if (!isLineSegment(owner) && !isArcSegment(owner)) {
    return null
  }

  const isStartPoint = owner.kind.segment.start === pointId
  const isEndPoint = owner.kind.segment.end === pointId
  if (!isStartPoint && !isEndPoint) {
    return null
  }

  const pointCoords = getPointFromObjects(objects, pointId)
  const tangentDirection = isLineSegment(owner)
    ? getLineTangentDirection({
        objects,
        segmentId: ownerId,
        tangentPointId: pointId,
      })
    : getArcTangentDirection({
        objects,
        segmentId: ownerId,
        tangentPointId: pointId,
      })
  if (!pointCoords || !tangentDirection) {
    return null
  }

  return {
    ownerId,
    tangentStart: {
      pointId,
      position: pointCoords,
    },
    tangentDirection,
  }
}

type TangentInput = Pick<
  SketchHost,
  'fileSettings' | 'rustContext' | 'sketchId'
> & { tangentInfo: TangentInfo }
async function createArc(
  input: TangentInput
): Promise<SketchEdit | { error: string }> {
  const { tangentInfo, rustContext, fileSettings, sketchId } = input
  const startPoint = tangentInfo.tangentStart.position
  const tangentDirection = tangentInfo.tangentDirection
  const tangentUnit = normalizeVec(tangentDirection)
  if (isInvalidUnitVector(tangentUnit)) {
    return { error: 'Invalid tangent direction' }
  }

  const normal = perpendicular(tangentUnit)
  const centerPoint = addVec(startPoint, normal)

  try {
    const segmentCtor = arcCtor(
      { fileSettings, centerPoint },
      startPoint,
      startPoint
    )
    await rustContext.prepareForSketchInsertion()
    return await rustContext.addSegment(
      0,
      sketchId,
      segmentCtor,
      'arc-segment',
      jsAppSettings(rustContext.settingsActor)
    )
  } catch (error) {
    console.error('Failed to create tangential arc:', error)
    return {
      error: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}

type EditInput = TangentInput & {
  arcId: number
  endPoint: Coords2d
  endSnapTarget?: SnapTarget
}
function tangentCtor({ tangentInfo, endPoint, fileSettings }: EditInput) {
  const startPoint = tangentInfo.tangentStart.position
  const tangentDirection = tangentInfo.tangentDirection
  const centerPoint = findTangentialArcCenter({
    startPoint,
    endPoint,
    tangentDirection,
  })
  if (!centerPoint) return
  const direction = resolveTangentialArcDirection(
    startPoint,
    endPoint,
    tangentDirection
  )
  return arcCtor(
    { fileSettings, centerPoint },
    startPoint,
    endPoint,
    direction === 'cw'
  )
}

export async function finalizeArc(
  input: EditInput
): Promise<SketchEdit | { error: string }> {
  const { arcId, endSnapTarget, tangentInfo, rustContext, sketchId } = input
  const tangentSegmentId = tangentInfo.ownerId
  const tangentStartId = tangentInfo.tangentStart.pointId
  const ctor = tangentCtor(input)
  if (!ctor)
    return {
      error: 'Could not solve a tangential arc center for this endpoint',
    }
  try {
    const settings = jsAppSettings(rustContext.settingsActor)
    const arcEditResult = await rustContext.editSegments(
      0,
      sketchId,
      [{ id: arcId, ctor }],
      settings
    )
    const arcObj = arcEditResult.sceneGraphDelta.new_graph.objects[arcId]
    if (!isArcSegment(arcObj)) {
      return { error: 'Failed to find arc after final edit' }
    }

    const tangentArcPointId = arcObj.kind.segment.start
    const freeArcPointId = arcObj.kind.segment.end

    const newObjects = [...arcEditResult.sceneGraphDelta.new_objects]

    const freePointSnapResult = await applyConstraintsForSnapTarget({
      segmentId: freeArcPointId,
      target: endSnapTarget,
      rustContext,
      sketchId,
      settings,
    })
    if (freePointSnapResult.result !== null) {
      newObjects.push(...freePointSnapResult.newObjectIds)
    }

    const tangentCoincidentResult = await rustContext.addConstraint(
      0,
      sketchId,
      {
        type: 'Coincident',
        segments: [tangentStartId, tangentArcPointId],
      },
      settings
    )
    newObjects.push(...tangentCoincidentResult.sceneGraphDelta.new_objects)

    const tangentResult = await rustContext.addConstraint(
      0,
      sketchId,
      {
        type: 'Tangent',
        input: [tangentSegmentId, arcId],
      },
      settings,
      true
    )

    return {
      kclSource: tangentResult.kclSource,
      sceneGraphDelta: {
        ...tangentResult.sceneGraphDelta,
        new_objects: [
          ...newObjects,
          ...tangentResult.sceneGraphDelta.new_objects,
        ],
      },
      checkpointId: tangentResult.checkpointId ?? null,
    }
  } catch (error) {
    console.error('Failed to finalize tangential arc:', error)
    return {
      error: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}

export const tangentEndpoint: PickStage = {
  kind: 'existingPoint',
  accepts: (clickedId, sceneGraphDelta) =>
    resolveTangentInfoFromClick({ clickedId, sceneGraphDelta }) !== null,
}

export const tangentialArc: SketchTool = {
  id: 'tangentialArcTool',
  command: {
    id: TOOLBAR_COMMAND_IDS.sketchSolve.tangentialArc,
    displayName: 'Tangential Arc',
    description: 'Draw an arc tangent to a line or arc endpoint.',
    icon: 'tangent',
  },
  run: Effect.gen(function* () {
    const session = yield* sketchCapabilities(...drafting)
    const { rustContext, sketchId, fileSettings } = session
    while (true) {
      const picked = yield* session.pick(tangentEndpoint)
      if (picked.type !== 'picked point') return
      const tangentInfo = resolveTangentInfoFromClick({
        clickedId: picked.id,
        sceneGraphDelta: picked.sceneGraphDelta,
      })
      if (!tangentInfo) continue
      const shared = { rustContext, sketchId, fileSettings, tangentInfo }
      const draft = yield* nativeEdit(() => createArc(shared))
      session.signal.throwIfAborted()
      if ('error' in draft) {
        session.report(draft)
        continue
      }
      const {
        new_objects: ids,
        new_graph: { objects },
      } = draft.sceneGraphDelta
      const arcId = ids.find((id) => isArcSegment(objects[id]))
      session.draft({
        segmentIds: ids.filter((id) => objects[id]?.kind.type === 'Segment'),
        constraintIds: [],
      })
      session.publish(draft, false)
      const arc = arcId === undefined ? undefined : objects[arcId]
      if (arcId === undefined || !isArcSegment(arc)) {
        session.report(new Error('Missing draft arc'))
        yield* session.discardDraft
        return
      }
      const settings = jsAppSettings(rustContext.settingsActor)
      while (true) {
        const end = yield* session.pick({
          kind: 'preview',
          exclude: [arc.kind.segment.start, arc.kind.segment.end],
          async move(endPoint) {
            const ctor = tangentCtor({ ...shared, arcId, endPoint })
            if (!ctor) return
            return rustContext.editSegments(
              0,
              sketchId,
              [{ id: arcId, ctor }],
              settings,
              false,
              [],
              false
            )
          },
        })
        if (end.type !== 'add point') {
          yield* session.discardDraft
          return
        }
        const edit = yield* nativeEdit(() =>
          finalizeArc({
            ...shared,
            arcId,
            endPoint: end.data,
            endSnapTarget: end.snapTarget,
          })
        )
        if ('error' in edit) {
          session.report(edit)
          continue
        }
        session.publish(edit, true)
        session.clearDraft()
        break
      }
    }
  }),
}
