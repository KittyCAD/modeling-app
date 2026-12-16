import type {
  SceneGraphDelta,
  SegmentCtor,
  SourceDelta,
} from '@rust/kcl-lib/bindings/FrontendApi'
import { calculate_circle_from_3_points } from '@src/lib/wasm_lib_wrapper'
import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import type { KclManager } from '@src/lang/KclManager'
import type { Coords2d } from '@src/lang/util'
import { baseUnitToNumericSuffix } from '@src/lang/wasm'
import type RustContext from '@src/lib/rustContext'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import { getAngleDiff, lerp2d, subVec } from '@src/lib/utils2d'
import {
  isArcSegment,
  isPointSegment,
} from '@src/machines/sketchSolve/constraints/constraintUtils'
import type { SketchSolveMachineEvent } from '@src/machines/sketchSolve/sketchSolveImpl'
import {
  type SnapTarget,
  applyConstraintsForSnapTarget,
} from '@src/machines/sketchSolve/snapping'
import type { BaseToolEvent } from '@src/machines/sketchSolve/tools/sharedToolTypes'
import {
  clearToolSnappingState,
  getBestSnappingCandidate,
  sendHoveredSnappingCandidate,
  updateToolSnappingPreview,
} from '@src/machines/sketchSolve/tools/toolSnappingUtils'
import type { ActionArgs, AssignArgs, ProvidedActor } from 'xstate'
import {
  placementDecimals,
  placementSettings,
  pointPlacementSettings,
} from '@src/lib/rustContext/sketchWriteSettings'

export const TOOL_ID = 'Three-point arc tool'
export const ADDING_FIRST_POINT = `xstate.done.actor.0.${TOOL_ID}.Adding first point`
export const ADDING_SECOND_POINT = `xstate.done.actor.0.${TOOL_ID}.Adding second point`
export const CREATING_ARC = `xstate.done.actor.0.${TOOL_ID}.Creating arc`
export const FINALIZING_ARC = `xstate.done.actor.0.${TOOL_ID}.Finalizing arc`

const EPSILON = 1e-8

type AddDraftPointOutput = {
  kclSource: SourceDelta
  sceneGraphDelta: SceneGraphDelta
  pointId: number
  point: Coords2d
  snapTarget?: SnapTarget
  checkpointId?: number | null
}

type CreateArcOutput = {
  kclSource: SourceDelta
  sceneGraphDelta: SceneGraphDelta
  arcId: number
  checkpointId?: number | null
}

type ErrorOutput = {
  error: string
}

type ToolDoneOutput = {
  kclSource: SourceDelta
  sceneGraphDelta: SceneGraphDelta
  pointId?: number
  point?: Coords2d
  snapTarget?: SnapTarget
  arcId?: number
  checkpointId?: number | null
}

export type ToolEvents =
  | BaseToolEvent
  | {
      type: 'add point'
      data: Coords2d
      clickNumber?: 1 | 2 | 3
      snapTarget?: SnapTarget
    }
  | {
      type:
        | typeof ADDING_FIRST_POINT
        | typeof ADDING_SECOND_POINT
        | typeof CREATING_ARC
        | typeof FINALIZING_ARC
      output: ToolDoneOutput
    }

export type ToolContext = {
  startPoint?: Coords2d
  startPointId?: number
  firstClickSnapTarget?: SnapTarget
  throughPointSnapTarget?: SnapTarget
  throughPoint?: Coords2d
  throughPointId?: number
  arcId?: number
  arcStartPointId?: number
  arcEndPointId?: number
  sceneInfra: SceneInfra
  rustContext: RustContext
  kclManager: KclManager
  sketchId: number
}

export type ToolActionArgs = ActionArgs<ToolContext, ToolEvents, ToolEvents>

type ToolAssignArgs<TActor extends ProvidedActor = any> = AssignArgs<
  ToolContext,
  ToolEvents,
  ToolEvents,
  TActor
>

function collectDraftSegmentIds(ids: Array<number | undefined>): Array<number> {
  return [...new Set(ids.filter((id): id is number => id !== undefined))]
}

