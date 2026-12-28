import { liveFields } from '@src/lib/kcl/modeling/inputs'
import type { SceneGraphDelta } from '@rust/kcl-lib/bindings/FrontendApi'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { ModelingSource } from '@src/lib/kcl/modeling/source'
import type { InteractionInputs } from '@src/lib/kcl/modeling/inputs'

/** Sketch edits update the shared source and publish their matching native outcome. */
export type SketchDocument = Pick<
  ModelingResults,
  'code' | 'fileSettings' | 'setSketchSolveDiagnostics'
> &
  Pick<InteractionInputs, 'wasmInstancePromise'> & {
    source: Pick<
      ModelingSource,
      | 'currentSketchCheckpointId'
      | 'dispatch'
      | 'setHighlightRange'
      | 'updateCodeEditor'
    >
    syncSketchSolveOutcome(text: string, delta: SceneGraphDelta): void
  }

export const sketchResults = liveFields(
  'code',
  'fileSettings',
  'setSketchSolveDiagnostics'
)

export const sketchSource = liveFields(
  'dispatch',
  'setHighlightRange',
  'updateCodeEditor',
  'currentSketchCheckpointId'
)
