import { loadProjectView } from '@src/lib/projectSession/next/projectViewLoader'
import { parseCloudProjectId } from '@src/lib/cloudProjects/projectId'
import type { App } from '@src/lib/app'
import type {
  ProjectAddress,
  ProjectSource,
  ProjectTarget,
} from '@src/lib/projectSession/address'
import { openProject } from '@src/lib/projectSession/registry/openProject'
import { resolveNavigation } from '@src/lib/workspaces/navigation'
import {
  navigationFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { type LoadInput, redirect } from '@src/lib/navigation/navigation'
import { PATHS } from '@src/lib/navigation/paths'
import { cloudProjectSignIn } from '@src/lib/cloudProjects/registry/signIn'

/** All Project addresses open through the same session and file selection policy. */
export async function loadProject(
  app: App,
  project: ProjectAddress,
  { url, signal, state, traversal, stageSelection }: LoadInput
) {
  const versionId = url.searchParams.get('version') ?? undefined
  let source: ProjectSource
  if (project.type === 'cloud') {
    if (!parseCloudProjectId(project.projectId))
      return Promise.reject(new Error('Expected a cloud project API ID'))
    const signIn = await cloudProjectSignIn(app, url, signal)
    signal.throwIfAborted()
    if (signIn) return redirect(signIn)
    if (versionId !== undefined && !/^[a-z0-9-]+$/i.test(versionId))
      return Promise.reject(new Error('Invalid project version ID'))
    source = { ...project, versionId }
  } else {
    if (!project.path)
      return Promise.reject(new Error('No local directory path provided'))
    if (versionId !== undefined)
      return Promise.reject(
        new Error('Local project versions are unavailable.')
      )
    source = project
  }
  const { target: requested, problem } = resolveNavigation(
    url,
    app.registry.get(navigationFacet)
  )
  if (problem) return Promise.reject(new Error(problem))
  // Only a live tab for this project and revision can resume a stale file
  // during Back or Forward. Pasted URLs remain strict.
  function returningToTab() {
    if (state?.resumeTabFile === true) return true
    if (!traversal || !state?.workspaceTabId) return false
    const tab = app.registry
      .optional(workspaceTabsService)
      ?.items.peek()
      .find((item) => item.id === state.workspaceTabId)
    return (
      tab?.scope === 'project' &&
      tab.opening ===
        app.registry.required(projectSessionService).findRetained(source)
    )
  }
  const target: ProjectTarget =
    requested.kind === 'file' && returningToTab()
      ? { kind: 'entrypoint', preferredFile: requested.path }
      : requested
  // Opening the session publishes project settings and selection. Keep the
  // outgoing view in charge if the canvas import fails or the user cancels.
  await loadProjectView()
  signal.throwIfAborted()
  const result = await openProject(app, {
    source,
    target,
    signal,
    stageSelection,
  })
  if (result === 'superseded') return redirect(PATHS.HOME)
}
