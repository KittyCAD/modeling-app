import type { MlCopilotFile } from '@kittycad/lib'
import type { FileEntry } from '@src/lib/project'
import {
  type Exchange,
  getZookeeperAttachmentKey,
  type ZookeeperAttachmentFetchState,
} from '@src/lib/zookeeper/zookeeperManagerMachine'

const jobId = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i
const isPlot = (name: string) => /^[a-z\d_-][a-z\d._ -]*\.png$/i.test(name)

export function findReports(entries: FileEntry[]) {
  const folders = entries.find((entry) => entry.name === 'analysis')?.children
  return (folders ?? []).flatMap(({ name, children }) => {
    if (!jobId.test(name) || !children) return []
    const report = children.find((f) => f.name === 'report.md' && !f.children)
    if (!report) return []
    return [
      {
        id: name,
        report,
        plots: children.filter((f) => !f.children && isPlot(f.name)),
      },
    ]
  })
}

export type AnalysisReport = ReturnType<typeof findReports>[number]

// Only assistant deliveries carrying this solver execution's identity may supply plots.
// A replay can contain a reference instead of the original bytes.
export function deliveredPlots(
  id: string,
  exchanges: readonly Exchange[],
  fetches: Record<string, ZookeeperAttachmentFetchState>,
  brief?: string
) {
  const plots = new Map<
    string,
    {
      file: MlCopilotFile
      fetch?: ZookeeperAttachmentFetchState
      requested: boolean
    }
  >()
  // A unique brief anchors the request even when the solver runs several turns later.
  let requested = false
  for (const exchange of exchanges) {
    if (
      brief &&
      exchange.request?.type === 'user' &&
      exchange.request.additional_files?.some((file) => file.name === brief)
    )
      requested = true
    for (const response of exchange.responses) {
      if (!('files' in response)) continue
      for (const file of response.files.files) {
        if (
          file.metadata?.execution_job_id?.toLowerCase() !== id.toLowerCase() ||
          !isPlot(file.name) ||
          file.mimetype !== 'image/png'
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
        if (resolved.data.length || !plots.has(file.name)) {
          plots.set(file.name, { file: resolved, fetch, requested })
        }
      }
    }
  }
  return plots
}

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
