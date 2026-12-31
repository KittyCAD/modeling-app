import type { KclManager } from '@src/lang/KclManager'
import type { getSelectionReferences } from '@src/lib/selections'
import type { Selections } from '@src/machines/modelingSharedTypes'
import type { ReadonlySignal } from '@preact/signals-core'
import type { NumericParameterEdit } from '@src/lib/kcl/modeling/editNumericParameter'
import type { ModelingEditReceipt } from '@src/lib/kcl/modeling/receipt'
import type { Command } from '@src/lib/commandTypes'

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
    hasUnsavedLocalChanges: model.hasUnsavedLocalChanges.bind(model),
    clearModelSelection: model.clearModelSelection.bind(model),
    refreshAfterEdit: model.refreshAfterEdit.bind(model),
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
  readonly activateCommands?: () => void
  readonly getModelingCommand?: (name: string) => Command | undefined
  readonly getNumericParameterNames?: () => string[]
  readonly editNumericParameter?: (
    request: NumericParameterEdit
  ) => Promise<Error | ModelingEditReceipt>
  readonly sketchToolbar?: (
    tool: string,
    sketchName?: string,
    isCurrent?: () => boolean
  ) => Promise<Error | undefined>
  readonly sketchTool?: () => string | undefined
  readonly editor: ModelingEditor
  readonly selectionRanges: ReadonlySignal<Selections>
  readonly signal: AbortSignal
}
