import * as Effect from 'effect/Effect'
import {
  sketchCapabilities,
  nativeEdit,
  drafting,
} from '@src/lib/kcl/sketch/interaction'
import type {
  SceneGraphDelta,
  SegmentCtor,
  SourceDelta,
} from '@rust/kcl-lib/bindings/FrontendApi'
import { TOOLBAR_COMMAND_IDS } from '@src/registry/extensions/commands/toolbarCommandIds'
import type { SketchTool } from '@src/lib/kcl/sketch/workflow'
import type { KclSettingsAnnotation } from '@src/lib/settings/settingsTypes'
import type { Coords2d } from '@src/lang/util'
import { baseUnitToNumericSuffix } from '@src/lang/wasm'
import type RustContext from '@src/lib/rustContext'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import { isCircleSegment } from '@src/machines/sketchSolve/constraints/constraintUtils'
import { segmentUtilsMap } from '@src/machines/sketchSolve/segments'
import {
  type SnapTarget,
  applyConstraintsForSnapTarget,
} from '@src/machines/sketchSolve/snapping'

import { MIN_DRAFT_GEOMETRY_DELTA_MM } from '@src/machines/sketchSolve/tools/draftGeometryPolicy'
type CircleGeometryInput = {
  centerPoint: Coords2d
  startPoint: Coords2d
  rustContext: RustContext
  fileSettings: KclSettingsAnnotation
  sketchId: number
}

type CircleResult = {
  kclSource: SourceDelta
  sceneGraphDelta: SceneGraphDelta
  checkpointId?: number | null
}

type DraftCircleInput = Omit<CircleGeometryInput, 'startPoint'> & {
  centerSnapTarget?: SnapTarget
}

type CircleUpdateInput = CircleGeometryInput & { circleId: number }

function circleSegment(input: CircleGeometryInput): SegmentCtor {
  const units = baseUnitToNumericSuffix(input.fileSettings.defaultLengthUnit)
  return {
    type: 'Circle',
    center: {
      x: { type: 'Var', value: input.centerPoint[0], units },
      y: { type: 'Var', value: input.centerPoint[1], units },
    },
    start: {
      x: { type: 'Var', value: input.startPoint[0], units },
      y: { type: 'Var', value: input.startPoint[1], units },
    },
  }
}

export async function createDraftCircle(input: DraftCircleInput) {
  const result = await createOrUpdateCircle({
    ...input,
    startPoint: [
      input.centerPoint[0] + MIN_DRAFT_GEOMETRY_DELTA_MM,
      input.centerPoint[1],
    ],
    createCheckpoint: false,
  })
  if ('error' in result) return result
  const circleId = result.sceneGraphDelta.new_objects.find((id) =>
    isCircleSegment(result.sceneGraphDelta.new_graph.objects[id])
  )
  if (circleId === undefined)
    return { error: 'The draft circle was not created.' }
  return {
    ...result,
    draft: {
      circleId,
      segmentIds: result.sceneGraphDelta.new_objects.filter(
        (id) =>
          result.sceneGraphDelta.new_graph.objects[id]?.kind.type === 'Segment'
      ),
      constraintIds: result.sceneGraphDelta.new_objects.filter(
        (id) =>
          result.sceneGraphDelta.new_graph.objects[id]?.kind.type ===
          'Constraint'
      ),
    },
  }
}

export function updateDraftCircle(
  input: CircleUpdateInput
): Promise<CircleResult> {
  return input.rustContext.editSegments(
    0,
    input.sketchId,
    [{ id: input.circleId, ctor: circleSegment(input) }],
    jsAppSettings(input.rustContext.settingsActor),
    false
  )
}

export function commitCircle(
  input: CircleUpdateInput & { startSnapTarget?: SnapTarget }
) {
  return createOrUpdateCircle(input)
}

