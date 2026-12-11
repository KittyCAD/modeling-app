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

test('the built-in workspace opens first while saved custom layouts remain selectable', () => {
  let snapshot: string | null = null
  const storage = { read: () => snapshot, write: (next: string) => { snapshot = next } }
  const original = createWorkspaceCatalog(storage)
  original.create('Custom')
  const custom = original.current.value

  const homebase = {
    id: 'homebase', name: 'Homebase', scope: 'global' as const,
    root: { kind: 'area' as const, id: 'libraries', areaType: 'cloud-libraries' },
  }
  const restored = createWorkspaceCatalog(storage, undefined, homebase)
  equal(restored.current.value.name, 'Homebase')
  equal(restored.editable.value, false)
  restored.select(custom.id)
  equal(restored.current.value.name, 'Custom')
  restored.openDefault()
  restored.delete(homebase.id)
  equal(restored.current.value.name, 'Homebase')
  equal(restored.state.value.workspaces.some(({ id }) => id === custom.id), true)
})
