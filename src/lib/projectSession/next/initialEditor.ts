import fsZds from '@src/lib/fs-zds'
import { PROJECT_ENTRYPOINT } from '@src/lib/constants'
import type { App } from '@src/lib/app'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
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
  const project = session.project.peek()
  const files = projects.listFiles()
  const configured = project.metadata.defaultFile
    ? fsZds.join(project.contents.path, project.metadata.defaultFile)
    : undefined
  const entrypoint = fsZds.join(project.contents.path, PROJECT_ENTRYPOINT)
  // A deep link may only select a file discovered in this opening.
  const requested = requestedFile
    ? fsZds.join(project.contents.path, requestedFile)
    : undefined
  const initial =
    files.find((file) => file.path === requested) ??
    files.find((file) => file.path === configured) ??
    files.find((file) => file.path === entrypoint) ??
    files
      .filter((file) => fsZds.extname(file.path).toLowerCase() === '.kcl')
      .sort((a, b) => a.path.localeCompare(b.path))[0]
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
  if (!editors.views.peek().some((view) => view.editor === editor)) {
    const view = editors.createView(editor)
    if (isErr(view)) return view
  }
}
