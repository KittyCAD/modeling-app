import { it, expect } from 'vitest'
import { createHistory } from '@src/lib/notifications/history'

function memory() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
  }
}

const scope = { userId: 'one', environment: 'zoo.dev' }
const event = {
  kind: 'success' as const,
  id: 'export',
  message: 'Export complete',
  time: 42,
}

it('keeps read state per account and deduplicates a replayed notification', () => {
  const storage = memory()
  const history = createHistory(scope, storage)
  history.add(event)
  history.add(event)
  expect(history.unread.value).toBe(1)
  history.markRead('export')
  const reopened = createHistory(scope, storage)
  expect(reopened.entries.value).toEqual([{ ...event, read: true }])
  expect(
    createHistory({ ...scope, userId: 'two' }, storage).entries.value
  ).toEqual([])
  reopened.clear()
  expect(createHistory(scope, storage).entries.value).toEqual([])
})

it('isolates environments and API overrides, leaving unscoped sessions in memory', () => {
  const storage = memory()
  createHistory(scope, storage).add(event)
  for (const other of [
    { ...scope, environment: 'dev.zoo.dev' },
    { ...scope, apiOrigin: 'https://preview.zoo.dev' },
    undefined,
  ]) {
    expect(createHistory(other, storage).entries.value).toEqual([])
  }
  const session = createHistory(undefined, storage)
  session.add(event)
  expect(session.unread.value).toBe(1)
  expect(createHistory(undefined, storage).unread.value).toBe(0)
})

it('refreshes before writing so a second window cannot restore cleared entries or drop new ones', () => {
  const storage = memory()
  const first = createHistory(scope, storage)
  const second = createHistory(scope, storage)
  first.add(event)
  second.add({ ...event, id: 'second' })
  first.markRead('export')
  expect(first.entries.value.map((e) => e.id)).toEqual(['second', 'export'])
  first.clear()
  second.markRead('second')
  expect(createHistory(scope, storage).entries.value).toEqual([])
})

it('stops listening for changes in other windows after the account is released', () => {
  const storage = memory()
  const first = createHistory(scope, storage)
  const second = createHistory(scope, storage)
  const stop = first.listen()
  try {
    second.add(event)
    window.dispatchEvent(new StorageEvent('storage'))
    expect(first.unread.value).toBe(1)
  } finally {
    stop?.()
  }
  second.clear()
  window.dispatchEvent(new StorageEvent('storage'))
  expect(first.unread.value).toBe(1)
})

it('allows an explicit clear to repair unreadable local history', () => {
  let raw = 'invalid'
  const storage = {
    getItem: () => raw,
    setItem: (_key: string, value: string) => {
      raw = value
    },
  }
  const history = createHistory(scope, storage)
  expect(history.temporary.value).toBe(true)
  history.clear()
  history.add(event)
  expect(createHistory(scope, storage).unread.value).toBe(1)
})

it.each([
  [1998, '📁'],
  [1999, ''],
])('saves only a complete emoji after %i characters', (length, suffix) => {
  const storage = memory()
  const prefix = 'x'.repeat(length)
  createHistory(scope, storage).add({ ...event, message: prefix + '📁' })
  const [saved] = createHistory(scope, storage).entries.value
  expect(saved.message).toBe(prefix + suffix)
})

it('keeps the latest 100 entries and counts only their unread messages', () => {
  const history = createHistory()
  for (let i = 0; i < 105; i++) history.add({ ...event, id: String(i) })
  expect(history.entries.value.at(-1)?.id).toBe('5')
  expect(history.unread.value).toBe(100)
})
