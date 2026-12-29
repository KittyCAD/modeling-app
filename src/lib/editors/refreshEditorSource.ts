import {
  readEditorText,
  rememberLineEndings,
} from '@src/lib/editors/textSource'
import { Transaction } from '@codemirror/state'
import type { Editor } from '@src/lib/editors/registry/contract'
import { buildMinimalDocumentChange } from '@src/lib/minimalDocumentChange'
import type { EditorSave } from '@src/lib/save/registry/contract'

/** A storage refresh must not overwrite typing, pending writes, or a renamed buffer. */
export async function refreshEditorSource(
  editor: Editor,
  lifetime: AbortSignal,
  saving: Pick<EditorSave, 'state' | 'adopt'>,
  read: (path: string) => Promise<string | Uint8Array>,
  refreshSnapshot?: (current: () => boolean) => Promise<unknown>
) {
  const src = editor.src.peek()
  if (!src) return
  const current = () => {
    const { dirty, saving: pending } = saving.state(editor).peek()
    return (
      !editor.signal.aborted &&
      !lifetime.aborted &&
      editor.src.peek() === src &&
      !dirty &&
      !pending
    )
  }
  if (!current()) return
  if (refreshSnapshot) {
    await refreshSnapshot(current)
    return
  }
  const before = editor.state.doc
  const previous = editor.binary?.peek()
  const source = await read(src)
  if (!current() || before !== editor.state.doc) return
  if (editor.binary?.peek() !== previous) return
  const error = applyEditorSource(editor, saving, source)
  if (error) return Promise.reject(error)
}

export function applyEditorSource(
  editor: Editor,
  saving: Pick<EditorSave, 'adopt'>,
  source: string | Uint8Array
) {
  if (editor.binary) {
    if (typeof source !== 'string') editor.binary.value = source
    return
  }
  // A locked document rejects edits. Never mark the rejected text as saved.
  if (editor.readOnly.peek()) return
  const stored = typeof source === 'string' ? source : readEditorText(source)
  if (stored instanceof Error) return stored
  rememberLineEndings(editor, stored)
  const text = stored.replace(/\r\n?/g, '\n')
  const changes = buildMinimalDocumentChange(editor.state.doc.toString(), text)
  if (changes) {
    editor.dispatch({
      changes,
      annotations: Transaction.addToHistory.of(false),
    })
    saving.adopt(editor, text)
  }
}
