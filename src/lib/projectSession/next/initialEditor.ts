import type { App } from '@src/lib/app'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { resolveProjectEntrypoint } from '@src/lib/projectSession/next/fileTree'
import { loadProjectEditor } from '@src/lib/editors/loadProjectEditor'
import { editorsService } from '@src/lib/editors/registry/contract'
import { type FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import { isErr } from '@src/lib/trap'

/** A requested file takes precedence over the configured file, main.kcl and other KCL files. */
export async function openInitialProjectEditor(
  app: App,
  session: OpenProjectSession,
  signal: AbortSignal,
  fileOperations: Pick<FileOperationsRegistryService, 'readFile'>,
  requestedFile?: string | null
) {
  const projects = app.registry.required(projectSessionService)
  const initial = resolveProjectEntrypoint(
    session.project.peek(),
    requestedFile
  )
  if (!initial) return
  const editors = app.registry.required(editorsService)
  const editor = await loadProjectEditor(
    initial.path,
    editors,
    () => app.registry.optional(projectSessionService),
    () => fileOperations,
    { signal, reuseExisting: true }
  )
  signal.throwIfAborted()
  if (isErr(editor)) return editor
  if (projects.currentSession.peek() !== session)
    return new Error('The project changed before its editor opened')
  if (!editors.areaGroups.peek().some((view) => view.editor === editor)) {
    const view = editors.createAreaGroup(editor)
    if (isErr(view)) return view
  }
}
