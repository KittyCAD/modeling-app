import { computed, signal } from '@preact/signals-core'
import type { SnapshotStorage } from '../core/state-slice.ts'
import type { ToggleSetting } from './contract.ts'

const storageKey = 'plankton.settings'

function restore(snapshot: string | null): ReadonlyMap<string, boolean> {
  try {
    const saved = snapshot === null ? null : JSON.parse(snapshot)
    if (saved?.version !== 1 || !saved.values || typeof saved.values !== 'object') return new Map()
    return new Map(Object.entries(saved.values).filter(
      (entry): entry is [string, boolean] => typeof entry[1] === 'boolean',
    ))
  } catch {
    return new Map()
  }
}

export function createSettings(storage: SnapshotStorage = {
  read: () => {
    try {
      return localStorage.getItem(storageKey)
    } catch {
      return null
    }
  },
  write: (snapshot) => localStorage.setItem(storageKey, snapshot),
}) {
  const values = signal(restore(storage.read()))

  function read(definition: ToggleSetting) {
    return values.value.get(definition.id) ?? definition.defaultValue
  }

  return {
    read,
    observe: (definition: ToggleSetting) => computed(() => read(definition)),
    set(definition: ToggleSetting, value: boolean) {
      const next = new Map(values.peek())
      next.set(definition.id, value)
      storage.write(JSON.stringify({ version: 1, values: Object.fromEntries(next) }))
      values.value = next
    },
  }
}
