import { Facet, contract } from 'plankton'
import type { ResourceDirectory } from '@src/lib/resources/directory'

/** Extensions own document formats. The application owns the storage root. */
export interface PersonalCollection {
  id: string
  label: string
  directory: () => ResourceDirectory | undefined
}

export const { personalCollectionsFacet } = contract({
  personalCollectionsFacet: new Facet<
    PersonalCollection,
    readonly PersonalCollection[]
  >('resources.collections', (items) => items),
})
