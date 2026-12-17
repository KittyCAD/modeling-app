import { Transaction } from '@codemirror/state'
import type { Editor } from '@src/lib/editors/registry/contract'
import { buildMinimalDocumentChange } from '@src/lib/minimalDocumentChange'
import type { ProjectStorage } from '@src/lib/projectSession/storage'
import type { EditorSave } from '@src/lib/save/registry/contract'

/** Read at insertion boundaries only. Pointer previews and pending local writes
 * must never be replaced with an earlier version from storage. */
export async function refreshSketchSource(
  editor: Editor,
  lifetime: AbortSignal,
  saving: Pick<EditorSave, 'state' | 'adopt'>,
  storage: Pick<ProjectStorage, 'externalChanges' | 'refresh'> | undefined,
  read: (path: string) => Promise<string>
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
  if (storage?.externalChanges === 'snapshot') {
    // The project session adopts all files together, including imports.
    await storage.refresh(current)
    return
  }
  const before = editor.state.doc
  const text = await read(src)
  if (!current() || before !== editor.state.doc) return
  const changes = buildMinimalDocumentChange(before.toString(), text)
  if (changes) {
    editor.dispatch({
      changes,
      annotations: Transaction.addToHistory.of(false),
    })
    saving.adopt(editor, text)
  }
}
