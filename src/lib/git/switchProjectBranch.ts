import { batch } from '@preact/signals-core'
import { applyEditorSource } from '@src/lib/editors/refreshEditorSource'
import type { EditorsService } from '@src/lib/editors/registry/contract'
import type {
  OpenProjectSession,
  ProjectSessionService,
} from '@src/lib/projectSession/next/contract'
import { hasFile } from '@src/lib/projectSession/next/fileTree'
import { readProject } from '@src/lib/projectSession/next/utils'
import type { EditorSave } from '@src/lib/save/registry/contract'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

export async function switchProjectBranch(
  session: OpenProjectSession,
  deps: {
    projects: ProjectSessionService
    editors: EditorsService
    saving: EditorSave
    files: FileOperationsRegistryService
    checkout: () => Promise<Error | undefined>
    unlock: () => void
  }
) {
  const { editors, saving, files } = deps
  const open = () =>
    editors.editors
      .peek()
      .filter((editor) => editors.openingFor(editor) === session)
  const busy = () =>
    open().some((editor) => {
      const state = saving.state(editor).peek()
      return state.dirty || state.saving || state.error
    })
  const unsaved = new Error('Save your changes before switching branches.')
  if (busy()) return unsaved
  const sources = open().flatMap((editor) => editor.src.peek() ?? [])
  return saving.withSourceLock(sources, async () => {
    if (busy()) return unsaved
    const error = await deps.checkout()
    if (error || session.signal.aborted) return error
    const { contents, metadata } = session.project.peek()
    const project = await readProject(files, contents.path, {
      library: metadata.library,
      signal: session.signal,
    }).catch(() => undefined)
    const updates = await Promise.all(
      open().map(async (editor) => {
        const src = editor.src.peek()
        if (!src) return
        if (!project || !hasFile(project, src)) return { editor, src }
        try {
          const stat = await files.stat(src, { followSymlinks: false })
          if (stat.kind === 'file')
            return { editor, src, bytes: await files.readFile(src) }
        } catch {
          return { editor, src, failed: true }
        }
        return { editor, src }
      })
    )
    // Unlock and adopt together so autosave cannot observe the old document on the new branch.
    return batch(() => {
      deps.unlock()
      if (session.signal.aborted) return
      let failed = !project || !!deps.projects.updateProject(session, project)
      for (const update of updates) {
        if (!update) continue
        const { editor, src, bytes } = update
        if (
          editor.signal.aborted ||
          editor.src.peek() !== src ||
          saving.state(editor).peek().dirty
        )
          continue
        if (bytes && !applyEditorSource(editor, saving, bytes)) continue
        editors.closeEditor(editor.id)
        if (bytes || update.failed) failed = true
      }
      if (failed)
        return new Error(
          'Branch switched, but some files could not reload. Reopen the project.'
        )
    })
  })
}
