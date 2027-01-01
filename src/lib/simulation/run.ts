import type { MlCopilotFile, MlCopilotServerMessage } from '@kittycad/lib'
import { parseZookeeperActivity } from '@src/lib/zookeeper/next/activityMessages'
import { isRecord } from '@src/lib/utils'
import { REGEXP_UUIDV4 } from '@src/lib/constants'

export function runJob(directory: string) {
  const match = /^analysis\/run-\d{13}-([\da-f-]{36})\/([\da-f-]{36})$/.exec(
    directory
  )
  if (match && REGEXP_UUIDV4.test(match[1]) && REGEXP_UUIDV4.test(match[2]))
    return match[2]
}

export function isPlot(path: string) {
  return (
    path.length <= 128 &&
    /^[a-z\d_-][a-z\d._ -]*\.png$/i.test(path) &&
    !/^(?:con|prn|nul|aux|com[1-9]|lpt[1-9]) *\./i.test(path)
  )
}

export const fields = {
  velocity: { label: 'Velocity', unit: 'm/s' },
  pressure: { label: 'Pressure', unit: 'Pa' },
  von_mises: { label: 'von Mises stress', unit: 'MPa' },
  displacement: { label: 'Displacement', unit: 'mm' },
}
export type Field = keyof typeof fields
export const fieldNames = Object.keys(fields) as Field[]
export function isSurface(name: string) {
  return name.endsWith('.obj') && isField(name.slice(0, -4))
}
export const isField = (name: string): name is Field =>
  Object.hasOwn(fields, name)
export function isResultFile(name: string) {
  return (
    name === 'report.md' ||
    name === 'summary.json' ||
    name === 'fields.vtu' ||
    isPlot(name) ||
    isSurface(name)
  )
}

export function isSavedResult(path: string) {
  if (!path.startsWith('analysis/')) return false
  const slash = path.lastIndexOf('/')
  const directory = path.slice(0, slash)
  return (
    isResultFile(path.slice(slash + 1)) &&
    (!!runJob(directory) ||
      REGEXP_UUIDV4.test(directory.slice('analysis/'.length)))
  )
}

export type Run = { job: string; directory?: string; files: MlCopilotFile[] }

// A repeated export may restore a missing attachment reference during replay.
function downloadable(file: MlCopilotFile) {
  return (
    file.attachment_ref &&
    file.metadata?.zoo_replay_error !== 'attachment_unavailable'
  )
}

// One solver job can be saved again. The verified path identifies a save,
// while the artifact metadata identifies exports even without project access.
export function simulationRuns(items: MlCopilotServerMessage[]) {
  const saved = new Map<string, string>()
  const exports = new Map<string, Map<string, MlCopilotFile>>()
  const other: MlCopilotFile[] = []
  for (const item of items) {
    const activity = parseZookeeperActivity(item)
    const path =
      activity?.kind === 'tool' &&
      activity.name === 'save_analysis' &&
      activity.status === 'completed' &&
      activity.ok === true &&
      'activity' in item &&
      isRecord(item.activity) &&
      typeof item.activity.analysis_report_path === 'string' &&
      item.activity.analysis_report_path
    if (path && path.endsWith('/report.md')) {
      const directory = path.slice(0, -'/report.md'.length)
      const job = runJob(directory)
      if (job) saved.set(directory, job)
    }
    if (!('files' in item)) continue
    for (const file of item.files.files) {
      const job = file.metadata?.execution_job_id
      const format = file.metadata?.export_format
      if (
        typeof job !== 'string' ||
        !REGEXP_UUIDV4.test(job) ||
        !file.metadata?.artifact_id ||
        !(
          (format === 'png' && isPlot(file.name)) ||
          (format === 'obj' && isSurface(file.name))
        )
      ) {
        other.push(file)
        continue
      }
      const files = exports.get(job) ?? new Map<string, MlCopilotFile>()
      const previous = files.get(file.name)
      if (
        !previous ||
        file.data.length ||
        (!previous.data.length && !downloadable(previous) && downloadable(file))
      ) {
        files.set(file.name, file)
      }
      exports.set(job, files)
    }
  }
  const runs: Run[] = []
  for (const [directory, job] of saved) {
    runs.push({
      directory,
      job,
      files: Array.from(exports.get(job)?.values() ?? []),
    })
    exports.delete(job)
  }
  for (const [job, files] of exports)
    runs.push({ job, files: [...files.values()] })
  return { runs, other }
}

export type Outlet = { name: string; fraction: number }
export function readSummary(data: unknown, job: string) {
  if (
    !isRecord(data) ||
    data.job_id !== job ||
    !isRecord(data.execution) ||
    data.execution.phase !== 'solve' ||
    data.execution.return_code !== 0 ||
    data.numerical_outcome !== 'converged' ||
    !isRecord(data.postprocessing) ||
    data.postprocessing.state !== 'succeeded' ||
    !isRecord(data.report)
  )
    return
  const report = data.report
  const peaks = fieldNames.flatMap((name) => {
    const f = report[name]
    return isRecord(f) &&
      f.units === fields[name].unit &&
      typeof f.max === 'number' &&
      Number.isFinite(f.max)
      ? [{ name, max: f.max }]
      : []
  })
  const outlets: Outlet[] = []
  if (isRecord(report.ports)) {
    for (const [name, port] of Object.entries(report.ports)) {
      if (!isRecord(port) || port.role !== 'outlet') continue
      const fraction = port.outlet_flow_fraction
      if (typeof fraction !== 'number' || !(fraction >= 0 && fraction <= 1)) {
        outlets.length = 0
        break
      }
      outlets.push({ name, fraction })
    }
  }
  const total = outlets.reduce((sum, o) => sum + o.fraction, 0)
  return {
    peaks,
    outlets: outlets.length >= 2 && Math.abs(1 - total) <= 0.005 ? outlets : [],
  }
}

export function offersUpgrade(responses: MlCopilotServerMessage[]) {
  return responses.some((item) => {
    const activity = parseZookeeperActivity(item)
    return (
      activity?.kind === 'tool' &&
      activity.name === 'show_simulation_upgrade' &&
      activity.status === 'completed' &&
      activity.ok === true
    )
  })
}
