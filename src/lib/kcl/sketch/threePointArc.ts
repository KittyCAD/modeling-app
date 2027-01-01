import * as Effect from 'effect/Effect'
import { SketchSession, nativeEdit } from '@src/lib/kcl/sketch/interaction'
import { arcCtor } from '@src/lib/kcl/sketch/arcGeometry'
import type {
  SceneGraphDelta,
  SourceDelta,
} from '@rust/kcl-lib/bindings/FrontendApi'
import type { ModuleType } from '@src/lib/wasmRuntime'
import type {
  SketchHost,
  SketchTool,
  SketchEdit,
} from '@src/lib/kcl/sketch/workflow'
import { TOOLBAR_COMMAND_IDS } from '@src/registry/extensions/commands/toolbarCommandIds'

import type { Coords2d } from '@src/lang/util'
import { baseUnitToNumericSuffix } from '@src/lang/wasm'
import type RustContext from '@src/lib/rustContext'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import {
  distancePointToLine2d,
  getAngleDiff,
  lerp2d,
  subVec,
} from '@src/lib/utils2d'
import {
  isArcSegment,
  isPointSegment,
} from '@src/machines/sketchSolve/constraints/constraintUtils'

import {
  type SnapTarget,
  applyConstraintsForSnapTarget,
} from '@src/machines/sketchSolve/snapping'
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

