import { isPathNotFoundError } from '@src/lib/desktop'
import fsZds from '@src/lib/fs-zds'
import {
  getDefaultDirectoryProjectLibraryPath,
  type ProjectLibrarySetting,
} from '@src/lib/projectLibraries'
import type { Project } from '@src/lib/project'
import { getRelativePathIfContained } from '@src/lib/paths'
import type {
  ProjectLibraryRealization,
  ProjectLibrariesService,
} from '@src/lib/projectLibraries/registry/contract'
import type { ReadonlySignal } from '@preact/signals-core'

/** The session identity guards missing-path navigation after asynchronous refreshes. */
interface LibraryProject {
  readonly projectIORefSignal: ReadonlySignal<
    Pick<Project, 'path' | 'libraryPath'>
  >
}

export function createProjectLibraries({
  getProject,
  getLibraries,
  getDefaultProjectName,
  getRealizations,
  waitForDirectoryProjects,
  refreshProject,
  navigateHome,
}: {
  getProject: () => LibraryProject | undefined
  getLibraries: () => readonly ProjectLibrarySetting[]
  getDefaultProjectName: () => string
  getRealizations: () => readonly Pick<
    ProjectLibraryRealization,
    'localProjectPath' | 'title' | 'readWriteAccess'
  >[]
  waitForDirectoryProjects: (
    directory: string,
    mode: 'current' | 'refresh'
  ) => Promise<void>
  refreshProject: () => Promise<unknown>
  navigateHome: () => void | Promise<void>
}): ProjectLibrariesService {
  const service: ProjectLibrariesService = {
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
      return getRealizations().flatMap(
        ({ localProjectPath: path, title, readWriteAccess }) => {
          const name = getRelativePathIfContained(directory, path)
          return name && readWriteAccess ? [{ name, title, path }] : []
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
