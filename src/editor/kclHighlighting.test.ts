import { language, syntaxTree } from '@codemirror/language'
import { Compartment } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { KclLanguage } from '@kittycad/codemirror-lang-kcl'
import { baseEditorExtensions } from '@src/editor'
import { expect, it, vi } from 'vitest'

vi.mock('@src/editor/plugins/sketch', () => ({
  sketchSceneGraphCompartment: new Compartment(),
}))

it('keeps KCL syntax when restoring a file cached before the LSP starts', () => {
  const view = new EditorView({
    doc: 'length = 12',
    extensions: baseEditorExtensions(),
  })
  try {
    const main = view.state
    view.dispatch({
      changes: { from: 0, to: main.doc.length, insert: 'width = 3' },
    })
    view.setState(main)

    expect(view.state.facet(language)).toBe(KclLanguage)
    view.dispatch({ changes: { from: main.doc.length, insert: ' + 4' } })
    expect(
      syntaxTree(view.state).resolveInner(view.state.doc.length, -1).name
    ).toBe('Number')
  } finally {
    view.destroy()
  }
})
