import type { ApiObject, SegmentCtor } from '@rust/kcl-lib/bindings/FrontendApi'
import type { Coords2d } from '@src/lang/util'
import {
  baseUnitToNumericSuffix,
  distanceBetweenPoint2DExpr,
} from '@src/lang/wasm'
import { SKETCH_FILE_VERSION } from '@src/lib/constants'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import { roundOff } from '@src/lib/utils'
import {
  distance2d,
  distancePointToLine2d,
  linesAreParallel,
} from '@src/lib/utils2d'
import {
  buildCircularSizeDimensionConstraintInput,
  getLinePoints,
  isArcSegment,
  isCircleSegment,
  isControlPointSplineSegment,
  isLineSegment,
  isOwnedLineSegment,
  isPointSegment,
  pointToCoords2d,
} from '@src/machines/sketchSolve/constraints/constraintUtils'
import { toastSketchSolveError } from '@src/machines/sketchSolve/sketchSolveErrors'
import {
  buildSegmentCtorFromObject,
  getObjectSelectionIds,
  ORIGIN_TARGET,
  type SketchSolveContext,
  type SolveActionArgs,
  sendToActorIfActive,
} from '@src/machines/sketchSolve/sketchSolveImpl'
import { applyOrEquipConstraintToolFromToolbar } from '@src/machines/sketchSolve/tools/constraintToolbarAction'
import { type ConstraintToolName } from '@src/machines/sketchSolve/tools/constraintToolModel'
import type { ConstraintSegment } from '@src/machines/sketchSolve/types'

const DEFAULT_DISTANCE_FALLBACK = 5
function sendToolbarConstraintOutcome(
  self: SolveActionArgs['self'],
  result:
    | Awaited<ReturnType<SketchSolveContext['rustContext']['addConstraint']>>
    | undefined,
  keepSelection = false
) {
  if (result) {
    sendToActorIfActive(self, {
      type: 'update selected ids',
      data: keepSelection
        ? { duringAreaSelectIds: [] }
        : { selectedIds: [], duringAreaSelectIds: [] },
    })
    sendToActorIfActive(self, {
      type: 'update sketch outcome',
      data: {
        sourceDelta: result.kclSource,
        sceneGraphDelta: result.sceneGraphDelta,
        checkpointId: result.checkpointId ?? null,
      },
    })
  }
}

async function runSketchSolveToolbarAction(
  description: string,
  action: () => Promise<void>
) {
  try {
    await action()
  } catch (error) {
    console.error(`Failed to ${description}:`, error)
    toastSketchSolveError(error, `Failed to ${description}`)
  }
}

function getSelectionPointCoords(
  selection: ApiObject | typeof ORIGIN_TARGET | undefined
): Coords2d | null {
  if (selection === ORIGIN_TARGET) {
    return [0, 0]
  }
  if (!isPointSegment(selection)) {
    return null
  }
  return pointToCoords2d(selection)
}

function getPointCoordsById(objects: ApiObject[], pointId: number) {
  const point = objects[pointId]
  return getSelectionPointCoords(point)
}

function getCircularCoords(
  objects: ApiObject[],
  circular: ApiObject | undefined
): { center: Coords2d; radius: number } | null {
  if (!isArcSegment(circular) && !isCircleSegment(circular)) {
    return null
  }

  const center = getPointCoordsById(objects, circular.kind.segment.center)
  const start = getPointCoordsById(objects, circular.kind.segment.start)
  if (!center || !start) {
    return null
  }

  return {
    center,
    radius: distance2d(start, center),
  }
}

function pointToCircularDistance(
  point: Coords2d,
  circular: { center: Coords2d; radius: number }
) {
  return Math.abs(distance2d(point, circular.center) - circular.radius)
}

