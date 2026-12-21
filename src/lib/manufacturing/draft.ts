import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { isErr } from '@src/lib/trap'
import {
  type Catalog,
  completeAddress,
  lineForPart,
  type Order,
  type Outcome,
} from './api'
import type { Part } from './part'

export const specKeys = ['material', 'finish', 'quantity', 'notes'] as const
export type PartFields = Readonly<Record<(typeof specKeys)[number], string>>
export const emptySpecs: PartFields = {
  material: '',
  finish: '',
  quantity: '1',
  notes: '',
}

// Keep incomplete input with its model until review parses it into an order line.
export interface DraftPart extends Part {
  specs: PartFields
}
export type DeliveryField =
  | 'revision'
  | 'recipient'
  | 'phone'
  | 'company'
  | 'street1'
  | 'street2'
  | 'city'
  | 'state'
  | 'zip'
  | 'expedited'

export interface PartSpecs {
  fields: PartFields
  pdfs: readonly string[]
}

// New requests follow saved file paths until submit. Revisions keep their pins.
// Keep one quote in memory for this signed-in account across project changes.
export interface FactoryDraft {
  opening?: OpenProjectSession
  parts?: DraftPart[]
  // Only Add part promotes a selection into the order.
  candidate?: DraftPart
  // All panes edit one submission. Keep row changes separate until Save part.
  editing?: { part: DraftPart; specs: PartSpecs }
  shipping?: boolean
  // Retain only the identity needed for safe post-submit navigation.
  copiedFrom?: { tabId: string; signal: AbortSignal }
  copyUncertain?: boolean
  picking?: number
  jobId?: string
  jobVersionId?: string
  projectRoot?: string
  order?: Order
  receipt?: Extract<Outcome, { kind: 'submitted' }>
  delivery?: Partial<Record<DeliveryField, string>>
}

export function hasSubmissionChanges(draft: FactoryDraft) {
  return (
    !draft.receipt &&
    !!(
      draft.parts?.length ||
      draft.jobId ||
      draft.order ||
      draft.candidate?.drawings?.length ||
      (draft.candidate &&
        specKeys.some(
          (key) => draft.candidate?.specs[key] !== emptySpecs[key]
        )) ||
      Object.keys(draft.delivery ?? {}).length
    )
  )
}

export function defaultRevision(catalog: Catalog) {
  return (
    catalog.addresses.find((item) => item.is_default_shipping)?.revision_id ??
    ''
  )
}

export function reviewOrder(
  draft: FactoryDraft,
  catalog: Catalog
): Order | Error {
  const { jobId, parts = [] } = draft
  if (!parts.length) return new Error('Add a part before reviewing your job.')
  const field = (key: DeliveryField) => draft.delivery?.[key]?.trim() ?? ''
  const revision = draft.delivery?.revision ?? defaultRevision(catalog)
  const delivery = jobId
    ? undefined
    : revision
      ? catalog.addresses.find((item) => item.revision_id === revision)
      : {
          contact: {
            recipient: field('recipient'),
            phone: field('phone'),
            company: field('company'),
          },
          postal: {
            street1: field('street1'),
            street2: field('street2'),
            city: field('city'),
            state: field('state').toUpperCase(),
            zip: field('zip'),
            country: 'US',
          },
        }
  if (!jobId && (!delivery || !completeAddress(delivery)))
    return new Error('Enter the delivery address, recipient and phone number.')
  const lines = []
  for (const part of parts) {
    const line = lineForPart(part, catalog)
    if (isErr(line)) return new Error(part.entry + ': ' + line.message)
    lines.push(line)
  }
  return { lines, jobId, delivery, expedited: field('expedited') === 'on' }
}

// Resolving saved files replaces the Part objects. Carry the reviewed specifications
// onto those exact versions so editing and submitting refer to the same models.
export function reviewedDraft(draft: FactoryDraft, order: Order) {
  const lines = order.lines.map((line) => {
    const { material, finish, quantity, notes } = line
    return {
      ...line,
      part: {
        ...line.part,
        specs: {
          material,
          finish,
          quantity: String(quantity),
          notes: notes ?? '',
        },
      },
    }
  })
  return {
    ...draft,
    parts: lines.map((line) => line.part),
    projectRoot: lines[0]?.part.project.root,
    order: { ...order, lines },
  }
}