function sendDraftEntitiesToParent({
  self,
  segmentIds,
}: {
  self: ToolActionArgs['self']
  segmentIds: Array<number>
}) {
  if (segmentIds.length === 0) return
  const sendData: SketchSolveMachineEvent = {
    type: 'set draft entities',
    data: { segmentIds, constraintIds: [] },
  }
  self._parent?.send(sendData)
}

function findThreePointArcCenter({
  startPoint,
  endPoint,
  throughPoint,
}: {
  startPoint: Coords2d
  endPoint: Coords2d
  throughPoint: Coords2d
}): Coords2d | null {
  const { center_x, center_y, radius } = calculate_circle_from_3_points(
    startPoint[0],
    startPoint[1],
    endPoint[0],
    endPoint[1],
    throughPoint[0],
    throughPoint[1]
  )

  if (
    !Number.isFinite(center_x) ||
    !Number.isFinite(center_y) ||
    !Number.isFinite(radius) ||
    radius < EPSILON
  ) {
    return null
  }

  return [center_x, center_y]
}

function resolveThreePointArcDirection({
  centerPoint,
  startPoint,
  endPoint,
  throughPoint,
}: {
  centerPoint: Coords2d
  startPoint: Coords2d
  endPoint: Coords2d
  throughPoint: Coords2d
}): 'ccw' | 'cw' {
  const startFromCenter = subVec(startPoint, centerPoint)
  const endFromCenter = subVec(endPoint, centerPoint)
  const throughFromCenter = subVec(throughPoint, centerPoint)

  const startAngle = Math.atan2(startFromCenter[1], startFromCenter[0])
  const endAngle = Math.atan2(endFromCenter[1], endFromCenter[0])
  const throughAngle = Math.atan2(throughFromCenter[1], throughFromCenter[0])

  const endSpan = getAngleDiff(startAngle, endAngle, true)
  const throughSpan = getAngleDiff(startAngle, throughAngle, true)
  const throughIsOnArc = throughSpan <= endSpan + EPSILON

  return throughIsOnArc ? 'ccw' : 'cw'
}

function arcWriteSettings(
  settings: ReturnType<typeof jsAppSettings>,
  startTarget?: SnapTarget,
  throughTarget?: SnapTarget,
  endTarget?: SnapTarget
) {
  const start = placementDecimals(startTarget)
  const end = placementDecimals(endTarget)
  // The center is calculated from all three clicks.
  const center = Math.max(start, placementDecimals(throughTarget), end)
  return pointPlacementSettings(settings, { start, center, end })
}

async function editArcWithThreePoints({
  firstClickSnapTarget,
  throughPointSnapTarget,
  lastClickSnapTarget,
  arcId,
  startPoint,
  endPoint,
  throughPoint,
  rustContext,
  kclManager,
  sketchId,
  settings,
  commitSolverResults = true,
}: {
  arcId: number
  startPoint: Coords2d
  endPoint: Coords2d
  throughPoint: Coords2d
  rustContext: RustContext
  kclManager: KclManager
  sketchId: number
  settings: Awaited<ReturnType<typeof jsAppSettings>>
  firstClickSnapTarget?: SnapTarget
  throughPointSnapTarget?: SnapTarget
  lastClickSnapTarget?: SnapTarget
  commitSolverResults?: boolean
}): Promise<
  | {
      kclSource: SourceDelta
      sceneGraphDelta: SceneGraphDelta
      checkpointId?: number | null
    }
  | ErrorOutput
> {
  const centerPoint = findThreePointArcCenter({
    startPoint,
    endPoint,
    throughPoint,
  })
  if (!centerPoint) {
    return { error: 'Cannot create arc from collinear points' }
  }

  const direction = resolveThreePointArcDirection({
    centerPoint,
    startPoint,
    endPoint,
    throughPoint,
  })

  const units = baseUnitToNumericSuffix(
    kclManager.fileSettings.defaultLengthUnit
  )

  return rustContext.editSegments(
    0,
    sketchId,
    [
      {
        id: arcId,
        ctor: {
          type: 'Arc',
          center: {
            x: { type: 'Var', value: centerPoint[0], units },
            y: { type: 'Var', value: centerPoint[1], units },
          },
          start: {
            x: { type: 'Var', value: startPoint[0], units },
            y: { type: 'Var', value: startPoint[1], units },
          },
          end: {
            x: { type: 'Var', value: endPoint[0], units },
            y: { type: 'Var', value: endPoint[1], units },
          },
          direction,
        },
      },
    ],
    arcWriteSettings(
      settings,
      firstClickSnapTarget,
      throughPointSnapTarget,
      lastClickSnapTarget
    ),
    false,
    commitSolverResults ? undefined : [],
    commitSolverResults
  )
}

