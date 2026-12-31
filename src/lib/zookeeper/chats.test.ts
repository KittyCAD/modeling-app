import { expect, it } from 'vitest'
import { recentChats } from '@src/lib/zookeeper/chats'

const project = { kind: 'local', path: '/a' } as const

it('retries the same selection after a failed save, including New chat', async () => {
  const saved = new Map<string, string>()
  let offline = false
  const storage = {
    read: async (name: string) => saved.get(name),
    write: async (name: string, text: string) => {
      if (offline) throw new Error('Offline')
      saved.set(name, text)
    },
  }
  const recent = recentChats(storage)
  await recent.select(project, 'old')
  for (const choice of [null, 'new']) {
    offline = true
    await expect(recent.select(project, choice)).rejects.toThrow('Offline')
    offline = false
    await recent.select(project, choice)
    expect(await recentChats(storage).selected(project)).toBe(choice)
  }
})

it('can read the previous selection after a temporary storage outage', async () => {
  let offline = true
  const recent = recentChats({
    async read(name) {
      if (name !== 'active.json') return
      if (offline) throw new Error('Offline')
      return JSON.stringify({ 'local:/a': 'old' })
    },
    async write() {},
  })
  await expect(recent.selected(project)).rejects.toThrow('Offline')
  offline = false
  expect(await recent.selected(project)).toBe('old')
})
