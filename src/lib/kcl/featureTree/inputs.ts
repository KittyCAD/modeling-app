import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { ModelingEdit } from '@src/lang/modelingWorkflows'
import type { InteractionInputs } from '@src/lib/kcl/modeling/inputs'

/** Tree actions resolve their ranges against the latest execution of this document. */
export function featureTreeInputs(
  results: ModelingResults,
  edit: Omit<ModelingEdit, 'code'>,
  view: Pick<InteractionInputs, 'engineCommandManager'>,
  shiftDown: () => boolean
) {
  return {
    ...edit,
    engineCommandManager: view.engineCommandManager,
    get isShiftDown() {
      return shiftDown()
    },
    get code() {
      return results.code
    },
    get ast() {
      return results.ast
    },
    get artifactGraph() {
      return results.artifactGraph
    },
    get execState() {
      return results.execState
    },
    get operationsByModule() {
      return results.operationsByModule
    },
    get lastSuccessfulCode() {
      return results.lastSuccessfulCode
    },
    diagnosticsSignal: results.diagnosticsSignal,
    astSignal: results.astSignal,
    execStateSignal: results.execStateSignal,
  }
}
