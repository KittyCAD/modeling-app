import { computed, signal } from '@preact/signals-core'
import * as Schema from 'effect/Schema'

const entry = Schema.Struct({
  id: Schema.String,
  time: Schema.Number.pipe(Schema.between(0, 8640000000000000)),
  message: Schema.String,
  kind: Schema.Literal('success', 'error', 'info'),
  read: Schema.Boolean,
})
export type NotificationEntry = typeof entry.Type
const decode = Schema.decodeUnknownSync(Schema.Array(entry))
const limit = 100

/** User IDs are local to a Zoo environment. API overrides can share the same app origin. */
type NotificationScope = {
  userId: string
  environment: string
  apiOrigin?: string
}

export function createHistory(
  scope?: NotificationScope,
  storage?: Pick<Storage, 'getItem' | 'setItem'>
) {
  const key =
    scope &&
    'zds.notifications.' +
      JSON.stringify([scope.environment, scope.apiOrigin, scope.userId])
  const entries = signal<readonly NotificationEntry[]>([])
  const temporary = signal(!key)
  function refresh() {
    if (!key || temporary.peek()) return
    try {
      storage ??= window.localStorage
      const raw = storage.getItem(key)
      entries.value = raw ? decode(JSON.parse(raw)).slice(0, limit) : []
    } catch {
      temporary.value = true
    }
  }
  refresh()
  function set(next: readonly NotificationEntry[]) {
    entries.value = next
    if (!key || temporary.peek()) return
    try {
      storage ??= window.localStorage
      storage.setItem(key, JSON.stringify(next))
    } catch {
      temporary.value = true
    }
  }
  function listen() {
    if (!key) return
    const changed = (event: StorageEvent) => {
      if (event.key === key || event.key === null) refresh()
    }
    window.addEventListener('storage', changed)
    return () => window.removeEventListener('storage', changed)
  }
  return {
    entries,
    listen,
    temporary,
    unread: computed(() => entries.value.filter((e) => !e.read).length),
    add(event: Omit<NotificationEntry, 'read'>) {
      // Another window may have written before its storage event arrived.
      refresh()
      if (entries.peek().some((e) => e.id === event.id)) return
      // The cutoff can leave a high surrogate without its matching low surrogate.
      const message = event.message
        .slice(0, 2000)
        .replace(/[\uD800-\uDBFF]$/u, '')
      set(
        [{ ...event, message, read: false }, ...entries.peek()].slice(0, limit)
      )
    },
    markRead(id?: string) {
      refresh()
      set(
        entries
          .peek()
          .map((e) => (!id || e.id === id ? { ...e, read: true } : e))
      )
    },
    clear() {
      // Explicitly clearing a corrupt history allows persistence to resume.
      if (key) temporary.value = false
      set([])
    },
  }
}
export type NotificationHistory = ReturnType<typeof createHistory>
