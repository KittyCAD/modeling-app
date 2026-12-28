import { liveFields } from '@src/lib/kcl/modeling/inputs'
import {
  addLineHighlight,
  addLineHighlightEvent,
} from '@src/editor/highlightextension'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { Diagnostic } from '@codemirror/lint'
import { resultIsOk } from '@src/lang/wasm'
import { Transaction, EditorSelection } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { type ReadonlySignal } from '@preact/signals-core'
import { recast, parse } from '@src/lang/wasm'
import type { ModelingDocumentAdapter } from '@src/lib/kcl/machine/document'
import { codeSelection } from '@src/lib/kcl/tools/focus'
import { err, reportRejection } from '@src/lib/trap'
import type { Selections } from '@src/machines/modelingSharedTypes'

type EditOptions = {
  shouldExecute?: boolean
  shouldAddToHistory?: boolean
  shouldWriteToDisk?: boolean
}
/** Code actions use the Editor's transactions. Only the cursor and hover
 * decoration are specific to the originating view. */
export function bindModelingSource(
  document: ModelingDocumentAdapter,
  transactions: ReturnType<ModelingDocumentAdapter['bind']>,
  wasmInstancePromise: Promise<ModuleType>,
  executeCode: (code: string) => Promise<void>,
  diagnosticsSignal: ReadonlySignal<Diagnostic[]>,
  codeView: () => EditorView | undefined = () => undefined
) {
  function currentView() {
    const view = codeView()
    if (view?.state.doc.eq(transactions.state.doc)) return view
  }
  function selectCode(selection: EditorSelection) {
    currentView()?.dispatch({ selection, scrollIntoView: true })
  }
  const codeSignal = document.code
  function updateCodeEditor(
    code: string,
    options: EditOptions = {},
    extra: Parameters<typeof transactions.edit>[2] = {}
  ) {
    if (!transactions.edit(code, options, extra)) return
    if (options.shouldExecute) void executeCode(code).catch(reportRejection)
  }

  let highlightRange: Array<[number, number]> = []
  return {
    updateCodeEditor,
    selectRange(selections: Selections) {
      const selection = codeSelection(selections, transactions.state.doc.length)
      selectCode(selection)
      transactions.dispatch({
        selection,
        annotations: Transaction.addToHistory.of(false),
      })
    },
    async format() {
      const text = codeSignal.peek()
      const wasm = await wasmInstancePromise
      if (codeSignal.peek() !== text) return
      const parsed = parse(text, wasm)
      if (err(parsed) || !resultIsOk(parsed)) return
      const formatted = recast(parsed.program, wasm)
      if (!err(formatted) && formatted !== text)
        updateCodeEditor(formatted, { shouldExecute: true })
    },

    selectError() {
      const error = diagnosticsSignal.peek().find((d) => d.severity === 'error')
      if (error) selectCode(EditorSelection.single(error.from, error.to))
    },
    get highlightRange() {
      return highlightRange
    },
    get currentSketchCheckpointId() {
      return document.checkpointId
    },
    get editorState() {
      return transactions.state
    },
    get editorView() {
      return codeView()
    },
    dispatch: transactions.dispatch.bind(transactions),
    undo: document.undo,
    redo: document.redo,
    createEditorSelection: (s: Selections) =>
      codeSelection(s, transactions.state.doc.length),
    revealCodeSelection: selectCode,
    setHighlightRange(ranges: readonly (readonly number[])[]) {
      highlightRange = ranges
        .map(([a, b]): [number, number] => [
          Math.max(a, 0),
          Math.min(b, transactions.state.doc.length),
        ])
        .filter(([from, to]) => from < to)
      currentView()?.dispatch({
        effects: addLineHighlight.of(highlightRange),
        annotations: addLineHighlightEvent,
      })
    },
  }
}

export type ModelingSource = ReturnType<typeof bindModelingSource>

export const editSource = liveFields(
  'editorState',
  'updateCodeEditor',
  'selectRange'
)
