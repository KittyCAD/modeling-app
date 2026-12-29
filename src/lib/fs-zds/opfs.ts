import path from 'path'
import { reportClientError } from '@src/lib/clientErrors'
import { fsZdsConstants } from '@src/lib/fs-zds/constants'
import { conservativePathLockKey } from '@src/lib/fileSystem/pathLocking'
// The Origin Private File System. Used for browser environments.
import type { IStat, IZooDesignStudioFS } from '@src/lib/fs-zds/interface'
import { resolveOPFSHandle as walk } from '@src/lib/fs-zds/opfsHandle'
import OPFSWorker from '@src/lib/fs-zds/opfsWorker.ts?worker&inline'
import type {
  OPFSWorkerRequest,
  OPFSWorkerResponse,
} from '@src/lib/fs-zds/opfsWorker'

// Holds onto directory metadata that is not stored by the File System API.
const META_FILE = '._meta'

interface MetaFileDirectoryData {
  mtimeMs: number
}

function createDirectoryMetadata(): MetaFileDirectoryData {
  return {
    mtimeMs: new Date().getTime(),
  }
}

async function writeDirectoryMetadata(
  metaFilePath: string,
  metadata: MetaFileDirectoryData
) {
  await writeFile(
    path.resolve(metaFilePath),
    new TextEncoder().encode(JSON.stringify(metadata))
  )
}

const isMetaFileDirectoryData = (x: unknown): x is MetaFileDirectoryData => {
  return (
    typeof x === 'object' &&
    x !== null &&
    'mtimeMs' in x &&
    typeof x.mtimeMs === 'number'
  )
}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export type OPFSOptions = {}

const pendingWorkerRequests = new Map<
  number,
  {
    resolve: (data?: Uint8Array<ArrayBuffer>) => void
    reject: (reason?: unknown) => void
  }
>()

let workerRequestId = 0
let opfsWorker: Worker | null = null

const getOPFSWorker = () => {
  if (opfsWorker) return opfsWorker

  opfsWorker = new OPFSWorker({ name: 'opfs-io' })
  opfsWorker.onmessage = (event: MessageEvent<OPFSWorkerResponse>) => {
    const pending = pendingWorkerRequests.get(event.data.id)
    if (!pending) return

    pendingWorkerRequests.delete(event.data.id)
    if (event.data.ok) {
      pending.resolve(event.data.data)
      return
    }

    pending.reject(event.data.error)
  }

  return opfsWorker
}

const writeFileViaWorker = (
  targetPath: string,
  data: Uint8Array<ArrayBuffer>
): Promise<void> => {
  const worker = getOPFSWorker()
  const id = workerRequestId++
  const request: OPFSWorkerRequest = {
    id,
    type: 'write-file',
    targetPath,
    data,
  }

  return new Promise((resolve, reject) => {
    pendingWorkerRequests.set(id, { resolve: () => resolve(), reject })
    worker.postMessage(request)
  })
}

const readFileViaWorker = (
  targetPath: string
): Promise<Uint8Array<ArrayBuffer>> => {
  const worker = getOPFSWorker()
  const id = workerRequestId++
  return new Promise((resolve, reject) => {
    pendingWorkerRequests.set(id, {
      resolve: (data) =>
        data ? resolve(data) : reject(new Error('Missing OPFS read response')),
      reject,
    })
    worker.postMessage({ id, type: 'read-file', targetPath })
  })
}

