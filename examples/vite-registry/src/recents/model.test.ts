import { deepEqual, equal } from 'node:assert/strict'
import { test } from 'node:test'
import { createRegistry } from '../core/registry.ts'
import { statePersistence } from '../core/state-slice.ts'
import { createRecents, visibleRecent } from './model.ts'

test('recents deduplicates and restores the last ten file, folder, and project opens locally', () => {
  let snapshot: string | null = null
  const storage = { read: () => snapshot, write: (next: string) => { snapshot = next } }
  const first = createRecents(storage)
  for (let index = 0; index < 12; index++) {
    first.recordOpen({ kind: 'file', id: String(index), name: `File ${index}` })
  }
  first.recordOpen({ kind: 'folder', id: '1', name: 'Folder' })
  first.recordOpen({ kind: 'cloud-project', id: '1', name: 'Project' })
  first.recordOpen({ kind: 'file', id: '11', name: 'File 11' })

  const resumed = createRecents(storage)
  const registry = createRegistry(statePersistence, [resumed.persistence])
  const slice = registry.read(statePersistence.slices)[0]
  const link = new URL('https://example.test/#workspace')
  slice.hydrate(link)
  slice.publishShare(link)

  equal(resumed.items.value.length, 10)
  deepEqual(resumed.items.value.slice(0, 3).map(({ kind, name }) => [kind, name]), [
    ['file', 'File 11'], ['cloud-project', 'Project'], ['folder', 'Folder'],
  ])
  equal(resumed.items.value.filter(({ id, kind }) => id === '11' && kind === 'file').length, 1)
  equal(link.search, '')
})


test('restored cloud recents are private to the account and Zoo environment that opened them', () => {
  let snapshot: string | null = null
  const storage = { read: () => snapshot, write: (next: string) => { snapshot = next } }
  const recents = createRecents(storage)
  const alice = { accountId: 'alice', environment: 'test' }
  const bob = { accountId: 'bob', environment: 'test' }
  const local = { id: 'draft', name: 'Draft', kind: 'file' } as const
  const item = { id: 'cloud-project:shared', kind: 'cloud-project' } as const
  recents.recordOpen(local)
  recents.recordOpen({ ...item, name: 'Alice project', cloud: { ...alice, source: 'cloud', scope: 'folder', name: 'Alice project', path: [], projectId: 'shared' } })
  recents.recordOpen({ ...item, name: 'Bob project', cloud: { ...bob, source: 'cloud', scope: 'folder', name: 'Bob project', path: [], projectId: 'shared' } })
  const resumed = createRecents(storage)
  const registry = createRegistry(statePersistence, [resumed.persistence])
  registry.read(statePersistence.slices)[0].hydrate(new URL('https://example.test/#workspace'))
  const saved = resumed.items.value

  deepEqual(saved.filter((entry) => visibleRecent(entry, undefined)).map(({ name }) => name), ['Draft'])
  deepEqual(saved.filter((entry) => visibleRecent(entry, alice)).map(({ name }) => name), ['Alice project', 'Draft'])
  deepEqual(saved.filter((entry) => visibleRecent(entry, bob)).map(({ name }) => name), ['Bob project', 'Draft'])
  deepEqual(saved.filter((entry) => visibleRecent(entry, { ...alice, environment: 'production' })).map(({ name }) => name), ['Draft'])
})
