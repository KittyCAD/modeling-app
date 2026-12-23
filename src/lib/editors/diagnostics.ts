import { setDiagnostics, type Diagnostic } from '@codemirror/lint'
import type { EditorView } from '@codemirror/view'
import { signal } from '@preact/signals-core'

function createDiagnostics() {
  return {
    language: [] as readonly Diagnostic[],
    execution: [] as readonly Diagnostic[],
    errors: signal<readonly Diagnostic[]>([]),
  }
}

const surfaces = new WeakMap<EditorView, ReturnType<typeof createDiagnostics>>()

function forView(view: EditorView) {
  let state = surfaces.get(view)
  if (!state) {
    state = createDiagnostics()
    surfaces.set(view, state)
  }
  return state
}

export function codeErrors(view: EditorView) {
  return forView(view).errors
}

/** CodeMirror has a single diagnostics list. Execution errors include the backtrace
 * and supersede the language server's shorter errors for the same program. */
export function publishDiagnostics(
  view: EditorView,
  source: 'execution' | 'language',
  diagnostics: readonly Diagnostic[]
) {
  const state = forView(view)
  state[source] = diagnostics
  const merged = [
    ...state.execution,
    ...state.language.filter(
      (item) => !state.execution.length || item.severity !== 'error'
    ),
  ].filter((item) => item.from >= 0 && item.to <= view.state.doc.length)
  state.errors.value = merged.filter((item) => item.severity === 'error')
  view.dispatch(setDiagnostics(view.state, merged))
}
