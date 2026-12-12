import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FolderResource } from '../file-system/contract.ts'
import { fileOperations } from '../file-system/extension.ts'
import { createWorkspaceCatalog } from './catalog.ts'
import { locateCloudBinding } from './pin-contexts.ts'
import { pinBinding } from './pin-reference.ts'
import { createResourceLayouts } from './resource-layouts.ts'

const account = { accountId: 'account-1', environment: 'dev.zoo.dev' }
const project: FolderResource = {
  kind: 'folder', id: 'cloud-project:bracket', name: 'Bracket', origin: 'zoo-cloud', path: [],
  fs: {
    async list(path) {
      if (!path.length) return [{ kind: 'folder', name: 'parts' }]
      return [{ kind: 'file', name: 'main.kcl' }]
    },
    async read() { return new TextEncoder().encode('private source') },
  },
}

test('a saved cloud layout restores a pin reference without serializing a live binding', async () => {
  const files = new Map<string, string>()
  let activeAccount = account
  const store = createResourceLayouts(() => activeAccount, {
    getItem: (key) => files.get(key) ?? null,
    setItem: (key, value) => { files.set(key, value) },
  })
  const binding = await locateCloudBinding(project, {
    ...account, source: 'cloud', scope: 'file', name: 'main.kcl', projectId: 'bracket', path: ['parts', 'main.kcl'],
  }, fileOperations, AbortSignal.timeout(1000))
  assert.ok(binding)
  store.write(project, { kind: 'area', id: 'code', areaType: 'code-editor', pin: pinBinding(binding, account) })
  assert.deepEqual(store.read(project), {
    kind: 'area', id: 'code', areaType: 'code-editor', pin: { reference: {
      ...account, source: 'cloud', scope: 'file', name: 'main.kcl', projectId: 'bracket', path: ['parts', 'main.kcl'],
    } },
  })
  activeAccount = { ...account, accountId: 'account-2' }
  assert.equal(store.read(project), undefined)
})

test('a saved global layout retains a local pin label and leaves the local file unassigned', () => {
  let snapshot: string | null = null
  const storage = { read: () => snapshot, write: (next: string) => { snapshot = next } }
  const catalog = createWorkspaceCatalog(storage)
  const id = catalog.current.peek().id
  catalog.edit(id, () => ({ kind: 'area', id: 'code', areaType: 'code-editor', pin: pinBinding({
    scope: 'file',
    resource: { kind: 'file', id: 'local', name: 'notes.md', path: ['notes.md'], fs: project.fs },
  }) }))
  const restored = createWorkspaceCatalog(storage)
  assert.deepEqual(restored.current.peek().root, {
    kind: 'area', id: 'code', areaType: 'code-editor', pin: { reference: { source: 'local', scope: 'file', name: 'notes.md' } },
  })
})
