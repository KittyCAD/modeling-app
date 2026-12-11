import { deepEqual, equal } from 'node:assert/strict'
import { test } from 'node:test'
import { createWorkspaceCatalog } from './catalog.ts'
import { splitArea } from './model.ts'

test('workspaces retain independent layouts and a renamed workspace restores from storage', () => {
  let snapshot: string | null = null
  const storage = { read: () => snapshot, write: (next: string) => { snapshot = next } }
  const catalog = createWorkspaceCatalog(storage)
  const initial = catalog.current.value
  catalog.create('Second')
  const second = catalog.current.value
  catalog.edit(second.id, (root) => splitArea(root, 'canvas', 'vertical', 'extra-split', 'extra-area'))
  catalog.rename(second.id, 'Renamed')
  catalog.select(initial.id)
  deepEqual(catalog.current.value.root, initial.root)
  catalog.select(second.id)

  const restored = createWorkspaceCatalog(storage)
  equal(restored.current.value.name, 'Renamed')
  equal(restored.current.value.scope, 'global')
  deepEqual(restored.current.value.root, catalog.current.value.root)
  restored.delete(second.id)
  equal(restored.current.value.id, initial.id)
  restored.delete(initial.id)
  equal(restored.state.value.workspaces.length, 1)
})
