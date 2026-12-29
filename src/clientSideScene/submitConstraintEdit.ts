import type { SourceDelta } from '@rust/kcl-lib/bindings/FrontendApi'
import type { SceneGraphDelta } from '@src/lang/wasm'
import { SKETCH_FILE_VERSION } from '@src/lib/constants'
import type RustContext from '@src/lib/rustContext'
import { toastSketchSolveError } from '@src/machines/sketchSolve/sketchSolveErrors'

type ConstraintEditActor = {
  getSnapshot: () => unknown
  send: (event: ConstraintEditActorEvent) => void
}

type ConstraintEditActorEvent =
  | { type: 'stop editing constraint' }
  | {
      type: 'update sketch outcome'
      data: {
        sourceDelta: SourceDelta
        sceneGraphDelta: SceneGraphDelta
        checkpointId: number | null
      }
    }

type ConstraintEditSettings = Parameters<RustContext['editConstraintValue']>[4]

export async function submitConstraintEdit({
  sketchSolveActor,
  rustContext,
  editingConstraintId,
  value,
  settings,
}: {
  sketchSolveActor?: ConstraintEditActor
  rustContext: Pick<RustContext, 'editConstraintValue'>
  editingConstraintId: number
  value: string
  settings: ConstraintEditSettings
}) {
  try {
    const result = await rustContext.editConstraintValue(
      SKETCH_FILE_VERSION,
      getSketchIdFromSnapshot(sketchSolveActor?.getSnapshot()),
      editingConstraintId,
      value,
      settings,
      true
    )
    if (result) {
      sketchSolveActor?.send({
        type: 'update sketch outcome',
        data: {
          sourceDelta: result.kclSource,
          sceneGraphDelta: result.sceneGraphDelta,
          checkpointId: result.checkpointId ?? null,
        },
      })
    }

    sketchSolveActor?.send({ type: 'stop editing constraint' })
  } catch (e) {
    console.error('Failed to edit constraint:', e)
    toastSketchSolveError(e, 'Failed to edit constraint')
  }
}

function getSketchIdFromSnapshot(snapshot: unknown) {
  if (
    snapshot &&
    typeof snapshot === 'object' &&
    'context' in snapshot &&
    snapshot.context &&
    typeof snapshot.context === 'object' &&
    'sketchId' in snapshot.context &&
    typeof snapshot.context.sketchId === 'number'
  ) {
    return snapshot.context.sketchId
  }

  return 0
}