export function addFirstPointListener({ self, context }: ToolActionArgs) {
  context.sceneInfra.setCallbacks({
    onClick: (args) => {
      if (!args || args.mouseEvent.which !== 1) return
      const twoD = args.intersectionPoint?.twoD
      if (!twoD) return
      const mousePosition = [twoD.x, twoD.y] as Coords2d
      const snappingCandidate = getBestSnappingCandidate({
        self,
        sceneInfra: context.sceneInfra,
        sketchId: context.sketchId,
        mousePosition,
        mouseEvent: args.mouseEvent,
      })
      const [x, y] = snappingCandidate?.position ?? mousePosition
      self.send({
        type: 'add point',
        data: [x, y],
        clickNumber: 1,
        snapTarget: snappingCandidate?.target,
      })
    },
    onMove: (args) => {
      const twoD = args?.intersectionPoint?.twoD
      if (!twoD) {
        clearToolSnappingState({
          self,
          sceneInfra: context.sceneInfra,
        })
        return
      }

      const snappingCandidate = getBestSnappingCandidate({
        self,
        sceneInfra: context.sceneInfra,
        sketchId: context.sketchId,
        mousePosition: [twoD.x, twoD.y],
        mouseEvent: args.mouseEvent,
      })
      sendHoveredSnappingCandidate(self, snappingCandidate)
      updateToolSnappingPreview({
        sceneInfra: context.sceneInfra,
        target: snappingCandidate,
      })
    },
  })
}

export function addSecondPointListener({ self, context }: ToolActionArgs) {
  context.sceneInfra.setCallbacks({
    onClick: (args) => {
      if (!args || args.mouseEvent.which !== 1) return
      const twoD = args.intersectionPoint?.twoD
      if (!twoD) return
      const mousePosition = [twoD.x, twoD.y] as Coords2d
      const snappingCandidate = getBestSnappingCandidate({
        self,
        sceneInfra: context.sceneInfra,
        sketchId: context.sketchId,
        mousePosition,
        mouseEvent: args.mouseEvent,
        excludedPointIds:
          context.startPointId === undefined ? [] : [context.startPointId],
      })
      const [x, y] = snappingCandidate?.position ?? mousePosition
      self.send({
        type: 'add point',
        data: [x, y],
        clickNumber: 2,
        snapTarget: snappingCandidate?.target,
      })
    },
    onMove: (args) => {
      const twoD = args?.intersectionPoint?.twoD
      if (!twoD) {
        clearToolSnappingState({
          self,
          sceneInfra: context.sceneInfra,
        })
        return
      }

      const snappingCandidate = getBestSnappingCandidate({
        self,
        sceneInfra: context.sceneInfra,
        sketchId: context.sketchId,
        mousePosition: [twoD.x, twoD.y],
        mouseEvent: args.mouseEvent,
        excludedPointIds:
          context.startPointId === undefined ? [] : [context.startPointId],
      })
      sendHoveredSnappingCandidate(self, snappingCandidate)
      updateToolSnappingPreview({
        sceneInfra: context.sceneInfra,
        target: snappingCandidate,
      })
    },
  })
}

