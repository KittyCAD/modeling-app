import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FolderResource, ReadableFileSystem } from '../file-system/contract.ts'
import { fileOperations } from '../file-system/extension.ts'
import { allowsAreaScope } from '../layout/contract.ts'
import type { LayoutNode } from '../layout/model.ts'
import type { FileWorkspaceType, FolderWorkspaceType } from './contract.ts'
import { matchResource } from './matching.ts'

const layout: LayoutNode = { kind: 'area', id: 'preview', areaType: 'file-preview' }
const folderFallback = { id: 'folder', label: 'Folder', matches: '*', layout } satisfies FolderWorkspaceType
const markdown = { id: 'markdown', label: 'Markdown', matches: '.md', layout } satisfies FileWorkspaceType

function fixture() {
  const reads: string[] = []
  const fs: ReadableFileSystem = {
    async list(path) {
      assert.deepEqual(path, ['materials'])
      return [{ kind: 'file', name: 'README.MD' }]
    },
    async read(path, maxBytes) {
      assert.deepEqual(path, ['materials', 'README.MD'])
      assert.equal(maxBytes, 256 * 1024)
      reads.push(path.join('/'))
      return new TextEncoder().encode('# Workshop')
    },
  }
  const folder: FolderResource = { id: 'materials', name: 'Materials', path: ['materials'], fs, kind: 'folder' }
  const file = fileOperations.child(folder, { kind: 'file', name: 'README.MD' })
  return { folder, file, reads }
}

test('a folder matcher can inspect title, child names, and source', async () => {
  const { folder } = fixture()
  const workshop: FolderWorkspaceType = {
    id: 'workshop', label: 'Workshop', layout,
    async matches({ title, list, readText }) {
      const entry = (await list()).find(({ kind, name }) => kind === 'file' && name === 'README.MD')
      return title === 'Materials' && !!entry && (await readText([entry.name])).startsWith('# Workshop')
    },
  }
  const match = await matchResource(folder, { folders: [workshop, folderFallback], files: [] }, fileOperations, AbortSignal.timeout(1000))
  assert.equal(match?.id, 'workshop')
})

test('an explicit folder type skips detection and cannot select a file type', async () => {
  const { folder } = fixture()
  const folders: FolderWorkspaceType[] = [{
    id: 'project', label: 'Project', layout,
    matches() { throw new Error('Explicit selection must not inspect the folder') },
  }, folderFallback]
  const definitions = { folders, files: [markdown] }
  const signal = AbortSignal.timeout(1000)
  assert.equal((await matchResource(folder, definitions, fileOperations, signal, 'project'))?.id, 'project')
  await assert.rejects(matchResource(folder, definitions, fileOperations, signal, 'markdown'), /Unknown workspace type/)
})

test('file predicates share a source read and extension matching is case-insensitive', async () => {
  const { file, reads } = fixture()
  const files: FileWorkspaceType[] = [
    { id: 'custom', label: 'Custom', matches: ({ contents }) => contents === 'other', layout },
    { id: 'handbook', label: 'Handbook', matches: ({ src, contents }) => src.endsWith('README.MD') && contents === '# Handbook', layout },
    markdown,
  ]
  const match = await matchResource(file, { folders: [], files }, fileOperations, AbortSignal.timeout(1000))
  assert.equal(match?.id, 'markdown')
  assert.deepEqual(reads, ['materials/README.MD'])
})

test('a workspace can use area types from every enclosing scope', () => {
  const scopes = ['global', 'folder', 'file'] as const
  assert.deepEqual(scopes.map((scope) => scopes.filter((area) => allowsAreaScope(scope, area))), [
    ['global'], ['global', 'folder'], ['global', 'folder', 'file'],
  ])
  assert.equal(allowsAreaScope('file'), true)
})
