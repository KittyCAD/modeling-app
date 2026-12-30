import type { Registry } from 'plankton'
import {
  DIRECTORY_PROJECT_LIBRARY_TYPE,
  type ProjectLibrary,
  projectLibrariesFromSettings,
} from '@src/lib/projectLibraries'
import {
  type HomeProjectEntry,
  homeProjectEntriesFacet,
} from '@src/registry/contracts/homeProjects'
import {
  type ProjectLibraryTypeContribution,
  projectLibraryTypesFacet,
} from '@src/lib/projectLibraries/registry/contract'
import { settingsService } from '@src/registry/contracts/settings'

export function homeLibraries(
  libraries: ProjectLibrary[],
  types: ReadonlyMap<string, ProjectLibraryTypeContribution>
) {
  return libraries.filter(
    ({ type, hiddenByDefault }) =>
      !hiddenByDefault &&
      (type === DIRECTORY_PROJECT_LIBRARY_TYPE || types.get(type)?.homeSection)
  )
}

export function projectsInLibraries(
  projects: readonly HomeProjectEntry[],
  ids: ReadonlySet<string>
) {
  return projects.filter((project) =>
    project.libraryIds?.some((id) => ids.has(id))
  )
}

export function visibleHomeLibraries(registry: Registry) {
  const types = registry.observe(projectLibraryTypesFacet).value
  const settings = registry.required(settingsService).current.value
  const libraries = projectLibrariesFromSettings(
    settings.app.libraries.currentSignal.value,
    types
  )
  const visible = homeLibraries(libraries, types)
  const ids = new Set(visible.map(({ id }) => id))
  return { libraries: visible, ids }
}

export function visibleHomeProjects(registry: Registry) {
  const { libraries, ids } = visibleHomeLibraries(registry)
  return {
    libraries,
    ids,
    projects: projectsInLibraries(
      registry.observe(homeProjectEntriesFacet).value,
      ids
    ),
  }
}
