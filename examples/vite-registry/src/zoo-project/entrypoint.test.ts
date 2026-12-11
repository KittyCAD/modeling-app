import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRegistry } from '../core/registry.ts'
import { bindArea } from '../layout/contract.ts'
import { starterWorkspace } from '../layout/model.ts'
import type { Entry, FolderResource } from '../file-system/contract.ts'
import { fileOperations } from '../file-system/extension.ts'
import { createRecents } from '../recents/model.ts'
import { createResourceNavigation } from '../resource-workspaces/navigation.ts'
import { workspace } from '../workspace/contract.ts'
import { zooProjectExtension } from './extension.ts'

const global = starterWorkspace('home', 'Homebase')

async function openProject(manifest: string | undefined, rootFiles: string[], children: Record<string, Entry[]> = {}) {
  const root: Entry[] = [...rootFiles, ...(manifest === undefined ? [] : ['project.toml'])]
    .map((name) => ({ kind: 'file', name }))
  for (const name of Object.keys(children)) root.unshift({ kind: 'folder', name })
  const project: FolderResource = {
    kind: 'folder', origin: 'zoo-cloud', name: 'Bracket', id: 'bracket', path: [],
    fs: {
      async list(path) { return path.length ? children[path.join('/')] ?? [] : root },
      async read(path) {
        assert.deepEqual(path, ['project.toml'])
        return new TextEncoder().encode(manifest)
      },
    },
  }
  const registry = createRegistry(workspace, [zooProjectExtension])
  try {
    const navigation = createResourceNavigation(() => ({
      folders: registry.read(workspace.folderWorkspaces),
      files: registry.read(workspace.fileWorkspaces),
    }), () => fileOperations, createRecents({ read: () => null, write() {} }))
    await navigation.service.open(project)
    return { navigation, project }
  } finally {
    registry.dispose()
  }
}

test('a declared nested entrypoint opens alongside the project and binds both panes', async () => {
  const { navigation, project } = await openProject('title = "Bracket"\ndefault_file = "parts/start.kcl"', ['main.kcl'], {
    parts: [{ kind: 'file', name: 'start.kcl' }],
  })
  assert.deepEqual(navigation.instances.value.map(({ name }) => name), ['Bracket', 'start.kcl'])
  const fileWorkspace = navigation.current.value!
  assert.equal(fileWorkspace.scope, 'file')
  assert.equal(fileWorkspace.root.kind, 'split')
  if (fileWorkspace.root.kind !== 'split') return
  assert.equal(fileWorkspace.root.first.kind, 'area')
  assert.equal(fileWorkspace.root.second.kind, 'area')
  const folder = bindArea(fileWorkspace, global, 'folder')
  const file = bindArea(fileWorkspace, global, 'file')
  assert.equal(folder?.scope === 'folder' && folder.resource, project)
  assert.deepEqual(file?.scope === 'file' && file.resource.path, ['parts', 'start.kcl'])
  assert.deepEqual(bindArea(fileWorkspace, global), { scope: 'global', workspace: global })
  navigation.close(navigation.instances.value[0].id)
  assert.deepEqual(bindArea(navigation.current.value!, global, 'folder'), folder)
})

test('root main beats nested files when the declared entrypoint is unavailable', async () => {
  const { navigation } = await openProject('default_file = "missing.kcl"', ['main.kcl'], {
    parts: [{ kind: 'file', name: 'other.kcl' }],
  })
  assert.equal(navigation.current.value?.name, 'main.kcl')
})

test('a missing main falls through to the first KCL file in the tree', async () => {
  const { navigation } = await openProject('default_file = "../outside.kcl"', ['notes.md'], {
    empty: [],
    parts: [{ kind: 'file', name: 'first.KCL' }, { kind: 'file', name: 'second.kcl' }],
  })
  assert.equal(navigation.current.value?.name, 'first.KCL')
})

test('a project with no eligible files opens only its folder workspace', async () => {
  const { navigation } = await openProject(undefined, ['notes.md'])
  assert.deepEqual(navigation.instances.value.map(({ scope }) => scope), ['folder'])
  assert.equal(bindArea(navigation.current.value!, global, 'file'), undefined)
})