function findThreePointArcCenter(
  {
    calculate_circle_from_3_points,
  }: Pick<ModuleType, 'calculate_circle_from_3_points'>,
  {
    startPoint,
    endPoint,
    throughPoint,
  }: {
    startPoint: Coords2d
    endPoint: Coords2d
    throughPoint: Coords2d
  }
): Coords2d | null {
  // The circle helper returns the centroid for collinear points.
  const height = distancePointToLine2d(endPoint, [startPoint, throughPoint])
  if (height === null || height < EPSILON) return null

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

async function editArcWithThreePoints({
  arcId,
  startPoint,
  endPoint,
  throughPoint,
  rustContext,
  fileSettings,
  sketchId,
  settings,
  commitSolverResults = true,
}: {
  arcId: number
  startPoint: Coords2d
  endPoint: Coords2d
  throughPoint: Coords2d
  rustContext: RustContext
  fileSettings: SketchHost['fileSettings']
  sketchId: number
  settings: Awaited<ReturnType<typeof jsAppSettings>>
  commitSolverResults?: boolean
}): Promise<
  | {
      kclSource: SourceDelta
      sceneGraphDelta: SceneGraphDelta
      checkpointId?: number | null
    }
  | ErrorOutput
> {
  const centerPoint = findThreePointArcCenter(
    await rustContext.wasmInstancePromise,
    {
      startPoint,
      endPoint,
      throughPoint,
    }
  )
  if (!centerPoint) {
    return { error: 'Cannot create arc from collinear points' }
  }

  const direction = resolveThreePointArcDirection({
    centerPoint,
    startPoint,
    endPoint,
    throughPoint,
  })

  return rustContext.editSegments(
    0,
    sketchId,
    [
      {
        id: arcId,
        ctor: arcCtor(
          { fileSettings, centerPoint },
          startPoint,
          endPoint,
          direction === 'cw'
        ),
      },
    ],
    settings,
    false,
    commitSolverResults ? undefined : [],
    commitSolverResults
  )
}

type NativeInput = Pick<SketchHost, 'fileSettings' | 'rustContext' | 'sketchId'>
export async function addDraftPoint(
  input: NativeInput & { point: Coords2d; snapTarget?: SnapTarget }
): Promise<AddDraftPointOutput | ErrorOutput> {
  const { point, snapTarget, rustContext, fileSettings, sketchId } = input
  const units = baseUnitToNumericSuffix(fileSettings.defaultLengthUnit)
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
    settings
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

async function createArc(
  input: NativeInput & { startPoint: Coords2d; throughPoint: Coords2d }
): Promise<CreateArcOutput | ErrorOutput> {
  const { startPoint, throughPoint, rustContext, fileSettings, sketchId } =
    input
  const settings = jsAppSettings(rustContext.settingsActor)
  const segmentCtor = arcCtor(
    { fileSettings, centerPoint: lerp2d(startPoint, throughPoint, 0.5) },
    startPoint,
    throughPoint
  )
  const result = await rustContext.addSegment(
    0,
    sketchId,
    segmentCtor,
    'three-point-arc-segment',
    settings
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

export async function finalizeArc(
  input: NativeInput & {
    arcId: number
    startPoint: Coords2d
    startPointId: number
    firstClickSnapTarget?: SnapTarget
    throughPoint: Coords2d
    throughPointId: number
    endPoint: Coords2d
    lastClickSnapTarget?: SnapTarget
  }
): Promise<SketchEdit | ErrorOutput> {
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
    fileSettings,
    sketchId,
  } = input

  const settings = jsAppSettings(rustContext.settingsActor)
  const editResult = await editArcWithThreePoints({
    arcId,
    startPoint,
    endPoint,
    throughPoint,
    rustContext,
    fileSettings,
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
      newObjects.push(...snapResult.newObjectIds)
    }
  }

  const draftPointIds = [startPointId, throughPointId]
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

/** The first two points are temporary anchors. Removing them checkpoints the final arc. */
export const threePointArc: SketchTool = {
  id: 'threePointArcTool',
  command: {
    id: TOOLBAR_COMMAND_IDS.sketchSolve.threePointArc,
    displayName: '3-Point Arc',
    description:
      'Draw an arc from a start point, a point on the arc, and an endpoint.',
    icon: 'arc',
  },
  run: Effect.gen(function* () {
    const session = yield* SketchSession
    const { rustContext, fileSettings, sketchId } = session
    const shared = { rustContext, fileSettings, sketchId }
    while (true) {
      const first = yield* session.pick({ kind: 'point' })
      if (first.type !== 'add point') return
      const segmentIds: number[] = []
      const constraintIds: number[] = []
      function record(edit: SketchEdit, id: number) {
        segmentIds.push(id)
        const { new_objects, new_graph } = edit.sceneGraphDelta
        constraintIds.push(
          ...new_objects.filter(
            (i) => new_graph.objects[i]?.kind.type === 'Constraint'
          )
        )
        session.draft({
          segmentIds: [...segmentIds],
          constraintIds: [...constraintIds],
        })
        session.publish(edit, false)
      }
      const repeat = yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Effect.addFinalizer(() =>
            segmentIds.length ? session.discardDraft : Effect.void
          )
          yield* nativeEdit(() => rustContext.prepareForSketchInsertion())
          session.signal.throwIfAborted()
          const start = yield* nativeEdit(() =>
            addDraftPoint({
              ...shared,
              point: first.data,
              snapTarget: first.snapTarget,
            })
          )
          if ('error' in start) {
            session.report(start)
            return true
          }
          record(start, start.pointId)
          const second = yield* session.pick({
            kind: 'point',
            exclude: [start.pointId],
          })
          if (second.type !== 'add point') return
          const through = yield* nativeEdit(() =>
            addDraftPoint({
              ...shared,
              point: second.data,
              snapTarget: second.snapTarget,
            })
          )
          if ('error' in through) {
            session.report(through)
            return
          }
          record(through, through.pointId)
          session.signal.throwIfAborted()
          const geometry = {
            ...shared,
            startPoint: start.point,
            throughPoint: through.point,
          }
          const draft = yield* nativeEdit(() => createArc(geometry))
          if ('error' in draft) {
            session.report(draft)
            return
          }
          const { arcId } = draft
          record(draft, arcId)
          const obj = draft.sceneGraphDelta.new_graph.objects[arcId]
          if (!isArcSegment(obj)) {
            session.report(new Error('Missing three-point arc'))
            return
          }
          const exclude = [
            start.pointId,
            through.pointId,
            obj.kind.segment.start,
            obj.kind.segment.end,
          ]
          const settings = jsAppSettings(rustContext.settingsActor)
          while (true) {
            const end = yield* session.pick({
              kind: 'preview',
              exclude,
              async move(endPoint) {
                const edit = await editArcWithThreePoints({
                  ...geometry,
                  arcId,
                  settings,
                  endPoint,
                  commitSolverResults: false,
                })
                return 'error' in edit ? undefined : edit
              },
            })
            if (end.type !== 'add point') return
            const result = yield* nativeEdit(() =>
              finalizeArc({
                ...geometry,
                arcId,
                startPointId: start.pointId,
                throughPointId: through.pointId,
                firstClickSnapTarget: start.snapTarget,
                endPoint: end.data,
                lastClickSnapTarget: end.snapTarget,
              })
            )
            if ('error' in result) {
              session.report(result)
              continue
            }
            session.publish(result, true)
            session.clearDraft()
            segmentIds.length = 0
            break
          }
          return true
        })
      )
      if (!repeat) return
    }
  }),
}
