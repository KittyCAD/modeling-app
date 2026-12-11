import { checkedPath, FileTooLarge } from './contract.ts'
import type { Entry, ReadableFileSystem, RelativePath } from './contract.ts'

/** Read-only subset of IZooDesignStudioFS. NodeFS and ElectronFS provide bounded reads. */
export interface FsZdsReadBacking {
  join(...parts: string[]): string
  readdir(path: string): Promise<readonly string[]>
  stat(path: string, options: { followSymlinks: false }): Promise<{ mode: number; size: number }>
  readFileBounded(path: string, maxBytes: number): Promise<Uint8Array>
}

const typeMask = 0o170000
const directory = 0o040000
const regular = 0o100000

export function mountFsZds(backing: FsZdsReadBacking, root: string): ReadableFileSystem {
  async function resolve(parts: RelativePath, signal: AbortSignal) {
    let path = root
    for (const segment of checkedPath(parts)) {
      signal.throwIfAborted()
      path = backing.join(path, segment)
      const { mode } = await backing.stat(path, { followSymlinks: false })
      if ((mode & typeMask) !== regular && (mode & typeMask) !== directory) {
        throw new Error('Unsupported entry in the selected filesystem.')
      }
    }
    signal.throwIfAborted()
    return path
  }

  return {
    async list(parts, signal) {
      const path = await resolve(parts, signal)
      const entries: Entry[] = []
      for (const name of await backing.readdir(path)) {
        signal.throwIfAborted()
        checkedPath([name])
        const kind = (await backing.stat(backing.join(path, name), { followSymlinks: false })).mode & typeMask
        if (kind === directory || kind === regular) entries.push({ name, kind: kind === directory ? 'folder' : 'file' })
      }
      return entries
    },
    async read(parts, maxBytes, signal) {
      const path = await resolve(parts, signal)
      const stat = await backing.stat(path, { followSymlinks: false })
      if ((stat.mode & typeMask) !== regular) throw new Error('Expected a regular file.')
      if (stat.size > maxBytes) throw new FileTooLarge()
      signal.throwIfAborted()
      try {
        const bytes = await backing.readFileBounded(path, maxBytes)
        signal.throwIfAborted()
        return bytes
      } catch (error) {
        if (error === 'EFBIG' || (error && typeof error === 'object' && 'code' in error && error.code === 'EFBIG')) {
          throw new FileTooLarge()
        }
        throw error
      }
    },
  }
}
