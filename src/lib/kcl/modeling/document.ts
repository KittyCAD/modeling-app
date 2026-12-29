import type { SelectionReferenceHost } from '@src/hooks/useSelectionReferences'
import type { InteractionInputs } from '@src/lib/kcl/modeling/inputs'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { ControllerTarget } from '@src/lib/kcl/modeling/interaction'
import { getSelectionReferences } from '@src/lib/selections'
import type { Selections } from '@src/machines/modelingSharedTypes'
import type { ReadonlySignal } from '@preact/signals-core'

export type ResolveSelectionReferences = (
  input: Pick<
    Parameters<typeof getSelectionReferences>[0],
    'graphSelections' | 'enginePrimitives' | 'artifactGraph'
  >
) => ReturnType<typeof getSelectionReferences>

/** One stable editor per machine owner. Reads stay live across edits and executions. */
export function createModelingEditor(
  model: Pick<
    InteractionInputs,
    'engineCommandManager' | 'wasmInstancePromise'
  > &
    ControllerTarget &
    Pick<
      ModelingResults,
      | 'kclProgramVersionSignal'
      | 'path'
      | 'code'
      | 'codeSignal'
      | 'ast'
      | 'artifactGraph'
      | 'execState'
    >
) {
  return {
    get kclVersion() {
      return model.kclProgramVersionSignal.value
    },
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
      return model.execState.filenames
    },
    get engineApiCallId() {
      return model.engineCommandManager.apiCallId
    },
    get currentSelections() {
      return model.controller?.selection.value ?? null
    },
    async prepareSelectionReferences(): Promise<ResolveSelectionReferences> {
      const wasmInstance = await model.wasmInstancePromise
      return (input) =>
        getSelectionReferences({
          ...input,
          defaultPlaneSelections: [],
          kclManager: model,
          engineCommandManager: model.engineCommandManager,
          wasmInstance,
        })
    },
    clearModelSelection() {
      model.controller?.send({
        type: 'Set selection',
        data: { selection: {}, selectionType: 'singleCodeCursor' },
      })
    },
  }
}

export type ModelingEditor = ReturnType<typeof createModelingEditor>

export interface ModelingDocument {
  readonly sketchToolbar?: (
    tool: string,
    sketchName?: string,
    isCurrent?: () => boolean
  ) => Promise<Error | undefined>
  readonly sketchTool?: () => string | undefined
  readonly output?: Pick<
    ModelingResults,
    'ast' | 'currentFileName' | 'hasErrors' | 'isExecutingSignal'
  > &
    Pick<InteractionInputs['rustContext'], 'export'>
  readonly editor: ModelingEditor
  readonly references?: {
    lookup: SelectionReferenceHost
    replace: (previous: Selections, next: Selections) => void
  }
  readonly selectionRanges: ReadonlySignal<Selections>
  readonly signal: AbortSignal
}
