import type { LibraryProjectOperations } from '@src/lib/projectLibraries/registry/projectOperations'
import { findCatalogProjectByPath } from '@src/lib/projectLibraries/catalog'
import type { Project } from '@src/lib/projectSession/next/types'
import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'

export function activeProjectEntry(
  entries: readonly ProjectCatalogEntry[],
  current: Project | undefined
) {
  return current?.storage
    ? entries.find(
        (entry) => entry.remoteProjectId === current.storage?.projectId
      )
    : current && findCatalogProjectByPath(entries, current.contents.path)
}

export function getHomeProjectOpenState(
  project: ProjectCatalogEntry,
  actions: Pick<LibraryProjectOperations, 'pendingActions' | 'canOpen'>,
  hasDestination: boolean,
  opening = false
) {
  const pendingAction =
    actions.pendingActions.value.get(project.id) ??
    (opening ? 'Opening' : undefined)
  const isBusy = pendingAction !== undefined
  const canOpen = actions.canOpen(project) && hasDestination
  const busyReason = isBusy
    ? 'Wait for the current project action to finish.'
    : undefined
  const openDisabledReason =
    busyReason ??
    (!canOpen
      ? !project.readWriteAccess
        ? 'You need access to open this project.'
        : !project.defaultFile && !project.remoteProjectId
          ? 'This project has no file to open.'
          : 'This project cannot be opened from this library.'
      : undefined)
  const readOnlyProjectDescription =
    project.source === 'remote' && !project.readWriteAccess
      ? 'You have view-only access to this project since you are not the author. Duplicate as your own to get edit access.'
      : undefined
  return {
    canOpen,
    isBusy,
    pendingAction,
    busyReason,
    openDisabledReason,
    readOnlyProjectDescription,
    hasCloudConflict: Boolean(project.conflict && project.localProjectPath),
    hasCloudSyncFailure: Boolean(project.syncFailure),
    hasDuplicateProjectId: Boolean(project.duplicateProjectIdPaths?.length),
  }
}
