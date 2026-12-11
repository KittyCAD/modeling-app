import { contribute, factory } from '../core/architecture.ts'
import { browserFileSystem } from './browser.ts'
import { checkedPath, fileOperationsService, fileSystemService } from './contract.ts'
import type { FileOperations, FileSystemService } from './contract.ts'

const maxTextBytes = 256 * 1024

export const fileOperations: FileOperations = {
  list(folder, path, signal) {
    return folder.fs.list([...folder.path, ...checkedPath(path)], signal)
  },
  child(folder, entry) {
    const path = [...folder.path, ...checkedPath([entry.name])]
    const base = { id: `${folder.id}/${entry.name}`, name: entry.name, path, fs: folder.fs, origin: folder.origin }
    return entry.kind === 'folder' ? { ...base, kind: 'folder' } : { ...base, kind: 'file', folder }
  },
  async readText(resource, path, signal) {
    if (resource.kind === 'file' && path.length) throw new Error('An opened file does not contain child entries.')
    const bytes = await resource.fs.read([...resource.path, ...checkedPath(path)], maxTextBytes, signal)
    return new TextDecoder().decode(bytes)
  },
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
