import type { MlCopilotFile } from '@kittycad/lib'
import { fields } from '@src/lib/analysis/mesh'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import { assertProjectPathWithoutSymlinks } from '@src/lib/fileSystem/projectPath'
import type { FileEntry } from '@src/lib/project'
import {
  type Exchange,
  getZookeeperAttachmentKey,
  type ZookeeperAttachmentFetchState,
} from '@src/lib/zookeeper/zookeeperManagerMachine'

const jobId = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i
const isPlot = (name: string) => /^[a-z\d_-][a-z\d._ -]*\.png$/i.test(name)

const meshNames = new Set([
  ...Object.keys(fields).map((field) => field + '.obj'),
  'fields.vtu',
])
const stored = (file: FileEntry) =>
  !file.children && file.metadata?.type !== 'symlink'

const runFolder = /^run-(\d{13})-([a-f\d-]{36})$/i

export function savedRunId(path: string) {
  const match = /^analysis\/(run-[^/]+)\/([^/]+)\/report\.md$/.exec(path)
  if (!match) {
    return
  }
  const run = runFolder.exec(match[1])
  if (run && jobId.test(run[2]) && jobId.test(match[2])) {
    return match[1] + '/' + match[2]
  }
}

// The request owns its directory. The solver ID only identifies the returned files.
// Older projects use the solver ID directly below analysis/.
export function findReports(entries: FileEntry[]) {
  const folders = entries.find((entry) => entry.name === 'analysis')?.children
  const reports: AnalysisReport[] = []
  function add(folder: FileEntry, run?: string, time?: number) {
    const { name, children } = folder
    if (!jobId.test(name) || !children) return
    const report = children.find((f) => f.name === 'report.md' && stored(f))
    if (!report) return
    reports.push({
      id: run ? run + '/' + name : name,
      job: name,
      run,
      time: time ?? report.metadata?.created ?? 0,
      report,
      plots: children.filter((f) => stored(f) && isPlot(f.name)),
      assets: children.filter(
        (f) => stored(f) && (meshNames.has(f.name) || f.name === 'summary.json')
      ),
    })
  }
  for (const folder of folders ?? []) {
    const match = runFolder.exec(folder.name)
    if (match && jobId.test(match[2])) {
      for (const job of folder.children ?? [])
        add(job, folder.name, Number(match[1]))
    } else {
      add(folder)
    }
  }
  return reports
    .reverse()
    .sort((a, b) => Number(!!b.run) - Number(!!a.run) || b.time - a.time)
}

export interface AnalysisReport {
  id: string
  job: string
  run?: string
  time: number
  report: FileEntry
  plots: FileEntry[]
  assets: FileEntry[]
}

export function projectReports(
  opening: OpenProjectSession,
  operations: FileOperationsRegistryService,
  entries: FileEntry[],
  revision = 0
) {
  return findReports(entries).map((item) => {
    // Share an in-flight read without retaining the contents of every historical run.
    let pending: Promise<string> | undefined
    function read() {
      pending ??= assertProjectPathWithoutSymlinks(
        operations,
        opening.project.peek().contents.path,
        item.report.path
      )
        .then(() => opening.files.read('analysis/' + item.id + '/report.md'))
        .finally(() => {
          pending = undefined
        })
      return pending
    }
    async function readAsset(name: string) {
      const file = item.assets.find((entry) => entry.name === name)
      if (!file) {
        return Promise.reject(new Error('Missing analysis asset.'))
      }
      const limit = name === 'fields.vtu' ? 64 * 1024 * 1024 : 32 * 1024 * 1024
      await assertProjectPathWithoutSymlinks(
        operations,
        opening.project.peek().contents.path,
        file.path
      )
      const stat = await operations.stat(file.path, { followSymlinks: false })
      if (stat.kind !== 'file' || stat.size > limit) {
        return Promise.reject(new Error('Invalid or oversized analysis asset.'))
      }
      opening.signal.throwIfAborted()
      return opening.files.readBytes('analysis/' + item.id + '/' + name)
    }
    return { ...item, read, readAsset, revision }
  })
}
export type ProjectReport = ReturnType<typeof projectReports>[number]

// Only assistant deliveries carrying this solver execution's identity may supply plots or meshes.
// A replay can contain a reference instead of the original bytes.
export function deliveredResults(
  id: string,
  exchanges: readonly Exchange[],
  fetches: Record<string, ZookeeperAttachmentFetchState>
) {
  const files = new Map<
    string,
    {
      file: MlCopilotFile
      fetch?: ZookeeperAttachmentFetchState
    }
  >()
  for (const exchange of exchanges) {
    for (const response of exchange.responses) {
      if (!('files' in response)) continue
      for (const file of response.files.files) {
        if (
          file.metadata?.execution_job_id?.toLowerCase() !== id.toLowerCase() ||
          (!(isPlot(file.name) && file.mimetype === 'image/png') &&
            !meshNames.has(file.name))
        )
          continue
        const ref = file.attachment_ref
        const fetch = ref && fetches[getZookeeperAttachmentKey(ref)]
        const resolved = fetch?.status === 'loaded' ? fetch.file : file
        if (
          resolved.name !== file.name ||
          resolved.mimetype !== file.mimetype ||
          (resolved.metadata?.execution_job_id &&
            resolved.metadata.execution_job_id !==
              file.metadata.execution_job_id)
        )
          continue
        if (resolved.data.length || !files.has(file.name)) {
          files.set(file.name, { file: resolved, fetch })
        }
      }
    }
  }
  return {
    plots: new Map([...files].filter(([name]) => isPlot(name))),
    meshes: new Map([...files].filter(([name]) => !isPlot(name))),
  }
}

export type MeshFiles = ReturnType<typeof deliveredResults>['meshes']

// Only standalone, local PNG references may load images. Keep the report's
// order, then append any remaining solver plots once.
export function reportPlots(markdown: string, available: Iterable<string>) {
  const plots = new Map<string, string>()
  for (const match of markdown.matchAll(
    /^[ \t]*!\[([^\]\r\n]*)\]\(([^)\r\n]+)\)[ \t]*\r?$/gm
  )) {
    const [, caption, name] = match
    if (isPlot(name) && !plots.has(name)) plots.set(name, caption || name)
  }
  for (const name of available) {
    if (isPlot(name) && !plots.has(name)) plots.set(name, name)
  }
  return Array.from(plots, ([name, caption]) => ({ name, caption }))
}
