import { computed, signal } from '@preact/signals-core'
import type { SnapshotStorage } from '../core/state-slice.ts'
import type { Setting } from './contract.ts'

const storageKey = 'plankton.settings'

function restore(snapshot: string | null): ReadonlyMap<string, string | boolean> {
  try {
    const saved = snapshot === null ? null : JSON.parse(snapshot)
    if (saved?.version !== 1 || !saved.values || typeof saved.values !== 'object') return new Map()
    return new Map(Object.entries(saved.values).filter(
      (entry): entry is [string, string | boolean] => typeof entry[1] === 'boolean' || typeof entry[1] === 'string',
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

  function accepts<T extends Setting>(definition: T, value: unknown): value is T['defaultValue'] {
    return definition.options
      ? definition.options.some((option) => option.value === value)
      : typeof value === 'boolean'
  }

  function read<T extends Setting>(definition: T): T['defaultValue'] {
    const saved = values.value.get(definition.id)
    return accepts(definition, saved) ? saved : definition.defaultValue
  }

  return {
    read,
    observe: <T extends Setting>(definition: T) => computed(() => read(definition)),
    set<T extends Setting>(definition: T, value: NoInfer<T['defaultValue']>) {
      if (!accepts(definition, value)) throw new Error(`Invalid value for ${definition.label}.`)
      const next = new Map(values.peek())
      next.set(definition.id, value)
      storage.write(JSON.stringify({ version: 1, values: Object.fromEntries(next) }))
      values.value = next
    },
  }
}
