import type { Registry } from 'plankton'
import {
  DIRECTORY_PROJECT_LIBRARY_TYPE,
  type ProjectLibrary,
} from '@src/lib/projectLibraries'
import { trap } from '@src/lib/trap'
import {
  getProjectLibraryOperation,
  projectLibraryRealizationsService,
  projectLibraryTypesFacet,
  type ProjectLibraryTypeContribution,
} from '@src/registry/contracts/projectLibraries'

export function visibleLibraries<T extends ProjectLibrary>(
  libraries: readonly T[],
  types: ReadonlyMap<string, ProjectLibraryTypeContribution>
) {
  return libraries.filter(
    ({ type, hiddenByDefault }) =>
      !hiddenByDefault &&
      (type === DIRECTORY_PROJECT_LIBRARY_TYPE || types.get(type)?.homeSection)
  )
}

export async function refreshProjectLibraries(
  registry: Registry,
  libraries: readonly ProjectLibrary[]
) {
  const types = registry.observe(projectLibraryTypesFacet).value
  const realizations = registry.optional(projectLibraryRealizationsService)
  await Promise.all(
    libraries.map(async (library) => {
      const operation = getProjectLibraryOperation(
        types.get(library.type),
        library,
        'refresh'
      )
      if (operation) trap(await operation.run({ library }))
      else realizations?.invalidate({ libraryId: library.id })
    })
  )
}
