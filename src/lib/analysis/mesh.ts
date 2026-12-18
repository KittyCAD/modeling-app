import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { Services } from '@src/lib/analysis/AnalysisArea'
import { assertProjectPathWithoutSymlinks } from '@src/lib/fileSystem/projectPath'
import { getRelativePathIfContained, toWebSafePath } from '@src/lib/paths'
import { listProjectFileEntries } from '@src/lib/projectSession/listProjectFileEntries'

export const structuralFields = ['von_mises', 'displacement'] as const
export const flowFields = ['pressure', 'velocity'] as const
export type StructuralField = (typeof structuralFields)[number]
export type FlowField = (typeof flowFields)[number]

export const fields = {
  von_mises: { label: 'Stress', title: 'von Mises stress', unit: 'MPa' },
  displacement: {
    label: 'Displacement',
    title: 'Total displacement',
    unit: 'mm',
  },
  pressure: { label: 'Pressure', title: 'Pressure', unit: 'Pa' },
  velocity: { label: 'Velocity', title: 'Velocity', unit: 'm/s' },
}
export type Field = keyof typeof fields
export function isFlowField(field: Field): field is FlowField {
  return field === 'pressure' || field === 'velocity'
}
export type MeshSettings = {
  field?: StructuralField
  flowField?: FlowField
  wireframe: boolean
}
export type MeshControls = {
  settings: MeshSettings
  onSettingsChange: (settings: MeshSettings) => void
}
export type Range = { min: number; max: number }
export type Ranges = Partial<Record<Field, Range>>
// The structural exporter uses ten discrete Viridis intervals over the full volume.
export const palette = [
  '#440154',
  '#482878',
  '#3e4989',
  '#31688e',
  '#26828e',
  '#1f9e89',
  '#35b779',
  '#6ece58',
  '#b5de2b',
  '#fde725',
]
export function displayValue(value: number) {
  return Number(value.toPrecision(4)).toString()
}

export function readRanges(text: string, job: string) {
  const ranges: Ranges = {}
  const data = JSON.parse(text)
  if (data?.job_id !== job) return
  for (const field of [...structuralFields, ...flowFields]) {
    const range = data.report?.[field]
    if (
      range?.units === fields[field].unit &&
      Number.isFinite(range.min) &&
      Number.isFinite(range.max) &&
      range.min <= range.max
    ) {
      ranges[field] = { min: range.min, max: range.max }
    }
  }
  return ranges
}

export async function resultRanges(
  opening: OpenProjectSession,
  operations: Services['operations'],
  job: string,
  signal: AbortSignal
) {
  if (!operations) return
  const root = opening.project.peek().contents
  const cases = root.children.find((file) => file.name === 'zoo-sim')?.children
  if (!cases) return
  for (const file of listProjectFileEntries(cases)) {
    if (signal.aborted || opening.signal.aborted) return
    if (file.name !== 'summary.json') continue
    const relative = getRelativePathIfContained(root.path, file.path)
    if (!relative || !toWebSafePath(relative).endsWith('/results/summary.json'))
      continue
    try {
      await assertProjectPathWithoutSymlinks(operations, root.path, file.path)
      const ranges = readRanges(await opening.files.read(relative), job)
      if (ranges) return ranges
    } catch {
      // An unavailable summary should never prevent viewing the colored surfaces.
    }
  }
}