async function createOrUpdateCircle(
  input: CircleGeometryInput & {
    circleId?: number
    createCheckpoint?: boolean
    centerSnapTarget?: SnapTarget
    startSnapTarget?: SnapTarget
  }
): Promise<CircleResult | { error: string }> {
  const {
    circleId,
    createCheckpoint = true,
    centerSnapTarget,
    startSnapTarget,
    rustContext,
    sketchId,
  } = input
  try {
    const segmentCtor = circleSegment(input)

    const settings = jsAppSettings(rustContext.settingsActor)
    if (circleId === undefined) await rustContext.prepareForSketchInsertion()
    const result =
      circleId === undefined
        ? await rustContext.addSegment(
            0,
            sketchId,
            segmentCtor,
            'circle',
            settings,
            createCheckpoint
          )
        : await rustContext.editSegments(
            0,
            sketchId,
            [{ id: circleId, ctor: segmentCtor }],
            settings,
            createCheckpoint
          )

    const circleObjId =
      circleId ??
      result.sceneGraphDelta.new_objects.find((objId) => {
        const obj = result.sceneGraphDelta.new_graph.objects[objId]
        return isCircleSegment(obj)
      })
    if (circleObjId === undefined) {
      return result
    }

    const circleObj = result.sceneGraphDelta.new_graph.objects[circleObjId]
    if (!isCircleSegment(circleObj)) {
      return result
    }

    const snapTargets = [
      {
        segmentId: circleObj.kind.segment.center,
        snapTarget: centerSnapTarget,
      },
      {
        segmentId: circleObj.kind.segment.start,
        snapTarget: startSnapTarget,
      },
    ]

    let latestKclSource = result.kclSource
    let latestSceneGraphDelta = result.sceneGraphDelta
    let latestCheckpointId = result.checkpointId ?? null
    const snapConstraintNewObjects: number[] = []

    for (const { segmentId, snapTarget } of snapTargets) {
      const snapResult = await applyConstraintsForSnapTarget({
        segmentId,
        target: snapTarget,
        rustContext,
        sketchId,
        settings,
        createCheckpoint,
      })
      if (snapResult.result === null) {
        continue
      }

      latestKclSource = snapResult.result.kclSource
      latestSceneGraphDelta = snapResult.result.sceneGraphDelta
      latestCheckpointId = snapResult.result.checkpointId ?? latestCheckpointId
      snapConstraintNewObjects.push(...snapResult.newObjectIds)
    }

    if (snapConstraintNewObjects.length === 0) {
      return result
    }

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
    }
  } catch (error) {
    console.error('Failed to create circle:', error)
    return {
      error: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}

/**
 * Center Circle owns the whole interaction, from the center pick through the
 * radius preview and commit. A new center pick starts the next circle.
 */
export const CircleTool: SketchTool = {
  id: 'circleTool',
  pickSegment: 'Circle',
  command: {
    id: TOOLBAR_COMMAND_IDS.sketchSolve.circleCenter,
    displayName: 'Center Circle',
    description: 'Draw a circle from a center point and radius.',
    icon: 'circle',
  },
  run: Effect.gen(function* () {
    const session = yield* sketchCapabilities(...drafting, 'sceneInfra')
    const { sceneInfra, rustContext, fileSettings, sketchId } = session
    while (true) {
      const center = yield* session.pick({ kind: 'point' })
      if (center.type !== 'add point') return
      const shared = {
        rustContext,
        fileSettings,
        sketchId,
        centerPoint: center.data,
      }
      const result = yield* nativeEdit(() =>
        createDraftCircle({
          ...shared,
          centerSnapTarget: center.snapTarget,
        })
      )
      session.signal.throwIfAborted()
      if ('error' in result) {
        session.report(result)
        continue
      }
      const { draft } = result
      session.draft(draft)
      session.publish(result, false)
      const geometry = { ...shared, circleId: draft.circleId }
      while (true) {
        const edge = yield* session.pick({
          kind: 'preview',
          exclude: draft.segmentIds,
          async move(startPoint) {
            const radius = Math.hypot(
              startPoint[0] - center.data[0],
              startPoint[1] - center.data[1]
            )
            segmentUtilsMap.ArcSegment.updatePreviewCircle({
              sceneInfra,
              center: center.data,
              radius,
            })
            if (radius > 0)
              return updateDraftCircle({ ...geometry, startPoint })
          },
          remove: () =>
            segmentUtilsMap.ArcSegment.removePreviewCircle(sceneInfra),
        })
        if (edge.type !== 'add point') {
          yield* session.discardDraft
          return
        }
        if (edge.data[0] === center.data[0] && edge.data[1] === center.data[1])
          continue
        const edit = yield* nativeEdit(() =>
          commitCircle({
            ...geometry,
            startPoint: edge.data,
            startSnapTarget: edge.snapTarget,
          })
        )
        session.signal.throwIfAborted()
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