function getCurrentDistanceBetweenSelections(
  first: ApiObject | typeof ORIGIN_TARGET,
  second: ApiObject | typeof ORIGIN_TARGET,
  objects: ApiObject[]
) {
  const point1 = getSelectionPointCoords(first)
  const point2 = getSelectionPointCoords(second)
  if (point1 && point2) {
    return distance2d(point2, point1)
  }

  const firstObject = first === ORIGIN_TARGET ? undefined : first
  const secondObject = second === ORIGIN_TARGET ? undefined : second
  const firstLine = getLinePoints(firstObject, objects)
  const secondLine = getLinePoints(secondObject, objects)
  const firstCircular = getCircularCoords(objects, firstObject)
  const secondCircular = getCircularCoords(objects, secondObject)

  if (point1 && secondLine) {
    return distancePointToLine2d(point1, secondLine)
  }

  if (firstLine && point2) {
    return distancePointToLine2d(point2, firstLine)
  }

  if (point1 && secondCircular) {
    return pointToCircularDistance(point1, secondCircular)
  }

  if (firstCircular && point2) {
    return pointToCircularDistance(point2, firstCircular)
  }

  if (firstLine && secondCircular) {
    const centerDistance = distancePointToLine2d(
      secondCircular.center,
      firstLine
    )
    return centerDistance === null
      ? null
      : Math.abs(centerDistance - secondCircular.radius)
  }

  if (firstCircular && secondLine) {
    const centerDistance = distancePointToLine2d(
      firstCircular.center,
      secondLine
    )
    return centerDistance === null
      ? null
      : Math.abs(centerDistance - firstCircular.radius)
  }

  if (firstCircular && secondCircular) {
    return Math.abs(
      distance2d(firstCircular.center, secondCircular.center) -
        firstCircular.radius -
        secondCircular.radius
    )
  }

  if (firstLine && secondLine && linesAreParallel(firstLine, secondLine)) {
    return distancePointToLine2d(firstLine[0], secondLine)
  }

  return null
}

export function applyConstraint(
  { self, context }: SolveActionArgs,
  toolName: ConstraintToolName,
  keepSelection: boolean
) {
  void runSketchSolveToolbarAction(`apply ${toolName}`, async () => {
    const result = await applyOrEquipConstraintToolFromToolbar({
      toolName,
      selectedIds: context.selectedIds,
      objects:
        context.sketchExecOutcome?.sceneGraphDelta.new_graph.objects || [],
      rustContext: context.rustContext,
      sketchId: context.sketchId,
      settings: jsAppSettings(context.kclManager.systemDeps.settings),
      equipConstraintTool: (nextToolName) => {
        sendToActorIfActive(self, {
          type: 'equip tool',
          data: { tool: nextToolName },
        })
      },
    })

    if (result.type === 'applied') {
      sendToolbarConstraintOutcome(self, result.result, keepSelection)
    }
  })
}

