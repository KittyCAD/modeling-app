import type {
  SceneGraphDelta,
  SegmentCtor,
  SourceDelta,
} from '@rust/kcl-lib/bindings/FrontendApi'
import type { KclSettingsAnnotation } from '@src/lib/settings/settingsTypes'
import { baseUnitToNumericSuffix } from '@src/lang/wasm'
import type RustContext from '@src/lib/rustContext'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import {
  isArcSegment,
  isConstraint,
  isLineSegment,
  isPointSegment,
  pointToCoords2d,
} from '@src/machines/sketchSolve/constraints/constraintUtils'
import {
  type SnapTarget,
  applyConstraintsForSnapTarget,
  getCoincidentSegmentsForSnapTarget,
} from '@src/machines/sketchSolve/snapping'
import type {
  DraftEntities,
  DraftLineConstraintPlan,
} from '@src/machines/sketchSolve/tools/draftLineConstraint'
export const beginLine = async (input: {
  signal: AbortSignal
  pointData: [number, number]
  snapTarget?: SnapTarget
  rustContext: RustContext
  fileSettings: KclSettingsAnnotation
  sketchId: number
}): Promise<
  | {
      kclSource: SourceDelta
      sceneGraphDelta: SceneGraphDelta
      checkpointId?: number | null
      newlyAddedEntities?: {
        segmentIds: Array<number>
        constraintIds: Array<number>
      }
    }
  | {
      error: string
    }
