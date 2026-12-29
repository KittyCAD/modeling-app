import { ensureDirectory } from '@src/lib/fileSystem/ensureDirectory'
import { assertProjectPathWithoutSymlinks } from '@src/lib/fileSystem/projectPath'
import { readDroppedDirectoryEntries } from '@src/lib/fileSystem/readDroppedDirectoryEntries'
import fsZds from '@src/lib/fs-zds'
import type { ProjectStorage } from '@src/lib/projectSession/storage'
import { getVersionedCreoExtensionWithPeriod } from '@src/lib/paths'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

export type ImportProgress =
  | { stage: 'Scanning' | 'Saving' | 'Refreshing' }
  | { stage: 'Checking' | 'Reading' | 'Adding'; done: number; total: number }

type DroppedFile = {
  directory: string
  name: string
  read: () => Promise<File>
}

function isDirectory(
  entry: FileSystemEntry
): entry is FileSystemDirectoryEntry {
  return entry.isDirectory
}

function isFile(entry: FileSystemEntry): entry is FileSystemFileEntry {
  return entry.isFile
}

const readConcurrency = 16
const readAheadBytes = 16 * 1024 * 1024

// Fill each free slot immediately, but return results in drop order for collisions.
async function readFiles<T>(
  count: number,
  canWrite: () => boolean,
  read: (index: number) => Promise<T>,
  onRead: (count: number) => void
) {
  const results: (T | undefined)[] = new Array(count)
  let next = 0
  let done = 0
  async function worker() {
    while (next < count && canWrite()) {
      const index = next++
      try {
        results[index] = await read(index)
      } catch {
        results[index] = undefined
      }
      onRead(++done)
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(readConcurrency, count) }, worker)
  )
  return results
}

const validName = (name: string) =>
  name.length > 0 && name !== '.' && name !== '..' && !/[/\\]/.test(name)

export async function importDroppedFiles({
  items,
  root,
  target,
  fileOperations,
  storage,
  canWrite,
  onProgress,
}: {
  items: ArrayLike<
    Pick<DataTransferItem, 'kind' | 'webkitGetAsEntry' | 'getAsFile'>
  >
  root: string
  target: string
  fileOperations: FileOperationsRegistryService
  storage?: Pick<ProjectStorage, 'batch' | 'saveState' | 'validateImport'>
  canWrite: () => boolean
  onProgress: (progress: ImportProgress) => void
}) {
  const files: DroppedFile[] = []
  const failed: string[] = []
  const canceled = new Error(
    'Import canceled. The project is no longer writable.'
  )
  if (!canWrite()) return Promise.reject(canceled)
  // Browser drag items are only accessible during the synchronous drop event.
  const entries = Array.from(items)
    .filter((item) => item.kind === 'file')
    .map((item) => item.webkitGetAsEntry?.() ?? item.getAsFile())

  async function collect(
    entry: FileSystemEntry | File,
    directory: string
  ): Promise<void> {
    if (!validName(entry.name)) {
      failed.push(entry.name)
      return
    }
    if (entry instanceof File) {
      files.push({ directory, name: entry.name, read: async () => entry })
    } else if (isDirectory(entry)) {
      const childDir = fsZds.join(directory, entry.name)
      for await (const child of readDroppedDirectoryEntries(entry)) {
        if (!canWrite()) return
        await collect(child, childDir)
      }
    } else if (isFile(entry)) {
      files.push({
        directory,
        name: entry.name,
        read: () =>
          new Promise<File>((resolve, reject) => entry.file(resolve, reject)),
      })
    }
  }

  for (const entry of entries) {
    if (!canWrite()) return Promise.reject(canceled)
    if (!entry) {
      failed.push('dropped item')
      continue
    }
    try {
      await collect(entry, target)
    } catch {
      failed.push(entry.name)
    }
  }

  let imported = 0
  if (!canWrite()) return Promise.reject(canceled)
  if (!files.length) return { imported, failed }
  let lastProgress = 0
  let lastStage: string | undefined
  const progress = (stage: 'Checking' | 'Reading' | 'Adding', done: number) => {
    const now = performance.now()
    if (stage === lastStage && now - lastProgress < 100) return
    lastStage = stage
    lastProgress = now
    onProgress({ stage, done, total: files.length })
  }
  // Inspect sizes before reading bytes or entering the project's save queue.
  progress('Checking', 0)
  const handles = await readFiles(
    files.length,
    canWrite,
    (i) => files[i].read(),
    (count) => progress('Checking', count)
  )
  if (!canWrite()) return Promise.reject(canceled)
  const relativePath = ({ directory, name }: DroppedFile) =>
    fsZds.relative(root, fsZds.join(directory, name)).replaceAll('\\', '/')
  const error = storage?.validateImport?.(
    handles.flatMap((file, index) =>
      file
        ? [{ relativePath: relativePath(files[index]), size: file.size }]
        : []
    )
  )
  if (error) return Promise.reject(error)
  const write = async (operations: FileOperationsRegistryService) => {
    const directories = new Set<string>()
    for (let start = 0; start < files.length; ) {
      if (!canWrite()) return Promise.reject(canceled)
      // Bound the bytes held while waiting for earlier files, even for large assets.
      let end = start
      let size = 0
      do {
        size += handles[end++]?.size ?? 0
      } while (
        end < files.length &&
        size + (handles[end]?.size ?? 0) <= readAheadBytes
      )

      progress('Reading', start)
      const buffers = await readFiles(
        end - start,
        canWrite,
        async (i) => handles[start + i]?.arrayBuffer(),
        (count) => progress('Reading', start + count)
      )
      for (const [index, buffer] of buffers.entries()) {
        if (!canWrite()) return Promise.reject(canceled)
        progress('Adding', start + index)
        const { name, directory } = files[start + index]
        if (!buffer) {
          failed.push(relativePath(files[start + index]))
          continue
        }
        try {
          if (!directories.has(directory)) {
            await assertProjectPathWithoutSymlinks(operations, root, directory)
            if (!canWrite()) return Promise.reject(canceled)
            if (directory !== root) await ensureDirectory(operations, directory)
            directories.add(directory)
          }
          if (!canWrite()) return Promise.reject(canceled)
          const extension =
            getVersionedCreoExtensionWithPeriod(name) ?? fsZds.extname(name)
          const stem = fsZds.basename(name, extension)
          await operations.createUniqueFile(
            directory,
            { stem, extension, numberedStem: stem.replace(/-\d+$/, '') },
            new Uint8Array(buffer)
          )
          imported++
        } catch {
          failed.push(relativePath(files[start + index]))
        }
      }
      start = end
    }
    if (!canWrite()) return Promise.reject(canceled)
    if (imported && storage?.saveState) onProgress({ stage: 'Saving' })
  }
  if (storage) await storage.batch(root, write, { stageUntilSaved: true })
  else await write(fileOperations)
  return { imported, failed }
}