export function animateArcEndPointListener({ self, context }: ToolActionArgs) {
  const { startPoint, throughPoint, arcId } = context
  if (!startPoint || !throughPoint || !arcId) return

  let isEditInProgress = false
  let cachedSettings: Awaited<ReturnType<typeof jsAppSettings>> | null = null

  context.sceneInfra.setCallbacks({
    onMove: async (args) => {
      if (!args || isEditInProgress) return
      const twoD = args.intersectionPoint?.twoD
      if (!twoD) {
        clearToolSnappingState({
          self,
          sceneInfra: context.sceneInfra,
        })
        return
      }

      const mousePosition = [twoD.x, twoD.y] as Coords2d
      const snappingCandidate = getBestSnappingCandidate({
        self,
        sceneInfra: context.sceneInfra,
        sketchId: context.sketchId,
        mousePosition,
        mouseEvent: args.mouseEvent,
        excludedPointIds: [
          context.startPointId,
          context.throughPointId,
          context.arcStartPointId,
          context.arcEndPointId,
        ].filter((id): id is number => id !== undefined),
      })
      const endPoint = snappingCandidate?.position ?? mousePosition
      sendHoveredSnappingCandidate(self, snappingCandidate)
      updateToolSnappingPreview({
        sceneInfra: context.sceneInfra,
        target: snappingCandidate,
      })

      try {
        isEditInProgress = true
        if (!cachedSettings) {
          cachedSettings = jsAppSettings(context.rustContext.settingsActor)
        }

        const result = await editArcWithThreePoints({
          arcId,
          startPoint,
          endPoint,
          throughPoint,
          rustContext: context.rustContext,
          kclManager: context.kclManager,
          sketchId: context.sketchId,
          settings: cachedSettings,
          commitSolverResults: false,
          firstClickSnapTarget: context.firstClickSnapTarget,
          throughPointSnapTarget: context.throughPointSnapTarget,
          lastClickSnapTarget: snappingCandidate?.target,
        })
        if ('error' in result) return

        const sendData: SketchSolveMachineEvent = {
          type: 'update sketch outcome',
          data: {
            sourceDelta: result.kclSource,
            sceneGraphDelta: result.sceneGraphDelta,
            writeToDisk: false,
          },
        }
        self._parent?.send(sendData)
      } catch {
        // Ignore collinear preview positions while moving.
      } finally {
        isEditInProgress = false
      }
    },
    onClick: (args) => {
      if (!args || args.mouseEvent.which !== 1) return
      const twoD = args.intersectionPoint?.twoD
      if (!twoD) return
      const mousePosition = [twoD.x, twoD.y] as Coords2d
      const snappingCandidate = getBestSnappingCandidate({
        self,
        sceneInfra: context.sceneInfra,
        sketchId: context.sketchId,
        mousePosition,
        mouseEvent: args.mouseEvent,
        excludedPointIds: [
          context.startPointId,
          context.throughPointId,
          context.arcStartPointId,
          context.arcEndPointId,
        ].filter((id): id is number => id !== undefined),
      })
      const [x, y] = snappingCandidate?.position ?? mousePosition
      self.send({
        type: 'add point',
        data: [x, y],
        clickNumber: 3,
        snapTarget: snappingCandidate?.target,
      })
    },
  })
}

export function removePointListener({ context, self }: ToolActionArgs) {
  clearToolSnappingState({
    self,
    sceneInfra: context.sceneInfra,
  })
  context.sceneInfra.setCallbacks({
    onClick: () => {},
    onMove: () => {},
  })
}

export function sendResultToParent({ event, self }: ToolActionArgs) {
  if (!('output' in event) || !event.output) return

  const output = event.output
  if (!output.kclSource || !output.sceneGraphDelta) return

  const sendData: SketchSolveMachineEvent = {
    type: 'update sketch outcome',
    data: {
      sourceDelta: output.kclSource,
      sceneGraphDelta: output.sceneGraphDelta,
      checkpointId: output.checkpointId ?? null,
      ...(event.type !== FINALIZING_ARC ? { writeToDisk: false } : {}),
    },
  }
  self._parent?.send(sendData)
}

export function storeFirstPointResult({
  event,
  self,
}: ToolAssignArgs<any>): Partial<ToolContext> {
  if (!('output' in event) || !event.output) return {}

  const output = event.output
  if (output.pointId === undefined || !output.point) return {}

  sendDraftEntitiesToParent({
    self,
    segmentIds: collectDraftSegmentIds([output.pointId]),
  })

  return {
    startPoint: output.point,
    startPointId: output.pointId,
    firstClickSnapTarget: output.snapTarget,
  }
}

export function storeSecondPointResult({
  context,
  event,
  self,
}: ToolAssignArgs<any>): Partial<ToolContext> {
  if (!('output' in event) || !event.output) return {}

  const output = event.output
  if (output.pointId === undefined || !output.point) return {}

  sendDraftEntitiesToParent({
    self,
    segmentIds: collectDraftSegmentIds([context.startPointId, output.pointId]),
  })

  return {
    throughPoint: output.point,
    throughPointSnapTarget: output.snapTarget,
    throughPointId: output.pointId,
  }
}

