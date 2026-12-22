import { projectLibrariesFromSettings } from '@src/lib/projectLibraries'
import {
  getProjectLibraryCreateProjectOperation,
  type ProjectLibraryTypeContribution,
} from '@src/registry/contracts/projectLibraries'

export function creationTargets(
  settings: Parameters<typeof projectLibrariesFromSettings>[0],
  types: ReadonlyMap<string, ProjectLibraryTypeContribution>
) {
  return projectLibrariesFromSettings(settings, types).flatMap((library) => {
    const createProject = getProjectLibraryCreateProjectOperation(
      types.get(library.type),
      library
    )
    return createProject ? [{ library, createProject }] : []
  })
}