// Similar to walk, but more powerful, scan will visit every single edge
// (file/dir) at every node (dir).
// onVisit: eagerly evaluate a function at every node.
// return value: a list of Handles.
const scan = async (
  targetPath: string,
  onVisit?: (
    cwd: string,
    handle: [string, FileSystemDirectoryHandle | FileSystemFileHandle]
  ) => Promise<void>
): Promise<[string, string][]> => {
  const startingPoint = await walk(targetPath)

  if (startingPoint === undefined) return Promise.reject('ENOENT')
  if (!(startingPoint instanceof FileSystemDirectoryHandle))
    return Promise.reject('ENOTDIR')

  let visited: [string, string][] = []
  const asyncIters: [
    string,
    AsyncIterableIterator<
      [string, FileSystemDirectoryHandle | FileSystemFileHandle]
    >,
  ][] = [[targetPath, startingPoint.entries()]]

  while (asyncIters.length > 0) {
    const asyncIter = asyncIters.pop()
    if (asyncIter === undefined) break
    const [cwd, handles] = asyncIter
    for await (const current of handles) {
      await onVisit?.(cwd, current)
      visited.push([cwd, current[0]])
      if (current[1] instanceof FileSystemDirectoryHandle) {
        asyncIters.push([path.resolve(cwd, current[0]), current[1].entries()])
      }
    }
  }

  return visited
}

const stat = async (targetPath: string): Promise<IStat> => {
  const handle = await walk(targetPath)
  if (handle === undefined) return Promise.reject('ENOENT')

  if (handle instanceof FileSystemFileHandle) {
    const file = await handle.getFile()

    // Most data is fake because it simply doesn't exist in OPFS.
    return {
      dev: 0,
      ino: 0,
      mode: 0,
      nlink: 0,
      uid: 0,
      gid: 0,
      rdev: 0,
      size: file.size,
      blksize: 0,
      blocks: 0,
      atimeMs: file.lastModified,
      mtimeMs: file.lastModified,
      ctimeMs: file.lastModified,
      birthtimeMs: file.lastModified,
      atime: new Date(file.lastModified),
      mtime: new Date(file.lastModified),
      ctime: new Date(file.lastModified),
      birthtime: new Date(file.lastModified),
    }
  }

  // Otherwise it's a directory, which oddly doesn't have any info.
  // Update: lee's read the whole fs spec, and it truly lacks info.
  // Because of this, we have to store a ._meta file that holds onto it, and
  // update it as necessary. For now it will only store: creation and
  // modification time.
  const metaFilePath = path.resolve(targetPath, META_FILE)
  let obj
  try {
    const json = await readFile(metaFilePath, { encoding: 'utf-8' })
    try {
      obj = JSON.parse(json)
    } catch {
      obj = undefined
    }
  } catch (e: unknown) {
    if (e !== 'ENOENT') {
      // eslint-disable-next-line suggest-no-throw/suggest-no-throw
      throw e
    }
  }

  if (!isMetaFileDirectoryData(obj)) {
    obj = createDirectoryMetadata()
    await writeDirectoryMetadata(metaFilePath, obj)
  }

  return {
    dev: 0,
    ino: 0,
    nlink: 0,
    mode: fsZdsConstants.S_IFDIR,
    uid: 0,
    gid: 0,
    rdev: 0,
    size: 0,
    blksize: 0,
    blocks: 0,
    atimeMs: 0,
    mtimeMs: obj.mtimeMs,
    ctimeMs: 0,
    birthtimeMs: 0,
    atime: new Date(),
    mtime: new Date(obj.mtimeMs),
    ctime: new Date(),
    birthtime: new Date(),
  }
}

const readdir = async (path: string) => {
  const dir = await walk(path)
  if (dir === undefined) return []
  if (!(dir instanceof FileSystemDirectoryHandle)) return []
  let entries = []
  for await (const [name] of dir.entries()) {
    // Adapter-owned timestamps are not project contents. Rebuilding a directory
    // changes them, so exposing them also makes content-based redo unstable.
    if (name !== META_FILE) entries.push(name)
  }
  return entries
}

type ReadFileOptions = undefined | 'utf8' | { encoding?: 'utf-8' }
type ReadFileReturn<T> = T extends 'utf8' | { encoding: 'utf-8' }
  ? string
  : Uint8Array<ArrayBuffer>

const readFile = async <T extends ReadFileOptions>(
  targetPath: string,
  options?: T
): Promise<ReadFileReturn<T>> => {
  // Sync access handles exclude writable streams too. Use the existing writer
  // lock so metadata reads cannot race a write through Window.createWritable.
  const read = () => readFileViaWorker(targetPath)
  const data = navigator.locks
    ? await navigator.locks.request(
        `zds-opfs-write:${path.resolve(targetPath)}`,
        read
      )
    : await read()
  return (
    options === 'utf8' || options?.encoding === 'utf-8'
      ? new TextDecoder().decode(data)
      : data
  ) as ReadFileReturn<T>
}

