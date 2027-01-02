import fc from 'fast-check'
import { expect, it } from 'vitest'
import { recentChats } from '@src/lib/zookeeper/chats'

it('restores the last successful choice per project after overlapping saves and outages', async () => {
  const projects = [
    { kind: 'local', path: '/shared' },
    { kind: 'cloud', id: '/shared' },
    { kind: 'local', path: '/other' },
  ] as const
  const selection = fc.record({
    project: fc.constantFrom(...projects),
    choice: fc.constantFrom(null, 'first', 'second'),
  })
  const batch = fc.record({
    offline: fc.boolean(),
    saves: fc.array(selection, { minLength: 1, maxLength: 5 }),
  })
  await fc.assert(
    fc.asyncProperty(
      fc.array(batch, { minLength: 1, maxLength: 20 }),
      async (batches) => {
        const saved = new Map<string, string>()
        let offline = false
        const storage = {
          read: async (name: string) => saved.get(name),
          write: async (name: string, text: string) => {
            if (offline) throw new Error('Offline')
            saved.set(name, text)
          },
        }
        const store = recentChats(storage)
        const expected = new Map<(typeof projects)[number], string | null>()
        for (const batch of batches) {
          offline = batch.offline
          const results = await Promise.allSettled(
            batch.saves.map(({ project, choice }) =>
              store.select(project, choice)
            )
          )
          if (!offline) {
            for (const result of results)
              if (result.status === 'rejected') throw result.reason
            for (const { project, choice } of batch.saves)
              expected.set(project, choice)
          }
          const reopened = recentChats(storage)
          for (const project of projects) {
            expect(await store.selected(project)).toBe(expected.get(project))
            expect(await reopened.selected(project)).toBe(expected.get(project))
          }
        }
      }
    ),
    { numRuns: 200 }
  )
})
