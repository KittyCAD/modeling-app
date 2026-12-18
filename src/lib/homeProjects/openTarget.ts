import { projectWorkspaceHref } from '@src/lib/workspaces/tabs'
import type {
  HomeProjectActionsService,
  HomeProjectEntry,
} from '@src/registry/contracts/homeProjects'

export function recentProjectHref(
  entry: Pick<HomeProjectEntry, 'localProjectPath' | 'remoteProjectId'>,
  workspace?: string
) {
  const project = entry.localProjectPath
    ? { kind: 'local' as const, path: entry.localProjectPath }
    : entry.remoteProjectId
      ? { kind: 'cloud' as const, id: entry.remoteProjectId }
      : undefined
  return (
    project && projectWorkspaceHref({ scope: 'project', project }, workspace)
  )
}

/** A Workspace can show an empty local project. The library handoff needs
 * an entry file, or a remote project the library can materialize first. */
export function homeProjectOpenTarget(
  project: HomeProjectEntry,
  actions: Pick<HomeProjectActionsService, 'canOpen'>,
  navigate?: (href: string, newTab?: boolean) => void | Promise<void>
) {
  if (!actions.canOpen(project)) return
  const href = navigate && recentProjectHref(project)
  if (navigate && href)
    return {
      kind: 'workspace' as const,
      open: (newTab?: boolean) =>
        newTab ? navigate(href, true) : navigate(href),
    }
  if (project.defaultFile || project.remoteProjectId)
    return { kind: 'library' as const }
}
