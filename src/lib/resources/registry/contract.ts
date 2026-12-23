import { Facet, contract } from 'plankton'
import type { ResourceDirectory } from '@src/lib/resources/directory'

/** Extensions own document formats. The application owns the storage root. */
export interface PersonalCollection {
  id: string
  label: string
  directory: () => ResourceDirectory | undefined
}

export function personalCollection(
  storage: (id: string) => {
    readonly value: { directory: ResourceDirectory } | undefined
  },
  id: string,
  label: string
): PersonalCollection {
  const scope = storage(id)
  return { id, label, directory: () => scope.value?.directory }
}

export const { personalCollectionsFacet } = contract({
  personalCollectionsFacet: new Facet<
    PersonalCollection,
    readonly PersonalCollection[]
  >('resources.collections', (items) => items),
})
