import { signal } from '@preact/signals-core'
import { isArray } from '@src/lib/utils'

export interface SavedFile {
  path: string
  project_version_id: string
}

export interface FactoryPart extends SavedFile {
  material: string
  finish: string
  quantity: number
  notes?: string
  supporting_files?: readonly SavedFile[]
}

export interface FactoryJob {
  id: string
  status: string
}

export interface SubmittedFactoryJob extends FactoryJob {
  parts: readonly FactoryPart[]
}

export type FactoryWriteResult =
  | { ok: true; job: FactoryJob }
  | { ok: false; message: string; uncertain: boolean }

export interface FactoryDelivery {
  shipping_address_revision_id: string
  is_expedited: boolean
}

export interface FactoryDraft {
  parts: readonly FactoryPart[]
  target?: SubmittedFactoryJob
  delivery: FactoryDelivery
  stage: 'edit' | 'review' | 'receipt'
  destinationId?: string
  localCopy?: 'unconfirmed' | { id: string; version: string }
  receipt?: FactoryJob
}

export function emptyDraft(): FactoryDraft {
  return {
    parts: [],
    delivery: { shipping_address_revision_id: '', is_expedited: false },
    stage: 'edit',
  }
}

export function isFactoryPartFile(path: string) {
  return /\.kcl$/i.test(path)
}

export function replacePartSource(
  parts: readonly FactoryPart[],
  partPath: string,
  source: SavedFile
): readonly FactoryPart[] {
  return parts.map((part) =>
    part.path === partPath ? { ...part, ...source } : part
  )
}

export function validateParts(
  parts: readonly FactoryPart[]
): string | undefined {
  if (!parts.length) return 'Add at least one part.'
  if (new Set(parts.map((part) => part.path)).size !== parts.length)
    return 'Choose each model path only once.'
  for (const part of parts) {
    if (!part.project_version_id || !isFactoryPartFile(part.path))
      return 'Choose a KCL model from a saved version for each part.'
    if (!part.material || !part.finish)
      return 'Choose a material and finish for each part.'
    if (!Number.isSafeInteger(part.quantity) || part.quantity < 1)
      return 'Enter a positive whole-number quantity for each part.'
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : undefined
}

function isSavedFile(value: unknown): value is SavedFile {
  const file = record(value)
  return (
    typeof file?.path === 'string' &&
    typeof file.project_version_id === 'string'
  )
}

function isPart(value: unknown): value is FactoryPart {
  const part = record(value)
  return (
    part !== undefined &&
    isSavedFile(part) &&
    typeof part.material === 'string' &&
    typeof part.finish === 'string' &&
    typeof part.quantity === 'number' &&
    (part.notes == null || typeof part.notes === 'string') &&
    (part.supporting_files === undefined ||
      (isArray(part.supporting_files) &&
        part.supporting_files.every(isSavedFile)))
  )
}

export function parseFactoryJob(value: unknown): FactoryJob | undefined {
  const job = record(value)
  if (typeof job?.id === 'string' && typeof job.status === 'string')
    return { id: job.id, status: job.status }
}

export function parseSubmittedJob(
  value: unknown,
  projectId: string,
  jobId: string
): SubmittedFactoryJob | Error {
  const detail = record(value)
  const job = parseFactoryJob(detail?.job)
  const version = record(detail?.current_version)
  const parts = record(version?.submitted_inputs)?.parts
  if (detail?.project_id !== projectId || job?.id !== jobId)
    return new Error('That job does not belong to this saved project.')
  if (!isArray(parts) || !parts.length || !parts.every(isPart))
    return new Error('Submitted parts are unavailable for this job.')
  return { ...job, parts }
}

export function createFactoryForm() {
  return {
    draft: signal(emptyDraft()),
    busy: signal(false),
    problem: signal(''),
    uncertain: signal(false),
  }
}

export type FactoryForm = ReturnType<typeof createFactoryForm>