export function storeCreatedArcResult({
  context,
  event,
  self,
}: ToolAssignArgs<any>): Partial<ToolContext> {
  if (!('output' in event) || !event.output) return {}

  const output = event.output
  if (output.arcId === undefined) return {}

  const arcObj = output.sceneGraphDelta?.new_graph.objects[output.arcId]
  const arcStartPointId = isArcSegment(arcObj)
    ? arcObj.kind.segment.start
    : undefined
  const arcEndPointId = isArcSegment(arcObj)
    ? arcObj.kind.segment.end
    : undefined

  sendDraftEntitiesToParent({
    self,
    segmentIds: collectDraftSegmentIds([
      context.startPointId,
      context.throughPointId,
      output.arcId,
    ]),
  })

  return {
    arcId: output.arcId,
    arcStartPointId,
    arcEndPointId,
  }
}

export async function addDraftPointActor({
  input,
}: {
  input:
    | {
        point: Coords2d
        snapTarget?: SnapTarget
        rustContext: RustContext
        kclManager: KclManager
        sketchId: number
      }
    | {
        error: string
      }
}): Promise<AddDraftPointOutput | { error: string }> {
  if ('error' in input) {
    return { error: input.error }
  }

  const { point, snapTarget, rustContext, kclManager, sketchId } = input
  const units = baseUnitToNumericSuffix(
    kclManager.fileSettings.defaultLengthUnit
  )
  const settings = jsAppSettings(rustContext.settingsActor)

  const result = await rustContext.addSegment(
    0,
    sketchId,
    {
      type: 'Point',
      position: {
        x: { type: 'Var', value: point[0], units },
        y: { type: 'Var', value: point[1], units },
      },
    },
    'three-point-arc-draft-point',
    placementSettings(settings, snapTarget)
  )

  const pointId = result.sceneGraphDelta.new_objects.find((objId) => {
    const obj = result.sceneGraphDelta.new_graph.objects[objId]
    return isPointSegment(obj)
  })
  if (pointId === undefined) {
    return { error: 'Failed to create draft point' }
  }

  const snapResult = await applyConstraintsForSnapTarget({
    segmentId: pointId,
    target: snapTarget,
    rustContext,
    sketchId,
    settings,
  })
  if (snapResult.result === null) {
    return {
      ...result,
      pointId,
      point,
      snapTarget,
    }
  }

  return {
    kclSource: snapResult.result.kclSource,
    sceneGraphDelta: {
      ...snapResult.result.sceneGraphDelta,
      new_objects: [
        ...result.sceneGraphDelta.new_objects,
        ...snapResult.newObjectIds,
      ],
    },
    pointId,
    point,
    snapTarget,
  }
}

export async function createArcActor({
  input,
}: {
  input:
    | {
        startPoint: Coords2d
        throughPoint: Coords2d
        firstClickSnapTarget?: SnapTarget
        throughPointSnapTarget?: SnapTarget
        rustContext: RustContext
        kclManager: KclManager
        sketchId: number
      }
    | {
        error: string
      }
}): Promise<CreateArcOutput | { error: string }> {
  if ('error' in input) {
    return { error: input.error }
  }

  const { startPoint, throughPoint, rustContext, kclManager, sketchId } = input
  const units = baseUnitToNumericSuffix(
    kclManager.fileSettings.defaultLengthUnit
  )
  const settings = jsAppSettings(rustContext.settingsActor)

  const midpoint = lerp2d(startPoint, throughPoint, 0.5)
  const segmentCtor: SegmentCtor = {
    type: 'Arc',
    start: {
      x: { type: 'Var', value: startPoint[0], units },
      y: { type: 'Var', value: startPoint[1], units },
    },
    end: {
      x: { type: 'Var', value: throughPoint[0], units },
      y: { type: 'Var', value: throughPoint[1], units },
    },
    center: {
      x: { type: 'Var', value: midpoint[0], units },
      y: { type: 'Var', value: midpoint[1], units },
    },
  }

  const result = await rustContext.addSegment(
    0,
    sketchId,
    segmentCtor,
    'three-point-arc-segment',
    arcWriteSettings(
      settings,
      input.firstClickSnapTarget,
      input.throughPointSnapTarget,
      input.throughPointSnapTarget
    )
  )

  const arcId = result.sceneGraphDelta.new_objects.find((objId) => {
    const obj = result.sceneGraphDelta.new_graph.objects[objId]
    return isArcSegment(obj)
  })
  if (arcId === undefined) {
    return { error: 'Failed to create draft arc' }
  }

  return {
    ...result,
    arcId,
  }
}

