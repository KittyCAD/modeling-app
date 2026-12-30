import type { Diagnostic } from '@codemirror/lint'
import type { SceneGraphDelta } from '@rust/kcl-lib/bindings/FrontendApi'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { ModelingSource } from '@src/lib/kcl/modeling/source'
import type { InteractionInputs } from '@src/lib/kcl/modeling/inputs'

/** Sketch edits update the shared source and publish their matching native outcome. */
export type SketchDocument = Pick<ModelingResults, 'code' | 'fileSettings'> &
  Pick<InteractionInputs, 'wasmInstancePromise'> & {
    setSketchSolveDiagnostics: (value: Diagnostic[]) => void
    source: Pick<
      ModelingSource,
      | 'currentSketchCheckpointId'
      | 'dispatch'
      | 'setHighlightRange'
      | 'updateCodeEditor'
    >
    syncSketchSolveOutcome(text: string, delta: SceneGraphDelta): void
  }

/** The checkpoint and source can both change between pointer events. */
export function bindSketchDocument(
  results: Pick<ModelingResults, 'code' | 'fileSettings'>,
  source: SketchDocument['source'],
  sketch: Pick<
    SketchDocument,
    | 'wasmInstancePromise'
    | 'setSketchSolveDiagnostics'
    | 'syncSketchSolveOutcome'
  >
): SketchDocument {
  return {
    ...sketch,
    get code() {
      return results.code
    },
    get fileSettings() {
      return results.fileSettings
    },
    source: {
      dispatch: source.dispatch,
      setHighlightRange: source.setHighlightRange.bind(source),
      updateCodeEditor: (...args) => source.updateCodeEditor(...args),
      get currentSketchCheckpointId() {
        return source.currentSketchCheckpointId
      },
    },
  }
}
