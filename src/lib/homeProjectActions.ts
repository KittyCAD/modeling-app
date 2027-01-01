import { signal } from '@preact/signals-core'
import type {
  HomeProjectAction,
  HomeProjectActionsService,
  HomeProjectEntry,
} from '@src/registry/contracts/homeProjects'

export function getHomeProjectOpenState(
  project: HomeProjectEntry,
  actions: HomeProjectActionsService,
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
    editDisabledReason:
      openDisabledReason ??
      readOnlyProjectDescription ??
      (!project.readWriteAccess ? 'This project is read-only.' : undefined),
    hasCloudConflict: Boolean(project.conflict && project.localProjectPath),
    hasCloudSyncFailure: Boolean(project.syncFailure),
    hasDuplicateProjectId: Boolean(project.duplicateProjectIdPaths?.length),
    hasDuplicateRealizations: Boolean(project.duplicateRealizations?.length),
  }
}

/** Share card progress with actions started from menus and the command palette. */
export function withHomeProjectActionStatus(
  actions: Omit<HomeProjectActionsService, 'pendingActions'>
): HomeProjectActionsService {
  const pendingActions = signal<ReadonlyMap<string, HomeProjectAction>>(
    new Map()
  )
  const run = async <T>(
    project: HomeProjectEntry,
    action: HomeProjectAction,
    work: () => Promise<T>
  ): Promise<T> => {
    if (pendingActions.peek().has(project.id))
      return Promise.reject(
        new Error('Wait for the current project action to finish.')
      )
    pendingActions.value = new Map(pendingActions.peek()).set(
      project.id,
      action
    )
    try {
      return await work()
    } finally {
      const pending = new Map(pendingActions.peek())
      pending.delete(project.id)
      pendingActions.value = pending
    }
  }
  return {
    ...actions,
    pendingActions,
    open: (project) => run(project, 'Opening', () => actions.open(project)),
    rename: (project, name, options) =>
      run(project, 'Renaming', () => actions.rename(project, name, options)),
    delete: (project) =>
      run(project, 'Deleting', () => actions.delete(project)),
    duplicate: (project) =>
      run(project, 'Duplicating', () => actions.duplicate(project)),
    duplicateToLibrary: (project, libraryId, options) =>
      run(project, 'Duplicating', () =>
        actions.duplicateToLibrary(project, libraryId, options)
      ),
    deleteDuplicateRealizations: (project, paths) =>
      run(project, 'Deleting', () =>
        actions.deleteDuplicateRealizations(project, paths)
      ),
    separateProjectCopies: (project, keep) =>
      run(project, 'Separating', () =>
        actions.separateProjectCopies(project, keep)
      ),
  }
}
