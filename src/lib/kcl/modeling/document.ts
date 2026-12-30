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
    ModelingResults,
    | 'kclProgramVersionSignal'
    | 'path'
    | 'code'
    | 'codeSignal'
    | 'ast'
    | 'artifactGraph'
    | 'execState'
  >,
  view: Pick<
    InteractionInputs,
    'engineCommandManager' | 'wasmInstancePromise'
  > &
    ControllerTarget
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
      return view.engineCommandManager.apiCallId
    },
    get currentSelections() {
      return view.controller?.selection.value ?? null
    },
    async prepareSelectionReferences(): Promise<ResolveSelectionReferences> {
      const wasmInstance = await view.wasmInstancePromise
      return (input) =>
        getSelectionReferences({
          ...input,
          defaultPlaneSelections: [],
          kclManager: model,
          engineCommandManager: view.engineCommandManager,
          wasmInstance,
        })
    },
    clearModelSelection() {
      view.controller?.select({
        selection: {},
        selectionType: 'singleCodeCursor',
      })
    },
  }
}

export type ModelingEditor = ReturnType<typeof createModelingEditor>

export interface ModelingDocument {
  readonly activateSketchTool?: (
    tool: string,
    sketchName?: string,
    isCurrent?: () => boolean
  ) => Promise<Error | undefined>
  readonly sketchTool?: () => string | undefined
  readonly output?: Pick<
    ModelingResults,
    'ast' | 'currentFileName' | 'hasErrors' | 'isExecutingSignal'
  > &
    Pick<InteractionInputs['rustContext'], 'export'> & {
      captureOutput(): () => boolean
    }
  readonly editor: ModelingEditor
  readonly references?: {
    lookup: SelectionReferenceHost
    replace: (previous: Selections, next: Selections) => void
  }
  readonly selectionRanges: ReadonlySignal<Selections>
  readonly signal: AbortSignal
}
