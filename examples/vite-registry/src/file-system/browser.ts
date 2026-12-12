import { pickNativeFiles, pickNativeFolder } from './handles.ts'
import { checkedPath, FileTooLarge } from './contract.ts'
import type { Entry, FileSystemService, ReadableFileSystem } from './contract.ts'

function access(files: ReadonlyMap<string, File>, directories: ReadonlyMap<string, readonly Entry[]>): ReadableFileSystem {
  return {
    async list(path, signal) {
      signal.throwIfAborted()
      const entries = directories.get(checkedPath(path).join('/'))
      if (!entries) throw new Error('Folder is unavailable.')
      return entries
    },
    async read(path, maxBytes, signal) {
      signal.throwIfAborted()
      const file = files.get(checkedPath(path).join('/'))
      if (!file) throw new Error('File is unavailable.')
      if (file.size > maxBytes) throw new FileTooLarge()
      const contents = await file.arrayBuffer()
      signal.throwIfAborted()
      return new Uint8Array(contents)
    },
  }
}

export const browserFileSystem: FileSystemService = {
  pickFiles: pickNativeFiles,
  pickFolder: pickNativeFolder,
  file(file) {
    return {
      kind: 'file', id: `local-file:${file.name}:${file.size}:${file.lastModified}`,
      name: file.name, mediaType: file.type, path: [file.name],
      fs: access(new Map([[file.name, file]]), new Map()),
    }
  },
  folder(files) {
    const name = files[0]?.webkitRelativePath.split('/')[0]
    if (!name) return
    const entries = new Map<string, Map<string, Entry>>([['', new Map()]])
    const content = new Map<string, File>()
    for (const file of files) {
      const [root, ...path] = file.webkitRelativePath.split('/')
      if (root !== name || !path.length) continue
      checkedPath(path)
      content.set(path.join('/'), file)
      let directory = ''
      path.forEach((part, index) => {
        const kind = index === path.length - 1 ? 'file' : 'folder'
        entries.get(directory)!.set(part, { kind, name: part })
        directory = path.slice(0, index + 1).join('/')
        if (kind === 'folder' && !entries.has(directory)) entries.set(directory, new Map())
      })
    }
    const directories = new Map([...entries].map(([path, children]) => [
      path, [...children.values()].sort((left, right) => left.name.localeCompare(right.name)),
    ]))
    return { kind: 'folder', id: `local-folder:${name}`, name, path: [], fs: access(content, directories) }
  },
}