export function applyDimension(
  { self, context }: SolveActionArgs,
  event: { keepSelection?: boolean }
) {
  void runSketchSolveToolbarAction('add a dimension constraint', async () => {
    const keepSelection = event.keepSelection ?? false
    // TODO this is not how coincident should operate long term, as it should be an equipable tool
    const segmentsToConstrain = [...context.selectedIds]
    const objects =
      context.sketchExecOutcome?.sceneGraphDelta.new_graph.objects || []
    const currentSelections = segmentsToConstrain
      .map((id) => (id === ORIGIN_TARGET ? ORIGIN_TARGET : objects[id]))
      .filter(Boolean)
    let distance = DEFAULT_DISTANCE_FALLBACK
    const units = baseUnitToNumericSuffix(
      context.kclManager.fileSettings.defaultLengthUnit
    )

    if (currentSelections.length === 0) {
      sendToActorIfActive(self, {
        type: 'equip tool',
        data: { tool: 'dimensionTool' },
        keepSelection,
      })
      return
    }

    if (currentSelections.length === 2) {
      const first = currentSelections[0]
      const second = currentSelections[1]
      const firstObject = first === ORIGIN_TARGET ? undefined : first
      const secondObject = second === ORIGIN_TARGET ? undefined : second
      const firstSupportsPlacement =
        first === ORIGIN_TARGET ||
        isLineSegment(firstObject) ||
        isPointSegment(firstObject)
      const secondSupportsPlacement =
        second === ORIGIN_TARGET ||
        isLineSegment(secondObject) ||
        isPointSegment(secondObject)
      if (firstSupportsPlacement && secondSupportsPlacement) {
        sendToActorIfActive(self, {
          type: 'equip tool',
          data: { tool: 'dimensionTool' },
          keepSelection,
        })
        return
      }

      const currentDistance = getCurrentDistanceBetweenSelections(
        first,
        second,
        objects
      )
      if (currentDistance !== null) {
        distance = roundOff(currentDistance)
      } else {
        const point1 = getSelectionPointCoords(first)
        const point2 = getSelectionPointCoords(second)
        if (point1 && point2) {
          distance = roundOff(distance2d(point2, point1))
        }
      }
    } else if (currentSelections.length === 1) {
      const first = currentSelections[0]
      const firstObject = first === ORIGIN_TARGET ? undefined : first
      if (isArcSegment(firstObject) || isCircleSegment(firstObject)) {
        // Calculate radius for circular segment from its center and start point.
        const centerPoint =
          context.sketchExecOutcome?.sceneGraphDelta.new_graph.objects[
            firstObject.kind.segment.center
          ]
        const startPoint =
          context.sketchExecOutcome?.sceneGraphDelta.new_graph.objects[
            firstObject.kind.segment.start
          ]
        if (isPointSegment(centerPoint) && isPointSegment(startPoint)) {
          const point1 = {
            x: centerPoint.kind.segment.position.x,
            y: centerPoint.kind.segment.position.y,
          }
          const point2 = {
            x: startPoint.kind.segment.position.x,
            y: startPoint.kind.segment.position.y,
          }
          const distanceResult = distanceBetweenPoint2DExpr(
            point1,
            point2,
            await context.kclManager.wasmInstancePromise
          )
          if (!(distanceResult instanceof Error)) {
            distance = roundOff(distanceResult.distance)
          }
        }
        const constraint = buildCircularSizeDimensionConstraintInput({
          segment: firstObject,
          radius: distance,
          units,
        })
        if (!constraint) {
          return
        }
        const result = await context.rustContext.addConstraint(
          0,
          context.sketchId,
          constraint,
          jsAppSettings(context.kclManager.systemDeps.settings),
          true
        )
        sendToolbarConstraintOutcome(self, result, keepSelection)
        return
      } else if (isLineSegment(firstObject)) {
        // Calculate distance for line segment from its endpoints
        const startPoint =
          context.sketchExecOutcome?.sceneGraphDelta.new_graph.objects[
            firstObject.kind.segment.start
          ]
        const endPoint =
          context.sketchExecOutcome?.sceneGraphDelta.new_graph.objects[
            firstObject.kind.segment.end
          ]
        if (isPointSegment(startPoint) && isPointSegment(endPoint)) {
          const point1 = {
            x: startPoint.kind.segment.position.x,
            y: startPoint.kind.segment.position.y,
          }
          const point2 = {
            x: endPoint.kind.segment.position.x,
            y: endPoint.kind.segment.position.y,
          }
          const distanceResult = distanceBetweenPoint2DExpr(
            point1,
            point2,
            await context.kclManager.wasmInstancePromise
          )
          if (!(distanceResult instanceof Error)) {
            distance = roundOff(distanceResult.distance)
          }
        }
      }
    }
    // distance() accepts two points: when user selects one line, pass its endpoints
    const firstSelection =
      currentSelections.length === 1 && currentSelections[0] !== ORIGIN_TARGET
        ? currentSelections[0]
        : undefined
    const pointsForDistance: ConstraintSegment[] =
      currentSelections.length === 1 && isLineSegment(firstSelection)
        ? [firstSelection.kind.segment.start, firstSelection.kind.segment.end]
        : segmentsToConstrain.map(
            (id): ConstraintSegment => (id === ORIGIN_TARGET ? 'ORIGIN' : id)
          )
    const result = await context.rustContext.addConstraint(
      0,
      context.sketchId,
      {
        type: 'Distance',
        distance: { value: distance, units },
        segments: pointsForDistance,
        source: {
          expr: distance.toString(),
          is_literal: true,
        },
      },
      jsAppSettings(context.kclManager.systemDeps.settings),
      true
    )
    sendToolbarConstraintOutcome(self, result, keepSelection)
  })
}

