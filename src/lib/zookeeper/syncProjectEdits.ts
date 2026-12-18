import { refreshEditorSource } from '@src/lib/editors/refreshEditorSource'
import type { EditorsService } from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { ProjectOperationsService } from '@src/lib/projectSession/projectOperations'
import type { EditorSave } from '@src/lib/save/registry/contract'

/** A turn can outlive its Editor. Resolve the destination again after storage
 * finishes, since the user can reopen the project during the write. */
export function syncProjectEdits(
  operations: ProjectOperationsService,
  current: () => OpenProjectSession | undefined,
  editors: Pick<EditorsService, 'editors' | 'openingFor' | 'closeEditor'>,
  saving: Pick<EditorSave, 'state' | 'adopt' | 'withSourceLock'>,
  original?: OpenProjectSession
): ProjectOperationsService {
  return {
    ...operations,
    async applyEdits(root, edits, progress) {
      const changes = new Map(edits.map((edit) => [edit.path, edit.contents]))
      function destination() {
        const opening = current()
        // The original Editor already receives the turn through project history.
        if (
          !opening ||
          opening === original ||
          opening.signal.aborted ||
          opening.project.peek().contents.path !== root ||
          (original &&
            original.project.peek().storage?.projectId !==
              opening.project.peek().storage?.projectId)
        )
          return []
        return editors.editors.peek().flatMap((editor) => {
          const path = editor.src.peek()
          const contents = path && changes.get(path)
          return path &&
            contents !== undefined &&
            editors.openingFor(editor) === opening
            ? [{ editor, contents, opening }]
            : []
        })
      }
      const result = await saving.withSourceLock(
        [...changes.keys()],
        async () => {
          if (
            destination().some(
              ({ editor }) => saving.state(editor).peek().dirty
            )
          )
            return new Error(
              'Save your edits before applying Zookeeper changes.'
            )
          await operations.applyEdits(root, edits, progress)
          await Promise.all(
            destination().map(async ({ editor, contents, opening }) => {
              if (contents === null) {
                const state = saving.state(editor).peek()
                if (!state.dirty && !state.saving)
                  editors.closeEditor(editor.id)
                return
              }
              await refreshEditorSource(
                editor,
                opening.signal,
                saving,
                async () => contents
              )
            })
          )
        }
      )
      if (result instanceof Error) return Promise.reject(result)
    },
  }
}