const mkdir = async (targetPath: string, options?: { recursive: boolean }) => {
  const parts = targetPath.split(path.sep)

  if (options?.recursive === true) {
    let current = navigator.storage.getDirectory()
    for (const part of parts) {
      // Indicative we're at /
      if (part === '') continue
      current = (await current).getDirectoryHandle(part, { create: true })
    }
    return undefined
  }

  // If not recursive, try to walk to the parent first, then create.
  const parent = parts.slice(0, -1).join(path.sep)
  const handle = await walk(parent)
  if (handle === undefined) return Promise.reject('ENOENT')
  if (handle instanceof FileSystemFileHandle) return Promise.reject('EISFILE')
  await handle.getDirectoryHandle(parts.slice(-1)[0], { create: true })
  return undefined
}

const rm = async (targetPath: string, options?: { recursive: boolean }) => {
  const dirName = path.dirname(targetPath)
  const baseName = path.basename(targetPath)
  const handle = await walk(dirName)
  if (handle === undefined) return Promise.reject('ENOENT')
  if (handle instanceof FileSystemFileHandle) return
  let isFile = false
  try {
    await handle.getFileHandle(baseName)
    isFile = true
  } catch (e: unknown) {
    console.log(e)
  }
  return handle.removeEntry(baseName, {
    recursive: (options?.recursive ?? false) && !isFile,
  })
}

const writeFile = async (
  targetPath: string,
  data: Uint8Array<ArrayBuffer>,
  options?: { flag?: 'w' | 'wx' }
) => {
  const write = () => writeFileUnlocked(targetPath, data, options)
  if (navigator.locks) {
    // All writers share the lock so checking for existence and creating a file
    // is exclusive across tabs, including when a normal write races creation.
    return navigator.locks.request(
      `zds-opfs-write:${path.resolve(targetPath)}`,
      write
    )
  }
  if (options?.flag === 'wx') {
    return Promise.reject(
      new Error('Exclusive OPFS file creation requires Web Locks')
    )
  }
  return write()
}

const writeFileUnlocked = async (
  targetPath: string,
  data: Uint8Array<ArrayBuffer>,
  options?: { flag?: 'w' | 'wx' }
) => {
  const parts = targetPath.split(path.sep)
  const parent = parts.slice(0, -1).join(path.sep)
  const handle = await walk(parent)
  if (handle === undefined) return Promise.reject('ENOENT')
  if (handle instanceof FileSystemFileHandle) return Promise.reject('EISFILE')
  if (options?.flag === 'wx') {
    let exists = false
    try {
      await handle.getFileHandle(parts.slice(-1)[0])
      exists = true
    } catch (error: unknown) {
      if (!(error instanceof DOMException) || error.name !== 'NotFoundError') {
        return Promise.reject(error)
      }
    }
    if (exists) return Promise.reject('EEXIST')
  }
  const fileHandle = await handle.getFileHandle(parts.slice(-1)[0], {
    create: true,
  })
  const writableMethod = (
    fileHandle as FileSystemFileHandle & {
      createWritable?: () => Promise<{
        write: (data: Uint8Array<ArrayBuffer>) => Promise<void>
        close: () => Promise<void>
      }>
    }
  ).createWritable

  if (typeof writableMethod === 'function') {
    const writer = await writableMethod.call(fileHandle)
    await writer.write(data)
    await writer.close()
  } else {
    void reportClientError({
      code: 'opfs_missing_create_writable',
      dedupeKey: 'opfs_missing_create_writable',
      errorName: 'MissingBrowserFeature',
      message:
        'FileSystemFileHandle.createWritable is unavailable for OPFS writes; using the worker fallback.',
      extra: {
        fileExtension: path.extname(targetPath),
        hasCreateWritable: false,
        hasWorkerFallback: true,
      },
    })

    try {
      await writeFileViaWorker(targetPath, data)
    } catch (error: unknown) {
      if (error === 'OPFS_WRITE_UNSUPPORTED') {
        void reportClientError({
          code: 'opfs_write_unsupported',
          dedupeKey: 'opfs_write_unsupported',
          errorName: 'MissingBrowserFeature',
          message:
            'OPFS writes are unsupported because both createWritable and worker write fallbacks are unavailable.',
          extra: {
            fileExtension: path.extname(targetPath),
            hasCreateWritable: false,
            hasWorkerFallback: false,
          },
        })
      }

      return Promise.reject(error)
    }
  }

  // Update parent directory's metadata, since OPFS doesn't support tracking it.
  // Yep, each writeFile is recursively called, so each writeFile is actually
  // 2 now due to this deficiency.
  // UNLESS ITS THE META_FILE ITSELF, THEN WE SKIP.

  if (targetPath.includes(META_FILE)) return undefined

  await writeFile(
    path.resolve(targetPath, '..', META_FILE),
    new TextEncoder().encode(JSON.stringify(createDirectoryMetadata()))
  )

  return undefined
}

