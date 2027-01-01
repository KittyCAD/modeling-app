import { Transaction } from '@codemirror/state'
import { batch } from '@preact/signals-core'
import type { EditorsService } from '@src/lib/editors/registry/contract'
import { buildMinimalDocumentChange } from '@src/lib/minimalDocumentChange'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { ProjectOperationsService } from '@src/lib/projectSession/projectOperations'
import type { EditorSave } from '@src/lib/save/registry/contract'

export class UnsavedEditorChanges extends Error {}

/** The opening owns these buffers even after its last presentation detaches. */
export function openingEdits(
  opening: OpenProjectSession,
  operations: Pick<ProjectOperationsService, 'applyEdits'>,
  editors: Pick<EditorsService, 'editors' | 'openingFor' | 'closeEditor'>,
  saving: Pick<EditorSave, 'state' | 'adopt' | 'withSourceLock'>
): Pick<ProjectOperationsService, 'applyEdits'> {
  return {
    async applyEdits(root, edits, progress) {
      const changes = new Map(edits.map((edit) => [edit.path, edit.contents]))
      const affected = () =>
        editors.editors
          .peek()
          .filter(
            (editor) =>
              editors.openingFor(editor) === opening &&
              changes.has(editor.src.peek() ?? '')
          )
      const result = await saving.withSourceLock(
        [...changes.keys()],
        async () => {
          if (
            opening.signal.aborted ||
            opening.project.peek().contents.path !== root
          )
            return new Error('This project has closed.')
          if (affected().some((editor) => saving.state(editor).peek().dirty))
            return new UnsavedEditorChanges(
              'Save your edits before applying Zookeeper changes.'
            )
          await operations.applyEdits(root, edits, progress)
          if (opening.signal.aborted) return
          batch(() => {
            for (const editor of affected()) {
              const contents = changes.get(editor.src.peek() ?? '')
              if (contents === undefined || saving.state(editor).peek().dirty)
                continue
              if (contents === null) {
                editors.closeEditor(editor.id)
                continue
              }
              if (editor.binary) {
                editor.binary.value =
                  typeof contents === 'string'
                    ? new TextEncoder().encode(contents)
                    : contents
                continue
              }
              const text =
                typeof contents === 'string'
                  ? contents
                  : new TextDecoder().decode(contents)
              const update = buildMinimalDocumentChange(
                editor.contents.peek(),
                text
              )
              if (update)
                editor.dispatch({
                  changes: update,
                  annotations: Transaction.addToHistory.of(false),
                })
              saving.adopt(editor, text)
            }
          })
        }
      )
      if (result instanceof Error) return Promise.reject(result)
    },
  }
}
