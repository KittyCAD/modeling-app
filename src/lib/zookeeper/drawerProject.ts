import {
  PROJECT_ARTIFACTS_DIRECTORY,
  PROJECT_IMAGE_NAME,
} from '@src/lib/constants'
import fsZds from '@src/lib/fs-zds'
import type { FileEntry, Project } from '@src/lib/project'
import { getProjectDisplayName } from '@src/lib/projectDisplayName'
import { CLOUD_PROJECT_LIBRARY_TYPE } from '@src/lib/projectLibraries'
import type {
  ProjectCatalogEntry,
  ProjectCatalogStatus,
} from '@src/lib/projectLibraries/registry/catalog'

function getLatestModifiedTime(entry: FileEntry): number | undefined {
  const ownModified = entry.metadata?.modified ?? undefined
  const childModified =
    entry.children
      ?.map(getLatestModifiedTime)
      .filter((modified): modified is number => modified !== undefined)
      .toSorted((a, b) => b - a)[0] ?? undefined

  if (ownModified === undefined) {
    return childModified
  }
  if (childModified === undefined) {
    return ownModified
  }
  return Math.max(ownModified, childModified)
}

function drawerProjectStatus(project: Project): ProjectCatalogStatus {
  if (project.cloudConflict) {
    return 'conflicted'
  }
  if (project.cloudProjectId) {
    return 'synced'
  }
  return 'local'
}

/** The open folder may be outside every library. Only the drawer needs this fallback. */
export function drawerProject(project: Project): ProjectCatalogEntry {
  const modified = getLatestModifiedTime(project)

  return {
    id: project.path,
    source: 'local',
    status: drawerProjectStatus(project),
    name: project.name,
    title: getProjectDisplayName(project),
    localProjectPath: project.path,
    localProjectName: project.name,
    remoteProjectId: project.cloudProjectId,
    deleteRemoteOnDelete: Boolean(
      project.cloudProjectId &&
        project.libraryType === CLOUD_PROJECT_LIBRARY_TYPE
    ),
    modified,
    defaultFile: project.default_file,
    kclFileCount: project.kcl_file_count,
    directoryCount: project.directory_count,
    readWriteAccess: project.readWriteAccess,
    thumbnail: {
      type: 'local',
      path: fsZds.join(
        project.path,
        PROJECT_ARTIFACTS_DIRECTORY,
        PROJECT_IMAGE_NAME
      ),
    },
    conflict: project.cloudConflict,
  }
}
