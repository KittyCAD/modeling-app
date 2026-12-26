import { EditorView } from '@codemirror/view'
import { expect, it } from 'vitest'
import { kclDiagnostic } from '@src/lib/kcl/lsp/diagnostic'

const issue = {
  from: 0,
  to: 3,
  message: 'Unused name',
  severity: 'info',
} as const

it('applies a KCL suggestion at the supplied UTF-16 range only while the document matches', () => {
  const view = new EditorView({ doc: '// 🌎\nold = 5' })
  try {
    const diagnostic = kclDiagnostic(
      {
        ...issue,
        source: 'lint',
        message: 'Identifiers should be lowerCamelCase',
      },
      [
        { title: 'Rename', insert: 'newName' },
        { start: { line: 1, character: 0 }, end: { line: 1, character: 3 } },
      ],
      view.state.doc
    )
    expect(diagnostic.severity).toBe('info')
    expect(kclDiagnostic(issue, undefined, view.state.doc).severity).toBe(
      'info'
    )
    const rename = () => diagnostic.actions![0].apply(view, 0, 3)
    rename()
    expect(view.state.doc.toString()).toBe('// 🌎\nnewName = 5')
    rename()
    expect(view.state.doc.toString()).toBe('// 🌎\nnewName = 5')
  } finally {
    view.destroy()
  }
})