export async function finalizeArcActor({
  input,
}: {
  input:
    | {
        arcId: number
        startPoint: Coords2d
        startPointId?: number
        firstClickSnapTarget?: SnapTarget
        throughPoint: Coords2d
        throughPointId: number
        throughPointSnapTarget?: SnapTarget
        endPoint: Coords2d
        lastClickSnapTarget?: SnapTarget
        rustContext: RustContext
        kclManager: KclManager
        sketchId: number
      }
    | {
        error: string
      }
}): Promise<
  | {
      kclSource: SourceDelta
      sceneGraphDelta: SceneGraphDelta
      checkpointId?: number | null
    }
  | ErrorOutput
> {
  if ('error' in input) {
    return { error: input.error }
  }

  const {
    arcId,
    startPoint,
    startPointId,
    firstClickSnapTarget,
    throughPoint,
    throughPointId,
    endPoint,
    lastClickSnapTarget,
    rustContext,
    kclManager,
    sketchId,
  } = input

  const settings = jsAppSettings(rustContext.settingsActor)
  const editResult = await editArcWithThreePoints({
    firstClickSnapTarget,
    throughPointSnapTarget: input.throughPointSnapTarget,
    lastClickSnapTarget,
    arcId,
    startPoint,
    endPoint,
    throughPoint,
    rustContext,
    kclManager,
    sketchId,
    settings,
  })
  if ('error' in editResult) {
    return editResult
  }

  const editedArc = editResult.sceneGraphDelta.new_graph.objects[arcId]
  if (!isArcSegment(editedArc)) {
    return { error: 'Failed to find arc after final edit' }
  }

  const firstClickPointId = editedArc.kind.segment.start
  const lastClickPointId = editedArc.kind.segment.end

  const newObjects = [...editResult.sceneGraphDelta.new_objects]
  let latestKclSource = editResult.kclSource
  let latestSceneGraphDelta = editResult.sceneGraphDelta

  const snapTargets = [
    {
      segmentId: firstClickPointId,
      snapTarget: firstClickSnapTarget,
    },
    {
      segmentId: lastClickPointId,
      snapTarget: lastClickSnapTarget,
    },
  ].filter(
    (
      target
    ): target is { segmentId: number; snapTarget: NonNullable<SnapTarget> } =>
      target.snapTarget != null
  )

  for (const { segmentId, snapTarget } of snapTargets) {
    const snapResult = await applyConstraintsForSnapTarget({
      segmentId,
      target: snapTarget,
      rustContext,
      sketchId,
      settings,
    })
    if (snapResult.result !== null) {
      latestKclSource = snapResult.result.kclSource
      latestSceneGraphDelta = snapResult.result.sceneGraphDelta
      newObjects.push(...snapResult.newObjectIds)
    }
  }

  const draftPointIds = Array.from(
    new Set(
      [startPointId, throughPointId].filter(
        (pointId): pointId is number => pointId !== undefined
      )
    )
  )

  if (draftPointIds.length === 0) {
    return {
      kclSource: latestKclSource,
      sceneGraphDelta: {
        ...latestSceneGraphDelta,
        new_objects: newObjects,
      },
      checkpointId: null,
    }
  }

  const deleteResult = await rustContext.deleteObjects(
    0,
    sketchId,
    [],
    draftPointIds,
    settings,
    true
  )

  return {
    kclSource: deleteResult.kclSource,
    sceneGraphDelta: {
      ...deleteResult.sceneGraphDelta,
      new_objects: [...newObjects, ...deleteResult.sceneGraphDelta.new_objects],
    },
    checkpointId: deleteResult.checkpointId ?? null,
  }
}
