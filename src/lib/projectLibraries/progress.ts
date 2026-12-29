import { signal } from '@preact/signals-core'
import type {
  PendingProjectAction,
  LibraryProjectOperations,
} from '@src/lib/projectLibraries/registry/projectOperations'
import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'

/** Share card progress with actions started from menus and the command palette. */
export function withProjectProgress(
  actions: Omit<LibraryProjectOperations, 'pendingActions'>
): LibraryProjectOperations {
  const pendingActions = signal<ReadonlyMap<string, PendingProjectAction>>(
    new Map()
  )
  const run = async <T>(
    project: ProjectCatalogEntry,
    action: PendingProjectAction,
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
    duplicateToLibrary: (project, libraryId, options) =>
      run(project, 'Duplicating', () =>
        actions.duplicateToLibrary(project, libraryId, options)
      ),
    separateProjectCopies: (project, keep) =>
      run(project, 'Separating', () =>
        actions.separateProjectCopies(project, keep)
      ),
  }
}
