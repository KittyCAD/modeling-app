import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import { historyField, isolateHistory } from '@codemirror/commands'
import { Transaction } from '@codemirror/state'
import { batch } from '@preact/signals-core'
import { committedInteractiveEdit } from '@src/lib/editors/historyReplay'
import type { Editor, EditorsService } from '@src/lib/editors/registry/contract'
import { FileNotFound } from '@src/lib/fileSystem/fileOperations'
import { assertProjectPathWithoutSymlinks } from '@src/lib/fileSystem/projectPath'
import { buildMinimalDocumentChange } from '@src/lib/minimalDocumentChange'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type {
  HistoryDirection,
  ProjectHistory,
} from '@src/lib/projectSession/next/history'
import type { ProjectOperationsService } from '@src/lib/projectSession/projectOperations'
import type { EditorSave } from '@src/lib/save/registry/contract'
import { reportRejection } from '@src/lib/trap'
import type { ProjectFileEdit } from '@src/lib/projectSession/projectOperations'

type PlannedEdit = {
  path: string
  before: string | null
  contents: string | null
}

interface Snapshot {
  absolutePath: string
  previousContent: string | null
  nextContent: string | null
}

export interface ProjectHistoryInputs {
  opening: OpenProjectSession
  history: ProjectHistory
  files: Pick<FileOperationsRegistryService, 'stat' | 'readFile'>
  operations: Pick<ProjectOperationsService, 'applyEdits'>
  editors: Pick<
    EditorsService,
    'editors' | 'openingFor' | 'closeEditor' | 'openEditor'
  >
  saving: Pick<EditorSave, 'withSourceLock' | 'adopt' | 'state'>
  refresh: () => Promise<void>
}

const normalize = (text: string) => text.replace(/\r\n?/g, '\n')

/** A group belongs to the project opening, even if its original view
 * closes. Storage snapshots cover unopened imports and absent paths as well. */
