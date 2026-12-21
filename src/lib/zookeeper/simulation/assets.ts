import { REGEXP_UUIDV4 } from '@src/lib/constants'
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
  read: (limit?: number) => Promise<Uint8Array>
}
export type SavedRun = {
  directory: string
  job: string
  time?: number
  report: Asset
  assets: Asset[]
}

// Read only analysis/<job> (legacy) and analysis/run-<time>-<uuid>/<job>.
// The directory, not the solver ID, distinguishes separate saves of a job.
export function savedRuns(
  opening: OpenProjectSession,
  operations: FileOperationsRegistryService
): SavedRun[] {
  if (opening.signal.aborted) return []
  const folders = opening.project.value.contents.children.find(
    (e) => e.name === 'analysis' && e.metadata?.type !== 'symlink'
  )?.children
  const runs: SavedRun[] = []
  function add(job: FileEntry, directory: string, time?: number) {
    if (
      !REGEXP_UUIDV4.test(job.name) ||
      !job.children ||
      job.metadata?.type === 'symlink'
    )
      return
    const assets = folderAssets(opening, operations, directory, job)
    const report = assets.find((a) => a.name === 'report.md')
    if (!report) return
    const meta = job.children.find((e) => e.name === 'report.md')?.metadata
    runs.push({
      directory,
      job: job.name,
      assets,
      report,
      time: time ?? meta?.created ?? meta?.modified ?? undefined,
    })
  }
  for (const folder of folders ?? []) {
    if (folder.metadata?.type === 'symlink' || !folder.children) continue
    const path = 'analysis/' + folder.name
    if (REGEXP_UUIDV4.test(folder.name)) add(folder, path)
    else if (folder.name.startsWith('run-')) {
      for (const child of folder.children) {
        const directory = path + '/' + child.name
        if (runJob(directory))
          add(child, directory, Number(folder.name.slice(4, 17)))
      }
    }
  }
  return runs.sort((a, b) => (b.time ?? 0) - (a.time ?? 0))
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
  return node ? folderAssets(opening, operations, directory, node) : []
}

function folderAssets(
  opening: OpenProjectSession,
  operations: FileOperationsRegistryService,
  directory: string,
  node: FileEntry
) {
  const root = opening.project.peek().contents
  const files =
    node.children?.filter(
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
      async read(limit = Infinity) {
        const path = fsZds.join(root.path, directory, name)
        const maxBytes =
          (name === 'fields.vtu'
            ? 64
            : name === 'summary.json' || name === 'report.md'
              ? 2
              : 32) *
          1024 *
          1024
        return readResultFile(
          opening,
          operations,
          path,
          Math.min(maxBytes, limit)
        )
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
