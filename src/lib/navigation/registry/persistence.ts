import { contract, Facet } from 'plankton'
import type { Entry } from '@src/lib/navigation/entry'

type UrlParameter = {
  /** Searchable feature name for diagnostics, independent of the public key. */
  owner: string
  key: string
}

/** Only the feature can convert a shareable value to or from its domain state.
 * Reading a signal in publish subscribes the current visit to further changes. */
export type UrlField = UrlParameter & {
  kind: 'field'
  publish: () => string | undefined
  restore: (value: string | undefined) => void
}

// Entry fields are reconstructed before selection. Their decoders must be pure.
// Only the value is shareable. Private history metadata stays with the visit.
export type EntryField = UrlParameter & {
  kind: 'entry'
  publish: (entry: Entry) => { value: string; history?: string } | undefined
  restore: (entry: Entry, history?: string) => Entry['state']
}
export type UrlPersistence = UrlField | EntryField
export type Persistence = readonly UrlPersistence[]

export const { urlPersistenceFacet } = contract({
  urlPersistenceFacet: new Facet<UrlPersistence, Persistence>(
    'navigation.urlPersistence',
    (items) => {
      // No registration order can give one feature another feature's data.
      const owners = new Map<string, string>()
      for (const item of items) {
        const key = item.kind === 'field' ? 'ui.' + item.key : item.key
        const previous = owners.get(key)
        if (previous !== undefined) {
          // eslint-disable-next-line suggest-no-throw/suggest-no-throw -- Reject ambiguous Plankton configurations when reading the facet.
          throw new Error(
            `Duplicate URL persistence owner for "${key}". Both "${previous}" and "${item.owner}" claim this parameter. Choose a unique key.`
          )
        }
        owners.set(key, item.owner)
      }
      return items
    }
  ),
})
