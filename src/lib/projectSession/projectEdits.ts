import {
  projectEditHistory,
  type ProjectHistoryInputs,
} from '@src/lib/projectSession/projectEditHistory'
import { refreshEditorSource } from '@src/lib/editors/refreshEditorSource'
import type { EditorsService } from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { ProjectOperationsService } from '@src/lib/projectSession/projectOperations'
import type { EditorSave } from '@src/lib/save/registry/contract'

type ApplyEdits = ProjectOperationsService['applyEdits']
export interface ProjectEdits {
  applyEdits: ApplyEdits
  beginGroup?: () => ProjectEditGroup
}

/** A user can undo several successful batches together. Finish after
 * the last write settles, including when later work fails or is cancelled. */
export interface ProjectEditGroup {
  applyEdits: ApplyEdits
  finish: () => void
}

export function undoableProjectEdits(inputs: ProjectHistoryInputs) {
  const { opening, operations, editors, saving } = inputs
  return {
    ...projectEdits(opening, operations, editors, saving),
    beginGroup(this: void): ProjectEditGroup {
      const group = projectEditHistory(inputs)
      const write = writer(opening, operations, editors, saving, group)
      let finished = false
      return {
        applyEdits: (...args) =>
          finished
            ? Promise.reject(new Error('Project edit group has finished.'))
            : write(...args),
        finish() {
          if (finished) return
          finished = true
          group.finish()
        },
      }
    },
  }
}

/** A retained opening must still own the target at write time. Background
 * writes can start before a project opens, so look up their buffers again
 * after storage settles. Both paths serialize with autosave. */
export function projectEdits(
  target:
    | OpenProjectSession
    | ((root: string) => OpenProjectSession | undefined),
  operations: Pick<ProjectOperationsService, 'applyEdits'>,
  editors: Pick<EditorsService, 'editors' | 'openingFor' | 'closeEditor'>,
  saving: Pick<EditorSave, 'state' | 'adopt' | 'withSourceLock'>
): ProjectEdits {
  return { applyEdits: writer(target, operations, editors, saving) }
}

function writer(
  target:
    | OpenProjectSession
    | ((root: string) => OpenProjectSession | undefined),
  operations: Pick<ProjectOperationsService, 'applyEdits'>,
  editors: Pick<EditorsService, 'editors' | 'openingFor' | 'closeEditor'>,
  saving: Pick<EditorSave, 'state' | 'adopt' | 'withSourceLock'>,
  group?: ReturnType<typeof projectEditHistory>
): ApplyEdits {
  return async (root, edits, progress) => {
    const retained = typeof target !== 'function'
    const current = () => (retained ? target : target(root))
    const live = (opening: OpenProjectSession | undefined) =>
      opening &&
      !opening.signal.aborted &&
      opening.project.peek().contents.path === root
    const changes = new Map(edits.map((edit) => [edit.path, edit.contents]))
    function destination() {
      const opening = current()
      if (!opening || !live(opening)) return []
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
        const conflict = () => {
          const opening = current()
          if (retained && !live(target))
            return new Error('This project has closed.')
          if (
            opening &&
            live(opening) &&
            !opening.project.peek().metadata.readWriteAccess
          )
            return new Error('This project is read-only.')
          if (
            destination().some(
              ({ editor }) => saving.state(editor).peek().dirty
            )
          )
            return new Error('Save your edits before applying project changes.')
        }
        const error = conflict()
        if (error) return error
        const batch = group ? await group.prepare(edits) : undefined
        if (batch) {
          const changed = conflict()
          if (changed) return changed
        }
        try {
          await operations.applyEdits(root, edits, progress)
        } catch (cause) {
          if (!batch) return Promise.reject(cause)
          return batch.rollback(
            cause instanceof Error
              ? cause
              : new Error('Failed to apply project edits.', { cause })
          )
        }
        batch?.accept()
        await Promise.all(
          destination().map(async ({ editor, contents, opening }) => {
            if (contents === null) {
              const state = saving.state(editor).peek()
              if (!state.dirty && !state.saving) {
                group?.rememberDeletion(editor, editor.src.peek() ?? '')
                editors.closeEditor(editor.id)
              }
              return
            }
            await refreshEditorSource(
              editor,
              opening.signal,
              saving,
              async () =>
                editor.binary && typeof contents === 'string'
                  ? new TextEncoder().encode(contents)
                  : contents
            )
          })
        )
      }
    )
    if (result instanceof Error) return Promise.reject(result)
  }
}