export function projectEditHistory({
  opening,
  history,
  files,
  operations,
  editors,
  saving,
  refresh,
}: ProjectHistoryInputs) {
  const root = opening.project.peek().contents.path
  const live = () =>
    !opening.signal.aborted &&
    opening.project.peek().contents.path === root &&
    opening.project.peek().metadata.readWriteAccess
  const read = async (path: string) => {
    await assertProjectPathWithoutSymlinks(files, root, path)
    try {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
        await files.readFile(path)
      )
    } catch (error) {
      if (error instanceof FileNotFound) return null
      return Promise.reject(error)
    }
  }
  const buffers = (path: string) =>
    editors.editors
      .peek()
      .filter(
        (editor) =>
          editors.openingFor(editor) === opening &&
          editor.src.peek() === path &&
          !editor.signal.aborted
      )
  // Deleted files have no live Editor. Keep only their CodeMirror history
  // and position in the project undo stack until the file is recreated.
  const suspend = (editor: Editor) => {
    const text = editor.contents.peek()
    const field = editor.state.field(historyField)
    const resume = history.suspend(editor)
    return (path: string, contents: string) => {
      if (text !== contents) return
      const restored = editors.openEditor(path, contents, opening, {
        text,
        field,
      })
      if (restored instanceof Error) reportRejection(restored)
      else resume(restored)
    }
  }
  type Restore = ReturnType<typeof suspend>
  const removed = new Map<string, Restore>()
  const rememberDeletion = (editor: Editor, path: string) =>
    removed.set(path, suspend(editor))
  async function rollback(planned: readonly PlannedEdit[], error: Error) {
    // Some backends can fail after a prefix of the batch was written.
    // Never overwrite a third party's replacement during recovery.
    const failures: unknown[] = []
    for (const { path, before, contents } of [...planned].reverse()) {
      try {
        const current = await read(path)
        if (current === before) continue
        if (current !== contents)
          failures.push(new Error('File changed during recovery: ' + path))
        else await operations.applyEdits(root, [{ path, contents: before }])
      } catch (failure) {
        failures.push(failure)
      }
    }
    if (failures.length)
      return new AggregateError(
        [error, ...failures],
        'Project edit failed and could not be fully rolled back.'
      )
    return error
  }
  const commit = (snapshots: readonly Snapshot[], position?: number) => {
    const changes = snapshots.filter(
      (file) => file.previousContent !== file.nextContent
    )
    if (!changes.length || !live()) return
    const archived = new Map<string, Restore>()
    for (const { absolutePath: path } of changes) {
      const restore = removed.get(path)
      if (restore) archived.set(path, restore)
      removed.delete(path)
    }
    const paths = changes.map((file) => file.absolutePath)
    const replay = async (direction: HistoryDirection) => {
      const planned = changes.map(
        ({ absolutePath: path, previousContent, nextContent }) => ({
          path,
          before: direction === 'undo' ? nextContent : previousContent,
          contents: direction === 'undo' ? previousContent : nextContent,
        })
      )
      const result = await saving.withSourceLock(paths, async () => {
        const validateBuffers = () => {
          if (!live()) return new Error('The project is closed or read-only.')
          for (const { path, before } of planned) {
            for (const editor of buffers(path)) {
              if (
                editor.binary ||
                editor.readOnly.peek() ||
                before === null ||
                editor.contents.peek() !== normalize(before)
              )
                return new Error(
                  'Cannot replay project edits because the open file changed: ' +
                    path
                )
            }
          }
        }
        const invalid = validateBuffers()
        if (invalid) return invalid
        for (const { path, before } of planned) {
          if ((await read(path)) !== before)
            return new Error(
              'Cannot replay project edits because the stored file changed: ' +
                path
            )
        }
        const stale = validateBuffers()
        if (stale) return stale
        const error = await operations
          .applyEdits(root, planned)
          .then(validateBuffers, (cause: unknown) =>
            cause instanceof Error
              ? cause
              : new Error('Failed to replay project edits.', { cause })
          )
        if (error) return rollback(planned, error)
        batch(() => {
          for (const { path, contents } of planned) {
            for (const editor of buffers(path)) {
              if (contents === null) {
                archived.set(path, suspend(editor))
                editors.closeEditor(editor.id)
                continue
              }
              const text = normalize(contents)
              history.replayMember(editor, direction)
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
            if (contents !== null && archived.has(path)) {
              archived.get(path)?.(path, normalize(contents))
              archived.delete(path)
            }
          }
        })
        return true
      })
      if (result instanceof Error) return Promise.reject(result)
      // A tree refresh cannot undo a successful storage transaction.
      await refresh().catch(reportRejection)
      return true
    }
    const target = {
      signal: opening.signal,
      undo: () => replay('undo'),
      redo: () => replay('redo'),
    }
    const members: { editor: Editor; before: string; after: string }[] = []
    for (const { absolutePath, previousContent, nextContent } of changes) {
      if (nextContent === null || previousContent === null) continue
      for (const editor of buffers(absolutePath)) {
        if (
          editor.binary ||
          editor.readOnly.peek() ||
          editor.contents.peek() !== normalize(nextContent)
        )
          continue
        members.push({
          editor,
          before: normalize(previousContent),
          after: normalize(nextContent),
        })
      }
    }
    const commitDocuments = () => {
      for (const { editor, before, after } of members) {
        editor.dispatch({
          effects: committedInteractiveEdit.of({ before, after }),
          annotations: isolateHistory.of('full'),
        })
      }
    }
    if (changes.length === 1 && members.length === 1) commitDocuments()
    else history.recordGroup(target, commitDocuments, position)
  }
  const snapshots = new Map<string, Snapshot>()
  let position: number | undefined
  // Capture after prior saves settle. Publish these snapshots only once
  // storage accepts the batch, so a failed write leaves earlier edits undoable.
  async function prepare(edits: readonly ProjectFileEdit[]) {
    position ??= history.position()
    // Undo spans the whole reply. Recovery restores only this batch, including
    // any earlier edits to the same file that already succeeded.
    const planned: PlannedEdit[] = []
    for (const { path, contents } of edits) {
      const previous = snapshots.get(path)
      const current = await read(path)
      if (previous && previous.nextContent !== current)
        return Promise.reject(
          new Error('File changed between project edits: ' + path)
        )
      planned.push({
        path,
        before: current,
        contents:
          contents instanceof Uint8Array
            ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
                contents
              )
            : contents,
      })
    }
    return {
      accept() {
        for (const { path, before, contents } of planned) {
          const previous = snapshots.get(path)
          snapshots.set(path, {
            absolutePath: path,
            previousContent: previous ? previous.previousContent : before,
            nextContent: contents,
          })
        }
      },
      rollback: (error: Error) => rollback(planned, error),
    }
  }
  return {
    prepare,
    rememberDeletion,
    finish: () => commit([...snapshots.values()], position),
  }
}
