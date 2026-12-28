import { getCatalogProjectDisplayName } from '@src/lib/projectLibraries/catalog'
import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'

export function shouldDeleteRemoteOnProjectDelete(
  project: Pick<ProjectCatalogEntry, 'deleteRemoteOnDelete' | 'remoteProjectId'>
) {
  return Boolean(project.remoteProjectId && project.deleteRemoteOnDelete)
}

export function shouldPreserveRemoteOnProjectDelete(
  project: Pick<
    ProjectCatalogEntry,
    'deleteRemoteOnDelete' | 'localProjectPath' | 'remoteProjectId'
  >
): boolean {
  return Boolean(
    project.localProjectPath &&
      project.remoteProjectId &&
      !shouldDeleteRemoteOnProjectDelete(project)
  )
}

export function getProjectDeleteWarningMessage(
  project: ProjectCatalogEntry,
  projectDisplayName = getCatalogProjectDisplayName(project)
) {
  if (shouldPreserveRemoteOnProjectDelete(project)) {
    return `This will delete the local copy of "${projectDisplayName}". The cloud version will not be deleted.`
  }

  return `This will permanently delete the project "${projectDisplayName}" and all its contents.`
}
