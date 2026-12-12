import { checkedPath, FileTooLarge } from './contract.ts'
import type { EntryKind, FileResource, FolderResource, ReadableFileSystem, RelativePath } from './contract.ts'

interface NativeFilePickers {
  showOpenFilePicker?(options: { multiple: boolean }): Promise<FileSystemFileHandle[]>
  showDirectoryPicker?(): Promise<FileSystemDirectoryHandle>
}

async function checkedRead(handle: FileSystemFileHandle, maxBytes: number, signal: AbortSignal) {
  signal.throwIfAborted()
  const file = await handle.getFile()
  if (file.size > maxBytes) throw new FileTooLarge()
  const contents = await file.arrayBuffer()
  signal.throwIfAborted()
  return new Uint8Array(contents)
}

export async function replaceHandleText(handle: FileSystemFileHandle, expected: string, text: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const options: FileSystemCreateWritableOptions & { mode: 'exclusive' } = { mode: 'exclusive' }
  const stream = await handle.createWritable(options)
  try {
    signal.throwIfAborted()
    const current = await handle.getFile()
    const conflict = 'The file changed on disk. Download a copy to preserve your edits.'
    if (current.size > new TextEncoder().encode(expected).length + 3) throw new Error(conflict)
    const bytes = new Uint8Array(await current.arrayBuffer())
    let decoded: string
    try { decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
    catch { throw new Error('This file could not be saved as UTF-8. Download a copy to preserve your edits.') }
    if (decoded !== expected) throw new Error(conflict)
    const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
    signal.throwIfAborted()
    await stream.write(bom ? '\uFEFF' + text : text)
    signal.throwIfAborted()
    await stream.close()
  } catch (error) {
    await stream.abort().catch(() => {})
    throw error
  }
}

async function descend(root: FileSystemDirectoryHandle, path: RelativePath) {
  let directory = root
  for (const name of checkedPath(path)) directory = await directory.getDirectoryHandle(name)
  return directory
}

interface WritableDirectoryHandle extends FileSystemDirectoryHandle {
  requestPermission?(options: { mode: 'readwrite' }): Promise<PermissionState>
}

async function createEntry(root: WritableDirectoryHandle, path: RelativePath, kind: EntryKind, signal: AbortSignal) {
  const name = checkedPath(path).at(-1)
  if (!name) throw new Error('Enter a name for the new entry.')
  signal.throwIfAborted()
  const permission = await root.requestPermission?.({ mode: 'readwrite' })
  if (permission && permission !== 'granted') throw new Error('Allow write access to create a file or folder here.')
  const parent = await descend(root, path.slice(0, -1))
  const create = async () => {
    signal.throwIfAborted()
    let exists = true
    try {
      await parent.getFileHandle(name)
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError') exists = false
      else if (!(error instanceof DOMException && error.name === 'TypeMismatchError')) throw error
    }
    if (exists) throw new Error(`An entry named “${name}” already exists.`)
    signal.throwIfAborted()
    if (kind === 'file') await parent.getFileHandle(name, { create: true })
    else await parent.getDirectoryHandle(name, { create: true })
  }
  if (navigator.locks) await navigator.locks.request(`plankton-create:${path.join('/')}`, { signal }, create)
  else await create()
}

export function mountDirectoryHandle(root: FileSystemDirectoryHandle): ReadableFileSystem {
  async function open(path: RelativePath, signal: AbortSignal) {
    signal.throwIfAborted()
    const name = checkedPath(path).at(-1)
    if (!name) throw new Error('Expected a file in the opened folder.')
    return (await descend(root, path.slice(0, -1))).getFileHandle(name)
  }
  return {
    async list(path, signal) {
      signal.throwIfAborted()
      const handle = await descend(root, path)
      const result = []
      for await (const [name, entry] of handle.entries()) {
        signal.throwIfAborted()
        result.push({ name, kind: entry.kind === 'directory' ? 'folder' as const : 'file' as const })
      }
      return result
    },
    async read(path, maxBytes, signal) {
      return checkedRead(await open(path, signal), maxBytes, signal)
    },
    async replaceText(path, expected, text, signal) {
      const writable = root as WritableDirectoryHandle
      signal.throwIfAborted()
      const permission = await writable.requestPermission?.({ mode: 'readwrite' })
      if (permission && permission !== 'granted') throw new Error('Allow write access to save changes in this folder.')
      return replaceHandleText(await open(path, signal), expected, text, signal)
    },
    createEntry: (path, kind, signal) => createEntry(root, path, kind, signal),
  }
}

const mountedHandles: { handle: FileSystemHandle; resource: FileResource | FolderResource }[] = []
let nextHandleId = 0
async function reuse<T extends FileResource | FolderResource>(handle: FileSystemHandle, mount: (id: string) => T) {
  for (const item of mountedHandles) {
    if (await item.handle.isSameEntry(handle)) return item.resource as T
  }
  const resource = mount(`local-handle-${++nextHandleId}`)
  mountedHandles.push({ handle, resource })
  return resource
}

export function pickNativeFiles(win: Window) {
  const browser = win as Window & NativeFilePickers
  return browser.showOpenFilePicker?.({ multiple: true }).then((handles) => Promise.all(handles.map((handle) =>
    reuse(handle, (id): FileResource => {
      const path = [handle.name]
      function check(candidate: RelativePath) {
        if (checkedPath(candidate).length !== 1 || candidate[0] !== path[0]) {
          throw new Error('Expected the selected file.')
        }
      }
      return {
        kind: 'file', id, name: handle.name, path,
        fs: {
          async list() { throw new Error('Expected a folder.') },
          async read(candidate, maxBytes, signal) {
            check(candidate)
            return checkedRead(handle, maxBytes, signal)
          },
          async replaceText(candidate, expected, text, signal) {
            check(candidate)
            return replaceHandleText(handle, expected, text, signal)
          },
        },
      }
    }),
  )))
}

export function pickNativeFolder(win: Window) {
  const browser = win as Window & NativeFilePickers
  return browser.showDirectoryPicker?.().then((root) => reuse(root, (id): FolderResource => ({
    kind: 'folder', id, name: root.name, path: [], fs: mountDirectoryHandle(root),
  })))
}
