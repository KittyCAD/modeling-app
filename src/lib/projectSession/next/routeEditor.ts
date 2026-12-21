import type { ProjectDestination } from '@src/lib/workspaces/registry/contract'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import * as Schema from 'effect/Schema'
import fsZds from '@src/lib/fs-zds'
import { toProjectRelativePath } from '@src/lib/paths'
import { resolveProjectEntrypoint } from '@src/lib/projectSession/next/fileTree'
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

/** Bare links discover an entrypoint. An explicit file must exist in this project. */
export function projectRouteFile(
  target: ProjectDestination,
  project: Project,
  mode: 'navigate' | 'refresh' = 'navigate',
  displayedSource?: string
): { path: string; relative: string } | Error | undefined {
  let relative = target.file
  if (relative === null) {
    if (target.projectOnly) return
    const workspace = target.workspace
    if (
      workspace === 'project' ||
      workspace === 'interface-project' ||
      workspace?.startsWith('user.project.') ||
      workspace?.startsWith('shared.project.')
    )
      return
    const entrypoint = resolveProjectEntrypoint(project)
    if (!entrypoint) return
    relative = toProjectRelativePath(project.contents.path, entrypoint.path)
  }
  if (!Schema.is(ProjectFilePath)(relative))
    return new Error('Expected a project-relative file path')
  const path = fsZds.join(project.contents.path, relative)
  if (!hasFile(project.contents.children, path)) {
    // A refresh can remove the file under an open Tab. Resolve the new
    // entrypoint without silently redirecting a broken link on initial load.
    if (mode === 'refresh' && target.file !== null) {
      if (
        displayedSource &&
        hasFile(project.contents.children, displayedSource)
      ) {
        return projectRouteFile(
          {
            ...target,
            file: toProjectRelativePath(project.contents.path, displayedSource),
          },
          project
        )
      }
      return projectRouteFile({ file: null, workspace: null }, project)
    }
    return new Error('The requested file is unavailable in this project')
  }
  return { path, relative }
}

export async function openProjectRouteEditor(
  app: Pick<App, 'registry'>,
  session: OpenProjectSession,
  file: { path: string },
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
