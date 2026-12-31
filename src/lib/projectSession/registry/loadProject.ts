import { loadProjectView } from '@src/lib/projectSession/next/projectViewLoader'
import { parseCloudProjectId } from '@src/lib/cloudProjects/projectId'
import type { App } from '@src/lib/app'
import type { ProjectAddress } from '@src/lib/projectSession/address'
import { openProject } from '@src/lib/projectSession/registry/openProject'
import { resolveNavigation } from '@src/lib/workspaces/navigation'
import { navigationFacet } from '@src/lib/workspaces/registry/contract'
import { type LoadInput, redirect } from '@src/lib/navigation/navigation'
import { PATHS } from '@src/lib/navigation/paths'
import { cloudProjectSignIn } from '@src/lib/cloudProjects/registry/signIn'
import { routerService } from '@src/lib/navigation/registry/contract'
import { VersionUnavailableError } from '@src/lib/versionControl/registry/contract'
import toast from 'react-hot-toast'

/** All Project addresses open through the same session and file selection policy. */
export async function loadProject(
  app: App,
  project: ProjectAddress,
  { url, signal }: LoadInput
) {
  const versionId = url.searchParams.get('version') ?? undefined
  if (project.type === 'cloud') {
    if (!parseCloudProjectId(project.projectId))
      return Promise.reject(new Error('Expected a cloud project API ID'))
    const signIn = await cloudProjectSignIn(app, url, signal)
    signal.throwIfAborted()
    if (signIn) return redirect(signIn)
  } else if (!project.path)
    return Promise.reject(new Error('No local directory path provided'))
  if (versionId !== undefined && !/^[a-z0-9-]+$/i.test(versionId))
    return Promise.reject(new Error('Invalid project version ID'))
  const source = { ...project, versionId }
  const { target, problem } = resolveNavigation(
    url,
    app.registry.get(navigationFacet)
  )
  if (problem) return Promise.reject(new Error(problem))
  // Load the canvas before the project is shown, so it doesn't flash a spinner.
  try {
    const [result] = await Promise.all([
      openProject(app, { source, target, signal }),
      loadProjectView(),
    ])
    if (result === 'superseded') return redirect(PATHS.HOME)
  } catch (error) {
    if (!(error instanceof VersionUnavailableError))
      return Promise.reject(error)
    signal.throwIfAborted()
    toast.error(error.message)
    // Keep the current tab on click. A direct link has no pending visit to cancel.
    app.registry.required(routerService).cancelPending()
    return redirect(PATHS.HOME)
  }
}
