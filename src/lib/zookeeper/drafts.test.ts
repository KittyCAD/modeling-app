import { expect, it, vi } from 'vitest'
import { drafts } from '@src/lib/zookeeper/drafts'

it('restores Home and project drafts separately and drops sent text across reloads', async () => {
  let data = ''
  const storage = {
    read: async () => data,
    write: async (_: string, text: string) => {
      data = text
    },
  }
  const first = drafts(storage)
  await first.loaded
  first.get('home').value = 'unsubmitted'
  const old = first.get('project')
  old.value = 'to send'
  await first.dispose()
  const next = drafts(storage)
  await next.loaded
  expect(next.get('home').value).toBe('unsubmitted')
  expect(next.get('project').value).toBe('to send')
  next.get('project').value = ''
  await next.dispose()
  old.value = 'another account'
  expect(JSON.parse(data)).toEqual([{ key: 'home', text: 'unsubmitted' }])
})
it('does not write during hydration or leak data after disposal', async () => {
  const read = Promise.withResolvers<string>()
  const write = vi.fn()
  const store = drafts({ read: () => read.promise, write })
  await store.dispose()
  read.resolve('[{"key":"home","text":"private"}]')
  await store.loaded
  expect(store.get('home').value).toBe('')
  expect(write).not.toHaveBeenCalled()
})

it('keeps projects with identical names separate when searching recent chats', async () => {
  const { groupChats } = await import('@src/lib/zookeeper/chats')
  const row = {
    projectName: 'Bracket',
    title: 'Hole pattern',
    updated: 1,
    id: 'first',
    project: { kind: 'local' as const, path: '/a' },
  }
  const rows = [
    row,
    {
      ...row,
      id: 'second',
      title: 'Fillet',
      project: { kind: 'cloud' as const, id: 'b' },
    },
  ]
  expect(groupChats(rows, 'BRACKET').size).toBe(2)
  expect([...groupChats(rows, 'hole').values()][0].items).toEqual([row])
})

it('keeps untouched drafts when the initial read fails and a new draft is saved after recovery', async () => {
  let data = JSON.stringify([{ key: 'a', text: 'previous' }])
  let offline = true
  const storage = {
    async read() {
      if (offline) throw new Error('Offline')
      return data
    },
    async write(_: string, text: string) {
      data = text
    },
  }
  const store = drafts(storage)
  await store.loaded
  offline = false
  store.get('b').value = 'new'
  await store.dispose()
  const next = drafts(storage)
  await next.loaded
  expect(next.get('a').peek()).toBe('previous')
  expect(next.get('b').peek()).toBe('new')
  await next.dispose()
})
