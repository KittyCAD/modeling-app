import { createKnownProjects } from '@src/lib/knownProjects/knownProjects'
import { expect, it } from 'vitest'

it('keeps visits across rediscovery, overlapping locations and concurrent windows', async () => {
  let saved: string | undefined
  const storage = {
    accountId: 'alex',
    environment: 'zoo.dev',
    directory: {
      read: async () => saved,
      write: async (_name: string, text: string) => {
        saved = text
      },
    },
  }
  const first = createKnownProjects(storage)
  const second = createKnownProjects(storage)
  const path = '/Parts/Shop/Plate'
  await Promise.all([
    first.remember([path], 20),
    second.remember(['/Parts/Frame', path, '/Parts-old/Shop', '/Parts']),
  ])
  await second.remember([path], 10)
  await second.remember([path])
  const expected = { address: { type: 'local', path }, lastOpenedAt: 20 }
  expect(new Set(await second.inDirectory('/Parts/'))).toEqual(
    new Set([{ address: { type: 'local', path: '/Parts/Frame' } }, expected])
  )
  expect(await second.inDirectory('/Parts/Shop')).toEqual([expected])
  await second.forget(path)
  expect(await second.inDirectory('/Parts/Shop')).toEqual([])
})
