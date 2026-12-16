import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import * as Schema from 'effect/Schema'
import fsZds from '@src/lib/fs-zds'
import type { App } from '@src/lib/app'
import type { FileEntry } from '@src/lib/project'
import {
  projectSessionService,
  type OpenProjectSession,
} from '@src/lib/projectSession/next/contract'
import type { Project } from '@src/lib/projectSession/next/types'
import { loadProjectEditor } from '@src/lib/editors/loadProjectEditor'
import { editorsService } from '@src/lib/editors/registry/contract'
import { ProjectFilePath } from '@src/lib/workspaces/scope'
import { isErr } from '@src/lib/trap'

function hasFile(entries: readonly FileEntry[], path: string): boolean {
  return entries.some((entry) =>
    entry.children === null
      ? entry.path === path
      : hasFile(entry.children, path)
  )
}

/** Resolve an explicit file before changing the selected project. */
export function projectRouteFile(
  request: Pick<Request, 'url'> | URL,
  project: Project,
  target?: { file: string | null; workspace: string | null }
): { path: string; relative: string } | Error | undefined {
  const params = (request instanceof URL ? request : new URL(request.url))
    .searchParams
  let relative = target?.file ?? params.get('file')
  if (relative === null) {
    const workspace = target?.workspace ?? params.get('workspace')
    if (
      workspace === 'project' ||
      workspace?.startsWith('user.project.') ||
      workspace?.startsWith('shared.project.')
    )
      return
    const configured = project.metadata.defaultFile
    relative =
      [configured, 'main.kcl'].find(
        (path) =>
          Schema.is(ProjectFilePath)(path) &&
          hasFile(
            project.contents.children,
            fsZds.join(project.contents.path, path)
          )
      ) ?? null
    if (!relative) return
  }
  if (!Schema.is(ProjectFilePath)(relative))
    return new Error('Expected a project-relative file path')
  const path = fsZds.join(project.contents.path, relative)
  if (!hasFile(project.contents.children, path))
    return new Error('The requested file is unavailable in this project')
  return { path, relative }
}

export async function openProjectRouteEditor(
  app: Pick<App, 'registry'>,
  session: OpenProjectSession,
  file: { path: string; relative: string },
  signal: AbortSignal,
  operations: Pick<FileOperationsRegistryService, 'readFile'>
) {
  const projects = app.registry.required(projectSessionService)
  const editors = app.registry.required(editorsService)
  if (projects.currentSession.peek() !== session || session.signal.aborted)
    return new Error('The project changed before its editor opened')
  const editor = await loadProjectEditor(
    file.path,
    editors,
    () => app.registry.optional(projectSessionService),
    () => operations,
    { signal: AbortSignal.any([signal, session.signal]), reuseExisting: true }
  )
  signal.throwIfAborted()
  if (isErr(editor)) return editor
  if (projects.currentSession.peek() !== session || session.signal.aborted)
    return new Error('The project changed before its editor opened')
  if (!editors.areaGroups.peek().some((view) => view.editor === editor)) {
    const view = editors.createAreaGroup(editor)
    if (isErr(view)) return view
  }
}
