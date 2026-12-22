import { contract, Facet } from 'plankton'
import type { Entry } from '@src/lib/navigation/entry'

/** Only the feature can convert a shareable value to or from its domain state.
 * Reading a signal in publish subscribes the current visit to further changes. */
export type UrlField = {
  kind: 'field'
  key: string
  publish: () => string | undefined
  restore: (value: string | undefined) => void
}

/** An opted-in dialog shares a section over a resource. Only history can tell
 * whether Close should return to a previous visit. */
export type UrlDialog = {
  kind: 'dialog'
  path: string
  publish: (entry: Entry) => { tab?: string; target?: string; fromApp: boolean }
  restore: (section: {
    tab?: string
    target?: string
    fromApp: boolean
  }) => Entry['state']
}

export type UrlPersistence = UrlField | UrlDialog
export type Persistence = readonly UrlPersistence[]

export const { urlPersistenceFacet } = contract({
  urlPersistenceFacet: new Facet<UrlPersistence, Persistence>(
    'navigation.urlPersistence',
    (items) => {
      // No registration order can give one feature another feature's data.
      const owners = new Set<string>()
      for (const item of items) {
        const key = item.kind === 'field' ? 'ui.' + item.key : item.path
        if (owners.has(key)) {
          // eslint-disable-next-line suggest-no-throw/suggest-no-throw -- Reject ambiguous Plankton configurations when reading the facet.
          throw new Error('Duplicate URL persistence owner for ' + key)
        }
        owners.add(key)
      }
      return items
    }
  ),
})