export function toggleConstruction(
  { self, context }: SolveActionArgs,
  event: { keepSelection?: boolean }
) {
  void runSketchSolveToolbarAction('toggle construction geometry', async () => {
    const keepSelection = event.keepSelection ?? false
    const selectedIds = getObjectSelectionIds(context.selectedIds)
    const objects =
      context.sketchExecOutcome?.sceneGraphDelta.new_graph.objects || []

    if (selectedIds.length === 0) {
      return
    }

    const segmentsToEdit: Array<{
      id: number
      ctor: SegmentCtor
    }> = []

    for (const id of selectedIds) {
      const obj = objects[id]
      if (!obj || obj.kind.type !== 'Segment') {
        continue
      }

      if (
        obj.kind.segment.type !== 'Line' &&
        obj.kind.segment.type !== 'Arc' &&
        obj.kind.segment.type !== 'Circle' &&
        obj.kind.segment.type !== 'ControlPointSpline'
      ) {
        continue
      }

      if (isOwnedLineSegment(obj)) {
        continue
      }

      const baseCtor = buildSegmentCtorFromObject(obj, objects)
      if (!baseCtor) {
        continue
      }

      const currentConstruction =
        isLineSegment(obj) ||
        isArcSegment(obj) ||
        isCircleSegment(obj) ||
        isControlPointSplineSegment(obj)
          ? obj.kind.segment.construction
          : false

      const newConstruction = !currentConstruction

      if (baseCtor.type === 'Line') {
        segmentsToEdit.push({
          id,
          ctor: {
            ...baseCtor,
            construction: newConstruction,
          },
        })
      } else if (baseCtor.type === 'Arc') {
        segmentsToEdit.push({
          id,
          ctor: {
            ...baseCtor,
            construction: newConstruction,
          },
        })
      } else if (baseCtor.type === 'Circle') {
        segmentsToEdit.push({
          id,
          ctor: {
            ...baseCtor,
            construction: newConstruction,
          },
        })
      } else if (baseCtor.type === 'ControlPointSpline') {
        segmentsToEdit.push({
          id,
          ctor: {
            ...baseCtor,
            construction: newConstruction,
          },
        })
      }
    }

    if (segmentsToEdit.length === 0) {
      return
    }

    const result = await context.rustContext
      .editSegments(
        0,
        context.sketchId,
        segmentsToEdit,
        jsAppSettings(context.kclManager.systemDeps.settings),
        true,
        []
      )
      .catch((err) => {
        console.error('failed to toggle construction geometry', err)
        toastSketchSolveError(err)
        return null
      })

    if (result) {
      sendToActorIfActive(self, {
        type: 'update selected ids',
        data: keepSelection
          ? { duringAreaSelectIds: [] }
          : { selectedIds: [], duringAreaSelectIds: [] },
      })
      sendToActorIfActive(self, {
        type: 'update sketch outcome',
        data: {
          sourceDelta: result.kclSource,
          sceneGraphDelta: result.sceneGraphDelta,
          checkpointId: result.checkpointId ?? null,
        },
      })
    }
  })
}

export function deleteSelected({ self, context }: SolveActionArgs) {
  void (async () => {
    const selectedIds = getObjectSelectionIds(context.selectedIds)

    if (selectedIds.length === 0) {
      return
    }

    const objects =
      context.sketchExecOutcome?.sceneGraphDelta.new_graph.objects || []
    const constraintIds: number[] = []
    const segmentIds: number[] = []
    for (const id of selectedIds) {
      const obj = objects[id]
      if (obj?.kind.type === 'Constraint') {
        constraintIds.push(id)
      } else {
        segmentIds.push(id)
      }
    }

    const result = await context.rustContext
      .deleteObjects(
        SKETCH_FILE_VERSION,
        context.sketchId,
        constraintIds,
        segmentIds,
        jsAppSettings(context.kclManager.systemDeps.settings),
        true
      )
      .catch((err) => {
        console.error('failed to delete objects', err)
        toastSketchSolveError(err)
        return null
      })

    if (result) {
      sendToActorIfActive(self, {
        type: 'update selected ids',
        data: { selectedIds: [], duringAreaSelectIds: [] },
      })

      sendToActorIfActive(self, {
        type: 'update sketch outcome',
        data: {
          sourceDelta: result.kclSource,
          sceneGraphDelta: result.sceneGraphDelta,
          checkpointId: result.checkpointId ?? null,
        },
      })
    }
  })()
}
