import { deepEqual, equal } from 'node:assert/strict'
import { test } from 'node:test'
import type { CursorPage } from './api.ts'
import { createPager } from './pager.ts'

const item = (name: string) => ({ name, description: '' })
type Row = ReturnType<typeof item>

test('browsing fetches one page and a search can continue after a bounded batch', async () => {
  const pages = new Map<string | undefined, CursorPage<Row>>([
    [undefined, { items: [item('General')], next: 'b' }],
    ['b', { items: [item('Hardware')], next: 'c' }],
    ['c', { items: [item('Fixtures')], next: 'd' }],
    ['d', { items: [item('Design studies')] }],
  ])
  const calls: (string | undefined)[] = []
  const pager = createPager(async (cursor) => {
    calls.push(cursor)
    return pages.get(cursor)!
  })
  await pager.search('')
  deepEqual(calls, [undefined])
  deepEqual(pager.state.value.items, [item('General')])

  await pager.search(' DESIGN ')
  deepEqual(calls.slice(1), [undefined, 'b', 'c'])
  deepEqual(pager.state.value.items, [])
  equal(pager.state.value.hasNext, true)
  await pager.next()
  deepEqual(pager.state.value.items, [item('Design studies')])
  equal(pager.state.value.hasNext, false)
  await pager.previous()
  equal(pager.state.value.number, 1)
  equal(pager.state.value.hasNext, true)
})

test('a new search aborts the old request and ignores a stale result', async () => {
  let finish!: (page: CursorPage<Row>) => void
  const first = new Promise<CursorPage<Row>>((resolve) => { finish = resolve })
  const signals: AbortSignal[] = []
  const pager = createPager((_cursor, signal) => {
    signals.push(signal)
    return signals.length === 1 ? first : Promise.resolve({ items: [item('Newest')] })
  })
  const pending = pager.search('')
  await pager.search('newest')
  equal(signals[0].aborted, true)
  finish({ items: [item('Stale')] })
  await pending
  deepEqual(pager.state.value.items, [item('Newest')])
})
