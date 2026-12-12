import { contribute, factory } from '../core/architecture.ts'
import { browserFileSystem } from './browser.ts'
import { checkedPath, fileOperationsService, fileSystemService } from './contract.ts'
import type { FileOperations, FileResource, FileSystemService, FolderResource, RelativePath } from './contract.ts'

const maxTextBytes = 256 * 1024

export const fileOperations: FileOperations = {
  list(folder, path, signal) {
    return folder.fs.list([...folder.path, ...checkedPath(path)], signal)
  },
  child(folder, entry) {
    const path = [...folder.path, ...checkedPath([entry.name])]
    const base = { id: `${folder.id}/${entry.name}`, name: entry.name, path, fs: folder.fs, origin: folder.origin }
    const projectRoot = folder.projectRoot ?? (folder.origin === 'zoo-cloud' && !folder.path.length ? folder : undefined)
    return entry.kind === 'folder' ? { ...base, kind: 'folder', projectRoot } : { ...base, kind: 'file', folder }
  },
  async readText(resource, path, signal) {
    if (resource.kind === 'file' && path.length) throw new Error('An opened file does not contain child entries.')
    const bytes = await resource.fs.read([...resource.path, ...checkedPath(path)], maxTextBytes, signal)
    return new TextDecoder().decode(bytes)
  },
}

export function fileInFolder(operations: FileOperations, folder: FolderResource, path: RelativePath): FileResource {
  const name = path.at(-1)
  if (!name) throw new Error('Expected a file within the folder.')
  let parent = folder
  for (const part of path.slice(0, -1)) {
    const child = operations.child(parent, { kind: 'folder', name: part })
    if (child.kind !== 'folder') throw new Error('Expected a folder.')
    parent = child
  }
  const file = operations.child(parent, { kind: 'file', name })
  if (file.kind !== 'file') throw new Error('Expected a file.')
  return { ...file, folder }
}

export function createFileSystemExtension(backing: FileSystemService = browserFileSystem) {
  return factory({
    create: () => ({
      exports: undefined,
      items: [
        contribute(fileSystemService, backing),
        contribute(fileOperationsService, fileOperations),
      ],
    }),
  })
}
