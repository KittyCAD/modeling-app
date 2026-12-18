import { computed, signal } from '@preact/signals-core'
import * as Schema from 'effect/Schema'

const entry = Schema.Struct({
  id: Schema.String,
  time: Schema.Number.pipe(Schema.between(0, 8640000000000000)),
  message: Schema.String,
  kind: Schema.Literal('success', 'error', 'blank'),
  read: Schema.Boolean,
})
export type ActivityEntry = typeof entry.Type
const decode = Schema.decodeUnknownSync(Schema.Array(entry))
const limit = 100

/** Each account owns its local history independently of any open presentations. */
export function createHistory(
  account?: string,
  storage?: Pick<Storage, 'getItem' | 'setItem'>
) {
  const key = 'zds.activity.v1.' + account
  const entries = signal<readonly ActivityEntry[]>([])
  const temporary = signal(false)
  if (account)
    try {
      storage ??= window.localStorage
      const raw = storage.getItem(key)
      if (raw) entries.value = decode(JSON.parse(raw)).slice(0, limit)
    } catch {
      temporary.value = true
    }
  function set(next: readonly ActivityEntry[]) {
    entries.value = next
    if (!account || temporary.peek()) return
    try {
      storage?.setItem(key, JSON.stringify(next))
    } catch {
      temporary.value = true
    }
  }
  return {
    entries,
    temporary,
    unread: computed(() => entries.value.filter((e) => !e.read).length),
    add(event: Omit<ActivityEntry, 'read'>) {
      if (entries.peek().some((e) => e.id === event.id)) return
      set(
        [
          { ...event, message: event.message.slice(0, 2000), read: false },
          ...entries.peek(),
        ].slice(0, limit)
      )
    },
    markRead(id?: string) {
      set(
        entries
          .peek()
          .map((e) => (!id || e.id === id ? { ...e, read: true } : e))
      )
    },
    clear() {
      set([])
    },
  }
}
export type ActivityHistory = ReturnType<typeof createHistory>