> => {
  const { pointData, snapTarget, rustContext, fileSettings, sketchId } = input
  const [x, y] = pointData

  const units = baseUnitToNumericSuffix(fileSettings.defaultLengthUnit)

  try {
    // Note: x and y come from intersectionPoint.twoD which is in world coordinates, and scaled to units
    // we're creating a line with the same start and end point initially
    // that's because we'll then 'animate' the line by moving the endpoint with the user's mouse
    const segmentCtor: SegmentCtor = {
      type: 'Line',
      start: {
        x: { type: 'Var', value: x, units },
        y: { type: 'Var', value: y, units },
      },
      end: {
        x: { type: 'Var', value: x, units },
        y: { type: 'Var', value: y, units },
      },
    }

    const settings = jsAppSettings(rustContext.settingsActor)
    await rustContext.prepareForSketchInsertion()
    input.signal.throwIfAborted()
    const result = await rustContext.addSegment(
      0,
      sketchId,
      segmentCtor,
      'line-segment',
      settings
    )

    const startPointId = result.sceneGraphDelta.new_objects.find((objId) => {
      const obj = result.sceneGraphDelta.new_graph.objects[objId]
      return isPointSegment(obj)
    })

    if (startPointId === undefined) {
      return {
        error:
          'startPointId should be defined when snapping the first line point.',
      }
    }

    input.signal.throwIfAborted()
    const snapResult = await applyConstraintsForSnapTarget({
      segmentId: startPointId,
      target: snapTarget,
      rustContext,
      sketchId,
      settings,
    })
    if (snapResult.result === null) {
      return result
    }
    const appliedSnapResult = snapResult.result

    const segmentIds = result.sceneGraphDelta.new_objects.filter((objId) => {
      const obj = result.sceneGraphDelta.new_graph.objects[objId]
      return obj?.kind.type === 'Segment'
    })
    const constraintIds = snapResult.newObjectIds.filter((objId) => {
      const obj = appliedSnapResult.sceneGraphDelta.new_graph.objects[objId]
      return obj?.kind.type === 'Constraint'
    })

    return {
      kclSource: appliedSnapResult.kclSource,
      sceneGraphDelta: {
        ...appliedSnapResult.sceneGraphDelta,
        new_objects: [
          ...result.sceneGraphDelta.new_objects,
          ...snapResult.newObjectIds,
        ],
      },
      newlyAddedEntities: {
        segmentIds,
        constraintIds,
      },
    }
  } catch (error) {
    input.signal.throwIfAborted()
    return {
      error: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}

export const commitLine = async (input: {
  signal: AbortSignal
  pointData: [number, number]
  id: number
  snapTarget?: SnapTarget
  isDoubleClick?: boolean
  rustContext: RustContext
  fileSettings: KclSettingsAnnotation
  sketchId: number
}): Promise<
  | {
      kclSource: SourceDelta
      sceneGraphDelta: SceneGraphDelta
      checkpointId?: number | null
      lastPointId?: number
    }
  | {
      error: string
    }
> => {
  const {
    pointData,
    id,
    snapTarget,
    isDoubleClick,
    rustContext,
    fileSettings,
    sketchId,
  } = input
  const [x, y] = pointData
  const units = baseUnitToNumericSuffix(fileSettings.defaultLengthUnit)
  const settings = jsAppSettings(rustContext.settingsActor)

  try {
    // Note: x and y come from intersectionPoint.unscaledTwoD which is in world coordinates, and always mm
    const segmentCtor: SegmentCtor = {
      type: 'Point',
      position: {
        x: { type: 'Var', value: x, units },
        y: { type: 'Var', value: y, units },
      },
    }
    const coincidentSegments = getCoincidentSegmentsForSnapTarget(
      id,
      snapTarget
    )

    // Call the editSegments method to update the point position
    const result = await rustContext.editSegments(
      0,
      sketchId,
      [
        {
          id,
          ctor: segmentCtor,
        },
      ],
      settings,
      coincidentSegments === null
    )

    let latestKclSource = result.kclSource
    let latestSceneGraphDelta = result.sceneGraphDelta
    let latestCheckpointId = result.checkpointId
    let snapConstraintNewObjects: Array<number> = []

    input.signal.throwIfAborted()
    const snapResult = await applyConstraintsForSnapTarget({
      segmentId: id,
      target: snapTarget,
      rustContext,
      sketchId,
      settings,
      createCheckpoint: true,
    })
    if (snapResult.result !== null) {
      latestKclSource = snapResult.result.kclSource
      latestSceneGraphDelta = snapResult.result.sceneGraphDelta
      latestCheckpointId = snapResult.result.checkpointId
      snapConstraintNewObjects = snapResult.newObjectIds
    }

    // Stop chaining lines when snapping to a point that is an end point of a line/arc
    const hasNewCoincidentSnapConstraintToNonOriginPoint =
      snapTarget?.type === 'point' &&
      snapConstraintNewObjects.some((objId) => {
        const obj = latestSceneGraphDelta.new_graph.objects[objId]

        // First make sure this is a new coincident constraint
        if (
          isConstraint(obj, 'Coincident') &&
          obj.kind.constraint.segments.includes(snapTarget.id)
        ) {
          // Then check the snapped point is at the end of a line or arc
          const point = latestSceneGraphDelta.new_graph.objects[snapTarget.id]
          if (isPointSegment(point)) {
            const owner = point.kind.segment.owner
              ? latestSceneGraphDelta.new_graph.objects[
                  point.kind.segment.owner
                ]
              : null
            if (isLineSegment(owner) || isArcSegment(owner)) {
              if (
                owner.kind.segment.start === snapTarget.id ||
                owner.kind.segment.end === snapTarget.id
              ) {
                return true
              }
            }
          }
        }
      })

    return {
      kclSource: latestKclSource,
      sceneGraphDelta: {
        ...latestSceneGraphDelta,
        new_objects: [
          ...result.sceneGraphDelta.new_objects,
          ...snapConstraintNewObjects,
        ],
      },
      checkpointId: latestCheckpointId,
      lastPointId:
        !hasNewCoincidentSnapConstraintToNonOriginPoint &&
        isDoubleClick !== true
          ? id
          : undefined,
    }
  } catch (error) {
    input.signal.throwIfAborted()
    return {
      error: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}

export const constrainDraftLine = async (input: {
  signal: AbortSignal
  plan: DraftLineConstraintPlan
  draftEntities: DraftEntities
  rustContext: RustContext
  sketchId: number
}): Promise<
  | {
      kclSource: SourceDelta
      sceneGraphDelta: SceneGraphDelta
      draftEntities: DraftEntities
    }
  | {
      error: string
    }
> => {
  const { plan, draftEntities, rustContext, sketchId } = input
  const settings = jsAppSettings(rustContext.settingsActor)

  try {
    let result = null
    if (plan.deleteConstraintIds.length > 0) {
      result = await rustContext.deleteObjects(
        0,
        sketchId,
        plan.deleteConstraintIds,
        [],
        settings
      )
    }

    let addedConstraintId: number | undefined
    if (plan.constraint) {
      input.signal.throwIfAborted()
      const addResult = await rustContext.addConstraint(
        0,
        sketchId,
        plan.constraint,
        settings
      )
      addedConstraintId = addResult.sceneGraphDelta.new_objects.find((objId) =>
        isConstraint(addResult.sceneGraphDelta.new_graph.objects[objId])
      )
      result = addResult
    }

    if (!result) {
      return { error: 'No constraint change to apply to draft line.' }
    }

    const constraintIds = draftEntities.constraintIds.filter(
      (id) => !plan.deleteConstraintIds.includes(id)
    )
    if (addedConstraintId !== undefined) {
      constraintIds.push(addedConstraintId)
    }

    return {
      kclSource: result.kclSource,
      sceneGraphDelta: result.sceneGraphDelta,
      draftEntities: {
        segmentIds: draftEntities.segmentIds,
        constraintIds,
      },
    }
  } catch (error) {
    input.signal.throwIfAborted()
    return {
      error: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}

export const startNextDraftLine = async (input: {
  signal: AbortSignal
  lastPointId?: number
  sceneGraphDelta?: SceneGraphDelta
  draftPointData: [number, number]
  rustContext: RustContext
  fileSettings: KclSettingsAnnotation
  sketchId: number
}): Promise<
  | {
      kclSource: SourceDelta
      sceneGraphDelta: SceneGraphDelta
      newLineEndPointId?: number
      newlyAddedEntities?: {
        segmentIds: Array<number>
        constraintIds: Array<number>
      }
    }
  | {
      error: string
    }
> => {
  const {
    lastPointId,
    sceneGraphDelta,
    draftPointData,
    rustContext,
    fileSettings,
    sketchId,
  } = input

  if (lastPointId === undefined) {
    return {
      error: 'lastPointId should be defined when starting the next draft line.',
    }
  }

  const graphPoint = sceneGraphDelta?.new_graph.objects[lastPointId]
  if (!isPointSegment(graphPoint)) {
    return {
      error:
        'lastPointId should resolve to a point segment when starting the next draft line.',
    }
  }

  const [startX, startY] = pointToCoords2d(graphPoint)
  const [endX, endY] = draftPointData
  const units = baseUnitToNumericSuffix(fileSettings.defaultLengthUnit)
  const settings = jsAppSettings(rustContext.settingsActor)

  try {
    const newLineCtor: SegmentCtor = {
      type: 'Line',
      start: {
        x: { type: 'Var', value: startX, units },
        y: { type: 'Var', value: startY, units },
      },
      end: {
        x: { type: 'Var', value: endX, units },
        y: { type: 'Var', value: endY, units },
      },
    }

    await rustContext.prepareForSketchInsertion()
    input.signal.throwIfAborted()
    const chainResult = await rustContext.chainSegment(
      0,
      sketchId,
      lastPointId,
      newLineCtor,
      'line-segment',
      settings
    )

    const newLine = chainResult.sceneGraphDelta.new_objects.find((objId) => {
      const obj = chainResult.sceneGraphDelta.new_graph.objects[objId]
      return isLineSegment(obj)
    })

    let newLineEndPointId: number | undefined
    if (newLine !== undefined) {
      const lineObj = chainResult.sceneGraphDelta.new_graph.objects[newLine]
      if (isLineSegment(lineObj)) {
        newLineEndPointId = lineObj.kind.segment.end
      }
    }

    const constraintId = chainResult.sceneGraphDelta.new_objects.find(
      (objId) => {
        const obj = chainResult.sceneGraphDelta.new_graph.objects[objId]
        return obj?.kind.type === 'Constraint'
      }
    )

    const newlyAddedEntities: {
      segmentIds: Array<number>
      constraintIds: Array<number>
    } = {
      segmentIds: [],
      constraintIds: [],
    }

    if (newLine !== undefined) {
      newlyAddedEntities.segmentIds.push(newLine)
    }
    if (constraintId !== undefined) {
      newlyAddedEntities.constraintIds.push(constraintId)
    }

    return {
      kclSource: chainResult.kclSource,
      sceneGraphDelta: chainResult.sceneGraphDelta,
      newLineEndPointId,
      newlyAddedEntities,
    }
  } catch (error) {
    input.signal.throwIfAborted()
    return {
      error: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}
