import { batch, computed, signal } from '@preact/signals-core'
import { contract, contribute, facet, factory } from './architecture.ts'

interface StateSlice {
  hydrate: (url: URL) => void
  publishShare: (draft: URL) => void
  clearShare: (draft: URL) => void
  endVisit: () => void
}

export const statePersistence = contract({
  slices: facet((slices: readonly StateSlice[]) => slices),
})

export interface SnapshotStorage {
  read: () => string | null
  write: (snapshot: string) => void
}

/** A typed state slice uses the same codec for durable and explicitly shared snapshots. */
export function createStateSlice<State>({
  initial,
  decode,
  encode,
  storage,
  shareKey,
}: {
  initial: State
  decode: (snapshot: string) => State | undefined
  encode: (state: State) => string
  storage: SnapshotStorage
  shareKey?: string
}) {
  const value = signal(initial)
  const shared = signal(false)

  function restoreDurable() {
    const snapshot = storage.read()
    const restored = snapshot === null ? initial : decode(snapshot) ?? initial
    batch(() => {
      value.value = restored
      shared.value = false
    })
  }

  const slice: StateSlice = {
    hydrate(url) {
      const snapshots = shareKey ? url.searchParams.getAll(shareKey) : []
      const snapshot = snapshots.length === 1 ? decode(snapshots[0]) : undefined
      if (snapshot === undefined) {
        restoreDurable()
        return
      }
      batch(() => {
        value.value = snapshot
        shared.value = true
      })
    },
    publishShare(draft) {
      if (shareKey) draft.searchParams.set(shareKey, encode(value.peek()))
    },
    clearShare(draft) {
      if (shareKey && draft.searchParams.has(shareKey)) draft.searchParams.delete(shareKey)
    },
    endVisit() {
      if (shared.peek()) restoreDurable()
    },
  }

  return {
    value: computed(() => value.value),
    shared: computed(() => shared.value),
    extension: factory({
      create: () => ({
        exports: undefined,
        items: [contribute(statePersistence.slices, slice)],
      }),
    }),
    set(next: State) {
      if (!shared.peek()) storage.write(encode(next))
      value.value = next
    },
    save() {
      storage.write(encode(value.peek()))
      shared.value = false
    },
  }
}
