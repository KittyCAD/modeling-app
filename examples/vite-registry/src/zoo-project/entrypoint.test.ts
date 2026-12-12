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

async function openProject(t: import('node:test').TestContext, manifest: string | undefined, rootFiles: string[], children: Record<string, Entry[]> = {}) {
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
  t.after(() => registry.dispose())
  const navigation = createResourceNavigation(() => ({
    folders: registry.read(workspace.folderWorkspaces),
    files: registry.read(workspace.fileWorkspaces),
  }), () => fileOperations, createRecents({ read: () => null, write() {} }))
  await navigation.service.open(project)
  return { navigation, project }
}

test('a declared nested entrypoint opens one File workspace with both panes bound', async (t) => {
  const { navigation, project } = await openProject(t, 'title = "Bracket"\ndefault_file = "parts/start.kcl"', ['main.kcl'], {
    parts: [{ kind: 'file', name: 'start.kcl' }],
  })
  assert.deepEqual(navigation.instances.value.map(({ name }) => name), ['start.kcl'])
  const fileWorkspace = navigation.current.value!
  assert.equal(fileWorkspace.scope, 'file')
  assert.equal(fileWorkspace.root.kind, 'split')
  if (fileWorkspace.root.kind !== 'split') return
  assert.equal(fileWorkspace.root.first.kind, 'area')
  const editing = fileWorkspace.root.second
  assert.equal(editing.kind, 'split')
  if (editing.kind === 'split') {
    assert.equal(editing.first.kind === 'area' && editing.first.areaType, 'code-editor')
    assert.equal(editing.second.kind === 'area' && editing.second.areaType, 'kcl-modeling')
  }
  const folder = bindArea(fileWorkspace, global, 'folder')
  const file = bindArea(fileWorkspace, global, 'file')
  assert.equal(folder?.scope === 'folder' && folder.resource, project)
  assert.deepEqual(file?.scope === 'file' && file.resource.path, ['parts', 'start.kcl'])
  assert.deepEqual(bindArea(fileWorkspace, global), { scope: 'global', workspace: global })
  await navigation.service.open(project)
  assert.deepEqual(navigation.instances.value.map(({ id }) => id), [fileWorkspace.id])
})

test('root main beats nested files when the declared entrypoint is unavailable', async (t) => {
  const { navigation } = await openProject(t, 'default_file = "missing.kcl"', ['main.kcl'], {
    parts: [{ kind: 'file', name: 'other.kcl' }],
  })
  assert.equal(navigation.current.value?.name, 'main.kcl')
})

test('a missing main falls through to the first KCL file in the tree', async (t) => {
  const { navigation } = await openProject(t, 'default_file = "../outside.kcl"', ['notes.md'], {
    empty: [],
    parts: [{ kind: 'file', name: 'first.KCL' }, { kind: 'file', name: 'second.kcl' }],
  })
  assert.equal(navigation.current.value?.name, 'first.KCL')
})

test('a project with no eligible files opens only its folder workspace', async (t) => {
  const { navigation } = await openProject(t, undefined, ['notes.md'])
  assert.deepEqual(navigation.instances.value.map(({ scope }) => scope), ['folder'])
  assert.equal(bindArea(navigation.current.value!, global, 'file'), undefined)
})