const getPath: IZooDesignStudioFS['getPath'] = async (type) => {
  return path.sep + type
}

// In OPFS the system always has read-write permissions.
const access = async (_path: string, _bitflags: number): Promise<undefined> => {
  return undefined
}

const isSameEntry = async (
  source: string,
  destination: string
): Promise<boolean> => {
  const [left, right] = await Promise.all([walk(source), walk(destination)])
  if (!left || !right) return Promise.reject('ENOENT')
  if (await left.isSameEntry(right)) return true
  if (left.kind !== right.kind) return false

  // WebKit compares handle path strings, so aliases on macOS can compare false.
  // OPFS has no links: two successful lookups in the same directory identify
  // one entry when its listing contains exactly one matching folded name.
  const sourceParent = path.dirname(source)
  const destinationParent = path.dirname(destination)
  if (sourceParent === source || destinationParent === destination) return false
  const key = conservativePathLockKey(path.basename(source))
  if (key !== conservativePathLockKey(path.basename(destination))) return false
  if (!(await isSameEntry(sourceParent, destinationParent))) return false
  const parent = await walk(sourceParent)
  if (!(parent instanceof FileSystemDirectoryHandle)) return false
  let matches = 0
  for await (const [name] of parent.entries()) {
    if (conservativePathLockKey(name) === key) matches++
  }
  return matches === 1
}

// A writable stream publishes its buffered bytes on close. The worker fallback
// truncates the live file first, so it cannot safely publish a replacement.
async function publishStagedFile(
  source: string,
  destination: string
): Promise<undefined> {
  const bytes = await readFile(source, undefined)
  const publish = async () => {
    const parent = await walk(path.dirname(destination))
    if (!parent) return Promise.reject('ENOENT')
    if (!(parent instanceof FileSystemDirectoryHandle))
      return Promise.reject('ENOTDIR')
    const existing = await walk(destination)
    if (existing instanceof FileSystemDirectoryHandle)
      return Promise.reject('EISDIR')
    const name = path.basename(destination)
    const file =
      existing ?? (await parent.getFileHandle(name, { create: true }))
    let stream: FileSystemWritableFileStream | undefined
    try {
      stream = await file.createWritable()
      await stream.write(bytes)
      await stream.close()
    } catch (error) {
      await stream?.abort().catch(() => {})
      // getFileHandle creates an empty entry before the first write.
      if (!existing) await parent.removeEntry(name).catch(() => {})
      return Promise.reject(error)
    }
  }
  if (navigator.locks) {
    await navigator.locks.request(
      `zds-opfs-write:${path.resolve(destination)}`,
      publish
    )
  } else {
    await publish()
  }
  // The destination is live. Reporting failure now could make the caller
  // roll back files that the new contents already reference.
  await rm(source).catch((error) =>
    console.warn('Could not remove staged OPFS file', error)
  )
  return undefined
}

