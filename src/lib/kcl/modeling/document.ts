import type { KclManager } from '@src/lang/KclManager'
import type { getSelectionReferences } from '@src/lib/selections'
import type { Selections } from '@src/machines/modelingSharedTypes'
import type { ReadonlySignal } from '@preact/signals-core'

export type ResolveSelectionReferences = (
  input: Pick<
    Parameters<typeof getSelectionReferences>[0],
    'graphSelections' | 'enginePrimitives' | 'artifactGraph'
  >
) => ReturnType<typeof getSelectionReferences>

/** One stable editor per machine owner. Reads stay live across edits and executions. */
export function createModelingEditor(model: KclManager) {
  return {
    get path() {
      return model.path
    },
    get code() {
      return model.code
    },
    get codeSignal(): ReadonlySignal<string> {
      return model.codeSignal
    },
    get ast() {
      return model.ast
    },
    get artifactGraph() {
      return model.artifactGraph
    },
    get fileNames() {
      return model.fileNames
    },
    get engineApiCallId() {
      return model.engineApiCallId
    },
    get currentSelections() {
      return model.currentSelections
    },
    prepareSelectionReferences: model.prepareSelectionReferences.bind(model),
    clearModelSelection: model.clearModelSelection.bind(model),
    refreshAfterEdit: model.refreshAfterEdit.bind(model),
    exitSketchBeforePrompt: model.exitSketchBeforePrompt.bind(model),
    deferFileReload: model.deferFileReload.bind(model),
    applyProjectCode: model.applyProjectCode.bind(model),
    captureEditorHistoryState: model.captureEditorHistoryState.bind(model),
    restoreEditorHistoryState: model.restoreEditorHistoryState.bind(model),
    addGlobalHistoryEvent: model.addGlobalHistoryEvent.bind(model),
    addGlobalHistoryEventWithCodeChange:
      model.addGlobalHistoryEventWithCodeChange.bind(model),
  }
}

export type ModelingEditor = ReturnType<typeof createModelingEditor>

export interface ModelingDocument {
  readonly editor: ModelingEditor
  readonly selectionRanges: ReadonlySignal<Selections>
  readonly signal: AbortSignal
}
