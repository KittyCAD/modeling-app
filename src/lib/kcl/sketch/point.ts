import * as Effect from 'effect/Effect'
import { sketchCapabilities, nativeEdit } from '@src/lib/kcl/sketch/interaction'
import { TOOLBAR_COMMAND_IDS } from '@src/registry/extensions/commands/toolbarCommandIds'
import type { SegmentCtor } from '@rust/kcl-lib/bindings/FrontendApi'
import type { KclSettingsAnnotation } from '@src/lib/settings/settingsTypes'
import type { SketchTool } from '@src/lib/kcl/sketch/workflow'
import { baseUnitToNumericSuffix } from '@src/lang/wasm'
import type RustContext from '@src/lib/rustContext'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import { isPointSegment } from '@src/machines/sketchSolve/constraints/constraintUtils'
import {
  type SnapTarget,
  applyConstraintsForSnapTarget,
} from '@src/machines/sketchSolve/snapping'
const addPoint = async (input: {
  signal: AbortSignal
  pointData: [number, number]
  snapTarget?: SnapTarget
  rustContext: RustContext
  fileSettings: KclSettingsAnnotation
  sketchId: number
}) => {
  const { pointData, snapTarget, rustContext, fileSettings, sketchId } = input
  const [x, y] = pointData

  try {
    // Get the current unit from file settings, defaulting to mm if not set
    const units = baseUnitToNumericSuffix(fileSettings.defaultLengthUnit)
    const settings = jsAppSettings(rustContext.settingsActor)

    // Note: x and y come from intersectionPoint.twoD which is in world coordinates and scaled to match current units
    const segmentCtor: SegmentCtor = {
      type: 'Point',
      position: {
        x: { type: 'Var', value: x, units },
        y: { type: 'Var', value: y, units },
      },
    }

    // Call the addSegment method using the rustContext from context
    await rustContext.prepareForSketchInsertion()
    input.signal.throwIfAborted()
    const result = await rustContext.addSegment(
      0,
      sketchId,
      segmentCtor,
      'point-tool-point',
      settings
    )

    if (snapTarget === undefined) {
      return result
    }

    const pointId = result.sceneGraphDelta.new_objects.find((objId) => {
      const obj = result.sceneGraphDelta.new_graph.objects[objId]
      return isPointSegment(obj)
    })

    if (pointId === undefined) {
      return {
        error: 'Point tool expected a newly created point to exist.',
      }
    }

    input.signal.throwIfAborted()
    const snapResult = await applyConstraintsForSnapTarget({
      segmentId: pointId,
      target: snapTarget,
      rustContext,
      sketchId,
      settings,
    })
    if (snapResult.result === null) {
      return result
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
      checkpointId:
        snapResult.result.checkpointId ?? result.checkpointId ?? null,
    }
  } catch (error) {
    input.signal.throwIfAborted()
    return {
      error: error instanceof Error ? error.message : 'Unknown error',
    }
  }
}

export const point: SketchTool = {
  id: 'pointTool',
  command: {
    id: TOOLBAR_COMMAND_IDS.sketchSolve.point,
    displayName: 'Point',
    description: 'Place a point in the sketch.',
    icon: 'oneDot',
  },
  pickSegment: 'Point',
  run: Effect.gen(function* () {
    const session = yield* sketchCapabilities(
      'pick',
      'publish',
      'report',
      'rustContext',
      'sketchId',
      'fileSettings',
      'signal'
    )
    while (true) {
      const event = yield* session.pick({ kind: 'point' })
      if (event.type === 'escape' || event.type === 'unequip') return
      if (event.type !== 'add point') continue
      const edit = yield* nativeEdit(() =>
        addPoint({
          ...session,
          pointData: event.data,
          snapTarget: event.snapTarget,
        })
      )
      if ('error' in edit) {
        session.report(edit)
        return
      }
      session.publish(edit, true)
    }
  }),
}
