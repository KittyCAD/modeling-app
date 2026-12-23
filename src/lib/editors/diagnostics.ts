import { diagnosticCount, setDiagnostics } from '@codemirror/lint'
import { effect, type ReadonlySignal } from '@preact/signals-core'
import type { DiagnosticReader } from '@src/lib/editorProblems/registry/contract'
import type { CodeEditorHost } from '@src/lib/editors/registry/contract'

/** CodeMirror can be updating when a source publishes. Dispatch after that
 * transaction only if the surface still shows the diagnosed document. */
export function showDiagnostics(
  { instance, editor, view, onDispose }: CodeEditorHost,
  reports: ReadonlySignal<DiagnosticReader>
) {
  onDispose(
    effect(() => {
      const report = reports.value(instance)
      if (report.kind !== 'text') return
      const doc = editor.state.doc
      let active = true
      queueMicrotask(() => {
        if (active && view.state.doc.eq(doc)) {
          const markers = report.diagnostics.filter(
            (item) => !item.origin || item.to > item.from
          )
          if (markers.length || diagnosticCount(view.state))
            view.dispatch(setDiagnostics(view.state, markers))
        }
      })
      return () => {
        active = false
      }
    })
  )
}
