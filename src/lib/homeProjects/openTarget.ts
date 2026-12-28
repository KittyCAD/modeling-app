import { recentProjectHref } from '@src/lib/workspaces/tabs'
export { recentProjectHref }
import type { LibraryProjectOperations } from '@src/lib/projectLibraries/registry/projectOperations'
import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'

/** A Workspace can show an empty local project. The library handoff needs
 * an entry file, or a remote project the library can materialize first. */
export function homeProjectOpenTarget(
  project: ProjectCatalogEntry,
  actions: Pick<LibraryProjectOperations, 'canOpen'>,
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
