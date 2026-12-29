import {
  PROJECT_ARTIFACTS_DIRECTORY,
  PROJECT_IMAGE_NAME,
} from '@src/lib/constants'
import fsZds from '@src/lib/fs-zds'
import type { DirectoryProjectSummary } from '@src/lib/projectLibraries/directoryScanner'
import { getProjectDisplayName } from '@src/lib/projectDisplayName'
import type { ProjectLibrary } from '@src/lib/projectLibraries'
import type { ProjectLibraryRealizationContribution } from '@src/lib/projectLibraries/registry/contract'

/**
 * Converts one concrete project folder into a local realization. Local project
 * IDs are copied for collision detection, while cloud project IDs remain
 * observations whose identity resolution and duplicate policy are owned by
 * cloudSync.
 */
export function projectLibraryRealizationFromProject(
  project: DirectoryProjectSummary,
  library?: ProjectLibrary
): ProjectLibraryRealizationContribution {
  return {
    ...(library ? { library } : {}),
    name: project.name,
    modified: project.modified,
    title: getProjectDisplayName(project),
    projectId: project.projectId,
    localProjectPath: project.path,
    localProjectName: project.name,
    cloudProjectId: project.cloudProjectId,
    defaultFile: project.defaultFile,
    readWriteAccess: project.readWriteAccess,
    thumbnail: {
      type: 'local',
      path: fsZds.join(
        project.path,
        PROJECT_ARTIFACTS_DIRECTORY,
        PROJECT_IMAGE_NAME
      ),
    },
  }
}
