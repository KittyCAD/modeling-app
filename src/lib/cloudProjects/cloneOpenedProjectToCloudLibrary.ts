import fsZds from '@src/lib/fs-zds'
import {
  findCatalogProjectByPath,
  getCatalogProjectDisplayName,
} from '@src/lib/projectLibraries/catalog'
import { projectRoute } from '@src/lib/navigation/paths'
import { CLOUD_PROJECT_LIBRARY_TYPE } from '@src/lib/projectLibraries'
import type { LibraryProjectOperations } from '@src/lib/projectLibraries/registry/projectOperations'
import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'
import type { Navigate } from '@src/lib/navigation/entry'

/** Create a cloud project without changing the source, then open the new project. */
export async function cloneOpenedProjectToCloudLibrary({
  actions,
  entries,
  projectPath,
  navigate,
  title,
}: {
  actions:
    | Pick<
        LibraryProjectOperations,
        'getDuplicateToLibraryTargets' | 'duplicateToLibrary'
      >
    | undefined
  entries: readonly ProjectCatalogEntry[]
  projectPath: string
  navigate: Navigate
  title: string
}): Promise<{ defaultFile: string; projectPath: string } | Error> {
  const homeProject = findCatalogProjectByPath(entries, projectPath)
  const cloudLibraryTarget = homeProject
    ? actions
        ?.getDuplicateToLibraryTargets(homeProject)
        .find((target) => target.library.type === CLOUD_PROJECT_LIBRARY_TYPE)
    : undefined

  if (!actions || !homeProject || !cloudLibraryTarget) {
    return new Error('No cloud library is available for the open project.')
  }

  try {
    const created = await actions.duplicateToLibrary(
      homeProject,
      cloudLibraryTarget.library.id,
      { title }
    )
    if (!created?.defaultFile) {
      return new Error(
        'Creating the cloud project did not return its file path.'
      )
    }

    const projectPath =
      created.localProjectPath ?? fsZds.dirname(created.defaultFile)
    await navigate(projectRoute(created.address))
    return {
      defaultFile: created.defaultFile,
      projectPath,
    }
  } catch (error) {
    return error instanceof Error
      ? error
      : new Error('Creating a cloud project from the open project failed.')
  }
}

/**
 * Persists the publication title through the owning project library's rename
 * operation. This keeps project settings serialization in the domain API that
 * already owns it and completes before publication snapshots any files.
 */
export async function updateProjectTitleForPublication({
  actions,
  entries,
  projectPath,
  title,
}: {
  actions: Pick<LibraryProjectOperations, 'canRename' | 'rename'> | undefined
  entries: readonly ProjectCatalogEntry[]
  projectPath: string
  title: string
}): Promise<true | Error> {
  try {
    const homeProject = findCatalogProjectByPath(entries, projectPath)
    if (!actions || !homeProject || !actions.canRename(homeProject)) {
      return new Error('The open project title could not be updated.')
    }
    if (getCatalogProjectDisplayName(homeProject) === title) {
      return true
    }

    await actions.rename(homeProject, title, { notify: false })
    return true
  } catch (error) {
    return error instanceof Error
      ? error
      : new Error('Updating the project title failed.')
  }
}
