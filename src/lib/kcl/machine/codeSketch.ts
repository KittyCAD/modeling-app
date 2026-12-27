import type { EditorSelection } from '@codemirror/state'
import { ViewPlugin } from '@codemirror/view'
import { signal } from '@preact/signals-core'
import { toUtf8 } from '@src/lang/errors'
import type { ArtifactGraph } from '@src/lang/wasm'

/** A Code cursor is a toolbar target in its paired view, independent of geometry selection. */
export const codeCursor = ViewPlugin.define(() => {
  const offset = signal<number | undefined>(undefined)
  return {
    offset,
    selection: signal<EditorSelection>(),
    update(update) {
      if (update.docChanged || (update.focusChanged && !update.view.hasFocus))
        offset.value = undefined
      if (
        update.selectionSet &&
        update.transactions.some((tr) => tr.isUserEvent('select'))
      ) {
        const { head } = update.state.selection.main
        offset.value = toUtf8([head, head, 0], update.state.doc.toString())[0]
      }
      this.selection.value =
        offset.peek() === undefined ? undefined : update.state.selection
    },
  }
})

export function sketchAtCursor(
  graph: ArtifactGraph,
  offset: number | undefined
) {
  if (offset === undefined) return
  for (const artifact of graph.values()) {
    if (artifact.type !== 'sketchBlock' || artifact.visualEditingDisabled)
      continue
    const [start, end, module] = artifact.codeRef.range
    if (module === 0 && start <= offset && offset < end) return artifact.id
  }
}
