import { createKnownProjects } from '@src/lib/knownProjects/knownProjects'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => vi.unstubAllGlobals())

it('keeps visits across rediscovery, overlapping locations and concurrent windows', async () => {
  vi.stubGlobal('IDBKeyRange', IDBKeyRange)
  const storage = new IDBFactory()
  const first = createKnownProjects(storage)
  const second = createKnownProjects(storage)
  const path = '/Parts/Shop/Plate'
  await Promise.all([
    first.remember([path], 20),
    second.remember(['/Parts/Frame', path, '/Parts-old/Shop', '/Parts']),
  ])
  await second.remember([path], 10)
  await second.remember([path])
  await first.dispose()
  const expected = { address: { type: 'local', path }, lastOpenedAt: 20 }
  expect(await second.inDirectory('/Parts/')).toEqual([
    { address: { type: 'local', path: '/Parts/Frame' } },
    expected,
  ])
  expect(await second.inDirectory('/Parts/Shop')).toEqual([expected])
  await second.forget(path)
  expect(await second.inDirectory('/Parts/Shop')).toEqual([])
  await second.dispose()
})
