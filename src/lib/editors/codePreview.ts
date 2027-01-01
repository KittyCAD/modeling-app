import type { EditorView } from '@codemirror/view'
import { signal, type Signal } from '@preact/signals-core'
import type { ResolvedTheme } from '@src/lib/theme'

export type OpenCodePreview = (
  signal: AbortSignal
) => EditorView | Error | undefined | Promise<EditorView | Error | undefined>

export type CodePreview = {
  owner: object
  theme: ResolvedTheme
} & (
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; beforeText: string; afterText: string }
)

const previews = new WeakMap<EditorView, Signal<CodePreview | undefined>>()

export function codePreviewFor(view: EditorView) {
  let preview = previews.get(view)
  if (!preview) {
    preview = signal<CodePreview>()
    previews.set(view, preview)
  }
  return preview
}
