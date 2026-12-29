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
import { navigationFacet } from '@src/lib/workspaces/registry/contract'
import { type LoadInput, redirect } from '@src/lib/navigation/navigation'
import { PATHS } from '@src/lib/navigation/paths'
import { cloudProjectSignIn } from '@src/lib/cloudProjects/registry/signIn'

/** All Project addresses open through the same session and file selection policy. */
export async function loadProject(
  app: App,
  project: ProjectAddress,
  { url, signal, state }: LoadInput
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
  // A chat resumes the tab's last file if it still exists. Pasted links
  // never carry this in-process preference and must open the exact file.
  const target: ProjectTarget =
    state?.resumeTabFile === true && requested.kind === 'file'
      ? { kind: 'entrypoint', preferredFile: requested.path }
      : requested
  // Load the canvas before the project is shown, so it doesn't flash a spinner.
  const [result] = await Promise.all([
    openProject(app, { source, target, signal }),
    loadProjectView(),
  ])
  if (result === 'superseded') return redirect(PATHS.HOME)
}
