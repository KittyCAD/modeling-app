import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileOperations } from '../file-system/extension.ts'
import type { FileResource, FolderResource } from '../file-system/contract.ts'
import type { LayoutNode } from '../layout/model.ts'
import { createRecents } from '../recents/model.ts'
import { createResourceNavigation } from './navigation.ts'

const layout: LayoutNode = { kind: 'area', id: 'preview', areaType: 'file-preview' }
const fs = { async list() { return [] }, async read() { return new Uint8Array() } }
const project: FolderResource = { kind: 'folder', id: 'cloud-project:bracket', origin: 'zoo-cloud', name: 'Bracket', path: [], fs }
const file: FileResource = { kind: 'file', id: 'cloud-project:bracket/main.kcl', origin: 'zoo-cloud', name: 'main.kcl', path: ['main.kcl'], fs, folder: project }
const local: FileResource = { kind: 'file', id: 'local:notes.md', name: 'notes.md', path: ['notes.md'], fs }

function fixture() {
  const recents = createRecents({ read: () => null, write() {} })
  const navigation = createResourceNavigation(() => ({
    folders: [{ id: 'project', label: 'Project', matches: '*', layout }],
    files: [{ id: 'file', label: 'File', matches: '*', layout }],
  }), () => fileOperations, recents, undefined, () => ({ accountId: 'alice', environment: 'test' }))
  return { navigation, recents }
}

test('one project and two files stay open and reopening selects the existing tab', async () => {
  const { navigation, recents } = fixture()
  await navigation.service.open(project)
  const projectId = navigation.current.value!.id
  await navigation.service.open(file)
  const fileId = navigation.current.value!.id
  await navigation.service.open(local)
  const localId = navigation.current.value!.id
  navigation.select()
  assert.equal(navigation.current.peek(), undefined)
  await navigation.service.open(file)
  assert.deepEqual(navigation.instances.value.map(({ id }) => id), [projectId, fileId, localId])
  assert.equal(navigation.current.value?.id, fileId)
  navigation.close(fileId)
  assert.equal(navigation.current.value?.id, projectId)
  assert.equal(recents.items.value.find(({ id }) => id === project.id)?.kind, 'cloud-project')
  navigation.closeCloud()
  assert.deepEqual(navigation.instances.value.map(({ id }) => id), [localId])
  assert.equal(navigation.current.peek(), undefined)
})

test('a project response arriving after sign-out cannot open a tab', async () => {
  const { navigation } = fixture()
  let finish!: (resource: FolderResource) => void
  const result = new Promise<FolderResource>((resolve) => { finish = resolve })
  const pending = navigation.service.openFrom(() => result)
  navigation.closeCloud()
  finish(project)
  await pending
  assert.equal(navigation.instances.value.length, 0)
})

test('clearing and narrowing a binding keep the same tab', async () => {
  const { navigation } = fixture()
  const boundFile = { ...file, folder: project }
  await navigation.service.open(boundFile)
  const id = navigation.current.peek()!.id
  await navigation.service.open(local)
  const localId = navigation.current.peek()!.id

  await navigation.clearBinding(id)
  assert.equal(navigation.current.peek()?.scope, 'folder')
  assert.equal(navigation.current.peek()?.name, 'Bracket')
  assert.deepEqual(navigation.instances.value.map((tab) => tab.id), [id, localId])

  await navigation.rebind(id, boundFile)
  assert.equal(navigation.current.peek()?.scope, 'file')
  assert.equal(navigation.current.peek()?.name, 'main.kcl')
  assert.deepEqual(navigation.instances.value.map((tab) => tab.id), [id, localId])

  await navigation.clearBinding(id)
  await navigation.clearBinding(id)
  assert.equal(navigation.current.peek()?.scope, 'global')
  assert.deepEqual(navigation.instances.value.map((tab) => tab.id), [id, localId])
  await navigation.rebind(id, boundFile)
  assert.equal(navigation.current.peek()?.id, id)
  assert.equal(navigation.current.peek()?.scope, 'file')
})

test('a scope change keeps both pinned and following areas in place', async () => {
  const { navigation } = fixture()
  await navigation.service.open({ ...file, folder: project })
  const id = navigation.current.peek()!.id
  const pin = { binding: { scope: 'file', resource: file } } as const
  navigation.editLayout(id, (root) => root.kind === 'split'
    ? { ...root, second: { kind: 'area', id: 'pinned-file', areaType: 'file-preview', pin } }
    : root)
  const layout = navigation.current.peek()?.root

  await navigation.clearBinding(id)
  assert.equal(navigation.current.peek()?.root, layout)
  assert.equal(navigation.current.peek()?.scope, 'folder')
  await navigation.clearBinding(id)
  assert.equal(navigation.current.peek()?.root, layout)
  assert.equal(navigation.current.peek()?.scope, 'global')

  navigation.closeCloud()
  const afterSignOut = navigation.current.peek()?.root
  assert.equal(afterSignOut?.kind, 'split')
  assert.equal(afterSignOut?.kind === 'split' && afterSignOut.second.kind === 'area' && afterSignOut.second.pin, undefined)
})
