import { refreshEditorSource } from '@src/lib/editors/refreshEditorSource'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { ProjectStorage } from '@src/lib/projectSession/storage'
import type { EditorSave } from '@src/lib/save/registry/contract'

/** Read at insertion boundaries only. Pointer previews and pending local writes
 * must never be replaced with an earlier version from storage. */
export async function refreshSketchSource(
  editor: Editor,
  lifetime: AbortSignal,
  saving: Pick<EditorSave, 'state' | 'adopt'>,
  storage: Pick<ProjectStorage, 'externalChanges' | 'refresh'> | undefined,
  read: (path: string) => Promise<string | Uint8Array>
) {
  return refreshEditorSource(
    editor,
    lifetime,
    saving,
    read,
    storage?.externalChanges === 'snapshot'
      ? (current) => storage.refresh(current)
      : undefined
  )
}