const rename = async (
  sourcePath: string,
  targetPath: string,
  options?: { overwrite: true }
): Promise<undefined> => {
  const handle = await walk(sourcePath)
  if (handle === undefined) return Promise.reject('ENOENT')
  if (path.resolve(sourcePath) === path.resolve(targetPath)) return

  const move = (
    handle as typeof handle & {
      move?: (parent: FileSystemDirectoryHandle, name: string) => Promise<void>
    }
  ).move
  if (move) {
    const parent = await walk(path.dirname(targetPath))
    if (!parent) return Promise.reject('ENOENT')
    if (!(parent instanceof FileSystemDirectoryHandle))
      return Promise.reject('ENOTDIR')
    await move.call(handle, parent, path.basename(targetPath))
    return
  }
  const target = await walk(targetPath)
  if (target && (await isSameEntry(sourcePath, targetPath)))
    return Promise.reject('ENOTSUP')

  if (options?.overwrite) {
    if (!(handle instanceof FileSystemFileHandle))
      return Promise.reject('EISDIR')
    // Check support before creating a first-install destination.
    if (target instanceof FileSystemDirectoryHandle)
      return Promise.reject('EISDIR')
    if (typeof (target ?? handle).createWritable !== 'function')
      return Promise.reject('ENOTSUP')
    return publishStagedFile(sourcePath, targetPath)
  }

  if (handle instanceof FileSystemFileHandle) {
    await cp(sourcePath, targetPath)
    await rm(sourcePath)
  } else {
    await mkdir(targetPath)
    await cp(sourcePath, targetPath, { recursive: true })
    await rm(sourcePath, { recursive: true })
  }
  return undefined
}

// OPFS takes a very minimal approach to its API surface via primitives.
// cp is not a primitive, since you can implement `cp` with `read` and `write`.
// https://chromestatus.com/feature/5640802622504960
const cp: IZooDesignStudioFS['cp'] = async (
  sourcePath,
  targetPath,
  options
) => {
  const handleSource = await walk(sourcePath)
  if (handleSource === undefined) return Promise.reject('ENOENT')

  if (handleSource instanceof FileSystemFileHandle) {
    if (options?.force === false && (await walk(targetPath)) !== undefined) {
      return undefined
    }
    const data = await readFile(sourcePath)

    if (typeof data === 'string') {
      await writeFile(targetPath, new TextEncoder().encode(data))
    } else {
      await writeFile(targetPath, Uint8Array.from(data))
    }
  } else {
    if (options?.recursive !== true) return Promise.reject('EISDIR')
    await scan(sourcePath, async (cwd, handle) => {
      const relativePathToSourcePath = path.relative(sourcePath, cwd)
      const absolutePath = path.resolve(
        targetPath,
        relativePathToSourcePath,
        handle[0]
      )
      if (handle[1] instanceof FileSystemDirectoryHandle) {
        await mkdir(absolutePath)
      } else {
        if (
          options.force === false &&
          (await walk(absolutePath)) !== undefined
        ) {
          return
        }
        const sourceFile = await handle[1].getFile()
        const data = await sourceFile.arrayBuffer()
        await writeFile(absolutePath, new Uint8Array(data))
      }
    })
  }
  return undefined
}

const impl: IZooDesignStudioFS = {
  resolve: path.resolve.bind(path),
  join: path.join.bind(path),
  relative: path.relative.bind(path),
  extname: path.extname.bind(path),
  sep: path.sep,
  basename: path.basename.bind(path),
  dirname: path.dirname.bind(path),
  getPath,
  access,
  cp,
  readFile,
  rename,
  writeFile,
  readdir,
  stat,
  isSameEntry,
  mkdir,
  rm,
  detach: async () => {
    if (!opfsWorker) return
    opfsWorker.terminate()
    opfsWorker = null
    for (const pending of pendingWorkerRequests.values()) {
      pending.reject('OPFS worker detached')
    }
    pendingWorkerRequests.clear()
  },
  attach: async () => {},
}

export default {
  impl,
}
