import { EditorView } from '@codemirror/view'
import { expect, it } from 'vitest'
import type { ArtifactGraph } from '@src/lang/wasm'
import { codeCursor, sketchAtCursor } from '@src/lib/kcl/machine/codeSketch'

it('targets an editable sketch in the paired document using UTF-8 offsets and forgets it on edits', () => {
  const view = new EditorView({
    doc: '// π\nprofile = sketch(on = XY) {}',
    extensions: codeCursor,
  })
  const graph: ArtifactGraph = new Map()
  for (const [id, moduleId, disabled] of [
    ['import', 1, false],
    ['derived', 0, true],
    ['profile', 0, false],
  ] as const) {
    graph.set(id, {
      id,
      type: 'sketchBlock',
      sketchId: 7,
      visualEditingDisabled: disabled,
      codeRef: {
        range: [16, 34, moduleId],
        pathToNode: [],
        nodePath: { steps: [] },
      },
    })
  }
  const target = () =>
    sketchAtCursor(graph, view.plugin(codeCursor)?.offset.peek())
  try {
    expect(target()).toBeUndefined()
    view.dispatch({ selection: { anchor: 15 }, userEvent: 'select.pointer' })
    expect(target()).toBe('profile')
    view.dispatch({ changes: { from: 0, insert: '// changed\n' } })
    expect(target()).toBeUndefined()
  } finally {
    view.destroy()
  }
})
