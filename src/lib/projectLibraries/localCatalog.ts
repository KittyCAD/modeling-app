import { NIL } from 'uuid'
import {
  PROJECT_ARTIFACTS_DIRECTORY,
  PROJECT_IMAGE_NAME,
} from '@src/lib/constants'
import fsZds from '@src/lib/fs-zds'
import { getProjectDisplayName } from '@src/lib/projectDisplayName'
import { normalizeLibraryPath } from '@src/lib/projectLibraries'
import type { DirectoryProjectSummary } from '@src/lib/projectLibraries/directoryScanner'
import type { ProjectCatalogEntryContribution } from '@src/lib/projectLibraries/registry/catalog'

/**
 * A folder has one catalog entry even if several libraries include it.
 * A shared project.toml ID indicates separate copies. Historical cloud IDs
 * confer no ownership of a remote project or permission to delete one.
 */
export function localCatalogEntries(
  libraries: readonly {
    libraryId: string
    projects: readonly DirectoryProjectSummary[]
  }[],
  active?: DirectoryProjectSummary
): ProjectCatalogEntryContribution[] {
  const folders = new Map<
    string,
    { project: DirectoryProjectSummary; libraryIds: Set<string> }
  >()
  for (const { libraryId, projects } of libraries) {
    for (const project of projects) {
      const path = normalizeLibraryPath(project.path)
      const libraryIds = folders.get(path)?.libraryIds ?? new Set<string>()
      libraryIds.add(libraryId)
      folders.set(path, { project, libraryIds })
    }
  }

  // An unlisted open folder can receive files without joining a library.
  if (active) {
    const path = normalizeLibraryPath(active.path)
    const listed = folders.get(path)
    if (!listed) folders.set(path, { project: active, libraryIds: new Set() })
    else if (!active.readWriteAccess)
      listed.project = { ...listed.project, readWriteAccess: false }
  }
  const copies = new Map<string, string[]>()
  for (const [path, { project }] of folders) {
    const id = project.projectId
    if (!id || id === NIL) continue
    const paths = copies.get(id) ?? []
    paths.push(path)
    copies.set(id, paths)
  }

  return Array.from(folders, ([path, { project, libraryIds }]) => {
    const paths = project.projectId && copies.get(project.projectId)
    return {
      source: 'local',
      status: 'local',
      libraryIds: [...libraryIds],
      name: project.name,
      modified: project.modified,
      title: getProjectDisplayName(project),
      localProjectPath: path,
      localProjectName: project.name,
      defaultFile: project.defaultFile,
      readWriteAccess: project.readWriteAccess,
      thumbnail: {
        type: 'local',
        path: fsZds.join(path, PROJECT_ARTIFACTS_DIRECTORY, PROJECT_IMAGE_NAME),
      },
      deleteRemoteOnDelete: false,
      duplicateProjectIdPaths:
        paths && paths.length > 1
          ? paths.filter((other) => other !== path)
          : undefined,
    }
  })
}
