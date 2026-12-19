import { FileOperationUnsupported } from '@src/lib/fileSystem/fileOperations'
import type { MlCopilotFile } from '@kittycad/lib'
import { assertProjectPathWithoutSymlinks } from '@src/lib/fileSystem/projectPath'
import fsZds from '@src/lib/fs-zds'
import type { FileEntry } from '@src/lib/project'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { isSurface, isPlot, runJob } from '@src/lib/zookeeper/simulation/run'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

export type Asset = {
  name: string
  size: number
  read: () => Promise<Uint8Array>
}
export function projectAssets(
  opening: OpenProjectSession,
  operations: FileOperationsRegistryService,
  directory: string
): Asset[] {
  if (!runJob(directory) || opening.signal.aborted) return []
  const root = opening.project.value.contents
  let node: FileEntry | undefined = root
  for (const name of directory.match(/[^/]+/g) ?? []) {
    node = node?.children?.find(
      (e) => e.name === name && e.metadata?.type !== 'symlink'
    )
  }
  const files =
    node?.children?.filter(
      (e) => !e.children && e.metadata?.type !== 'symlink'
    ) ?? []
  if (!files.some((e) => e.name === 'report.md')) return []
  return files
    .filter(
      ({ name }) =>
        name === 'report.md' ||
        name === 'summary.json' ||
        name === 'fields.vtu' ||
        isPlot(name) ||
        isSurface(name)
    )
    .map(({ name, metadata }) => ({
      name,
      size: metadata?.size ?? Infinity,
      async read() {
        const path = fsZds.join(root.path, directory, name)
        const maxBytes =
          (name === 'fields.vtu' ? 64 : name === 'summary.json' ? 2 : 32) *
          1024 *
          1024
        return readResultFile(opening, operations, path, maxBytes)
      },
    }))
}

export function chatAsset(file: MlCopilotFile): Asset {
  return {
    name: file.name,
    size: file.data.length,
    async read() {
      if (!file.data.length || file.data.length > 32 * 1024 * 1024)
        return Promise.reject(new Error('Attachment unavailable'))
      return Uint8Array.from(file.data)
    },
  }
}

// Desktop supports a bounded read. Browser project storage only supports
// ordinary reads, so check the size on both sides of that operation.
export async function readResultFile(
  opening: OpenProjectSession,
  operations: FileOperationsRegistryService,
  path: string,
  maxBytes: number
) {
  opening.signal.throwIfAborted()
  await assertProjectPathWithoutSymlinks(
    operations,
    opening.project.peek().contents.path,
    path
  )
  const stat = await operations.stat(path, { followSymlinks: false })
  if (stat.kind !== 'file' || stat.size > maxBytes)
    return Promise.reject(new Error('Invalid simulation asset.'))
  opening.signal.throwIfAborted()
  const data = await operations
    .readFile(path, { maxBytes })
    .catch((error: unknown) => {
      if (!(error instanceof FileOperationUnsupported))
        return Promise.reject(error)
      opening.signal.throwIfAborted()
      return operations.readFile(path)
    })
  opening.signal.throwIfAborted()
  if (data.length > maxBytes)
    return Promise.reject(new Error('Oversized simulation asset.'))
  return data
}
