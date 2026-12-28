import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'
import { isPathNotFoundError } from '@src/lib/desktop'
import fsZds from '@src/lib/fs-zds'
import {
  getDefaultDirectoryProjectLibraryPath,
  type ProjectLibrarySetting,
} from '@src/lib/projectLibraries'
import type { Project } from '@src/lib/project'
import { getRelativePathIfContained } from '@src/lib/paths'
import type { DirectoryProjectSelection } from '@src/lib/projectLibraries/registry/contract'
import type { ReadonlySignal } from '@preact/signals-core'

/** The session identity guards missing-path navigation after asynchronous refreshes. */
interface LibraryProject {
  readonly projectIORefSignal: ReadonlySignal<
    Pick<Project, 'path' | 'libraryPath'>
  >
}

export function createDirectoryProjectSelection({
  getProject,
  getLibraries,
  getDefaultProjectName,
  getEntries,
  waitForDirectoryProjects,
  refreshProject,
  navigateHome,
}: {
  getProject: () => LibraryProject | undefined
  getLibraries: () => readonly ProjectLibrarySetting[]
  getDefaultProjectName: () => string
  getEntries: () => readonly Pick<
    ProjectCatalogEntry,
    'source' | 'localProjectPath' | 'title' | 'readWriteAccess'
  >[]
  waitForDirectoryProjects: (
    directory: string,
    mode: 'current' | 'refresh'
  ) => Promise<void>
  refreshProject: () => Promise<unknown>
  navigateHome: () => void | Promise<void>
}): DirectoryProjectSelection {
  const service: DirectoryProjectSelection = {
    get projectDirectoryPath() {
      const project = getProject()?.projectIORefSignal.value
      return (
        project?.libraryPath ??
        (project
          ? fsZds.dirname(project.path)
          : (getDefaultDirectoryProjectLibraryPath(getLibraries()) ?? ''))
      )
    },
    get localProjects() {
      const directory = service.projectDirectoryPath
      if (!directory) return []
      // Commands join the selected value to the active directory. Preserve
      // nested paths even when two projects share a basename.
      return getEntries().flatMap(
        ({ source, localProjectPath: path, title, readWriteAccess }) => {
          if (source !== 'local' || !path || !readWriteAccess) return []
          const name = getRelativePathIfContained(directory, path)
          return name ? [{ name, title, path }] : []
        }
      )
    },
    get defaultProjectName() {
      return getDefaultProjectName()
    },
    async whenLocalProjectsReady() {
      const directory = service.projectDirectoryPath
      if (directory) await waitForDirectoryProjects(directory, 'current')
    },
    async refreshProjects() {
      const current = getProject()
      const directory = service.projectDirectoryPath
      try {
        await Promise.all([
          directory
            ? waitForDirectoryProjects(directory, 'refresh')
            : undefined,
          refreshProject(),
        ])
      } catch (error) {
        if (current && getProject() === current && isPathNotFoundError(error))
          await navigateHome()
        else return Promise.reject(error)
      }
    },
  }
  return service
}
