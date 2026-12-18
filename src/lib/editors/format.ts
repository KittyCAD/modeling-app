import { signal, type Signal } from '@preact/signals-core'
import type { EditorView, Command } from '@codemirror/view'

const formatters = new WeakMap<EditorView, Signal<Command | undefined>>()

/** The command follows the language currently attached to this Code surface. */
export function formatterFor(view: EditorView) {
  let formatter = formatters.get(view)
  if (!formatter) {
    formatter = signal<Command | undefined>(undefined)
    formatters.set(view, formatter)
  }
  return formatter
}
