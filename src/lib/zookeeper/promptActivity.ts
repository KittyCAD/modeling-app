import { signal } from '@preact/signals-core'
import { isArray, isRecord } from '@src/lib/utils'
import {
  parseResourceName,
  type ResourceDirectory,
} from '@src/lib/resources/directory'

/** Only labels survive a project opening. An undo function belongs to the
 * live Workspace that performed the operation. */
export function promptActivity(
  directory: Pick<ResourceDirectory, 'read' | 'write'>
) {
  const name = parseResourceName('activity.json')
  const labels = signal(new Map<string, readonly string[]>())
  let pending = Promise.resolve()
  let loaded: Promise<void> | undefined
  function load() {
    return (loaded ??= (async () => {
      if (name instanceof Error) return
      const raw = await directory.read(name)
      if (!raw) return
      const entries: unknown = JSON.parse(raw)
      if (!isArray(entries)) return
      const next = new Map<string, readonly string[]>()
      for (const entry of entries.slice(-200)) {
        if (
          isRecord(entry) &&
          typeof entry.key === 'string' &&
          isArray(entry.labels) &&
          entry.labels.every((v): v is string => typeof v === 'string')
        )
          next.set(entry.key, entry.labels)
      }
      // Activity recorded while storage was unavailable is newer than the saved labels.
      for (const [key, local] of labels.peek()) {
        const previous = next.get(key) ?? []
        next.delete(key)
        next.set(key, [...previous, ...local])
        if (next.size > 200) next.delete(next.keys().next().value!)
      }
      labels.value = next
    })().catch(() => {
      loaded = undefined
    }))
  }
  return {
    load,
    lookup(conversation: string, request: string) {
      return labels.value.get(JSON.stringify([conversation, request]))
    },
    record(conversation: string, request: string, label: string) {
      pending = pending
        .then(async () => {
          await load()
          const key = JSON.stringify([conversation, request])
          const next = new Map(labels.peek())
          const list = next.get(key) ?? []
          next.delete(key)
          next.set(key, [...list, label])
          if (next.size > 200) next.delete(next.keys().next().value!)
          labels.value = next
          if (loaded && !(name instanceof Error))
            await directory.write(
              name,
              JSON.stringify(
                Array.from(next, ([key, labels]) => ({ key, labels }))
              )
            )
        })
        .catch(() => {
          /* Keep the in-memory label available even if the write fails. */
        })
      return pending
    },
  }
}
