import type { Signal } from '@preact/signals-core'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { isErr } from '@src/lib/trap'
import {
  type Catalog,
  completeAddress,
  lineForPart,
  type Order,
  type Outcome,
} from '@src/lib/manufacturing/api'
import {
  type Part,
  type Drawing,
  sameProject,
  selectionError,
} from '@src/lib/manufacturing/part'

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
export type FactoryDraft = Readonly<{
  opening?: OpenProjectSession
  parts?: readonly DraftPart[]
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
  delivery?: Readonly<Partial<Record<DeliveryField, string>>>
}>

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

// A replacement model inherits the requested specifications. A drawing from
// a different model or revision needs an explicit decision before submission.
export function selectModel(
  draft: FactoryDraft,
  selected: Part,
  opening?: OpenProjectSession,
  projectRoot?: string
): FactoryDraft | Error {
  const parts = draft.parts?.slice() ?? []
  if (
    draft.jobId &&
    (!selected.project?.id || selected.project.id !== parts[0]?.project.id)
  )
    return new Error('Choose a saved KCL model from the submitted project.')
  const index = draft.picking ?? 0
  const before = parts[index]
  const next = { ...selected, specs: before?.specs ?? emptySpecs }
  if (
    before?.drawings?.length &&
    sameProject(before.project, selected.project)
  ) {
    const changed =
      before.entry !== selected.entry ||
      before.project.version !== selected.project.version
    next.drawings = before.drawings.map((d) => ({
      ...d,
      pending: changed || d.pending,
    }))
  }
  parts.splice(index, 1, next)
  const issue = selectionError(parts, draft.jobId ? 'revision' : 'submission')
  if (issue) return new Error(issue)
  return {
    ...draft,
    opening,
    parts,
    projectRoot: projectRoot ?? draft.projectRoot,
    picking: undefined,
  }
}

// Each pane edits the snapshot it rendered. Ignore late reads and events
// after another pane replaced the draft or began a submission.
export function draftActions(
  state: Signal<FactoryDraft>,
  available: () => boolean
) {
  function current(draft: FactoryDraft) {
    return available() && state.peek() === draft
  }
  function update(draft: FactoryDraft, changes: Partial<FactoryDraft>) {
    if (current(draft) && !draft.copyUncertain)
      state.value = { ...draft, ...changes }
  }
  return {
    discard(draft: FactoryDraft) {
      if (current(draft)) state.value = {}
    },
    confirmCopyMissing(draft: FactoryDraft) {
      if (current(draft) && draft.copyUncertain)
        state.value = { ...draft, copyUncertain: false, order: undefined }
    },
    startRevision(
      draft: FactoryDraft,
      jobId: string,
      jobVersionId: string,
      parts: DraftPart[]
    ) {
      if (current(draft) && !draft.copyUncertain)
        state.value = { jobId, jobVersionId, parts }
    },
    pickModel(draft: FactoryDraft, index?: number) {
      update(draft, { picking: index })
    },
    selectModel(
      draft: FactoryDraft,
      part: Part,
      opening?: OpenProjectSession,
      root?: string
    ) {
      if (!current(draft) || draft.copyUncertain) return
      const next = selectModel(draft, part, opening, root)
      if (isErr(next)) return next
      state.value = next
    },
    chooseCandidate(
      draft: FactoryDraft,
      part: Part,
      opening?: OpenProjectSession
    ) {
      update(draft, {
        opening,
        candidate: { ...part, specs: emptySpecs },
        projectRoot: part.project.root,
      })
    },
    clearCandidate(draft: FactoryDraft) {
      update(draft, {
        opening: draft.parts?.length ? draft.opening : undefined,
        candidate: undefined,
        projectRoot: draft.parts?.[0]?.project.root,
      })
    },
    editPart(draft: FactoryDraft, editing?: FactoryDraft['editing']) {
      update(draft, { editing })
    },
    changeSpecs(draft: FactoryDraft, specs: PartSpecs) {
      if (draft.editing) update(draft, { editing: { ...draft.editing, specs } })
      else if (draft.candidate)
        update(draft, {
          candidate: {
            ...draft.candidate,
            specs: specs.fields,
            drawings: specs.pdfs.map((path) => ({ path })),
          },
        })
    },
    savePart(draft: FactoryDraft, part: DraftPart) {
      const { parts = [], editing } = draft
      update(draft, {
        parts: editing
          ? parts.map((item) => (item === editing.part ? part : item))
          : [...parts, part],
        candidate: editing ? draft.candidate : undefined,
        editing: undefined,
        projectRoot: part.project.root,
        order: undefined,
      })
    },
    removePart(draft: FactoryDraft, part: DraftPart) {
      const parts = draft.parts?.filter((item) => item !== part) ?? []
      update(draft, {
        parts,
        order: undefined,
        opening: parts.length || draft.candidate ? draft.opening : undefined,
        projectRoot: parts[0]?.project.root ?? draft.candidate?.project.root,
        editing: draft.editing?.part === part ? undefined : draft.editing,
      })
    },
    revisePart(
      draft: FactoryDraft,
      part: DraftPart,
      change: { specs: PartFields } | { drawings: Drawing[] | undefined }
    ) {
      if (draft.jobId)
        update(draft, {
          parts: draft.parts?.map((item) =>
            item === part ? { ...part, ...change } : item
          ),
          order: undefined,
        })
    },
    showDetails(draft: FactoryDraft, shipping: boolean) {
      if (shipping && (!draft.parts?.length || draft.candidate)) return
      update(draft, { editing: undefined, order: undefined, shipping })
    },
    setDelivery(draft: FactoryDraft, name: DeliveryField, value: string) {
      update(draft, { delivery: { ...draft.delivery, [name]: value } })
    },
  }
}
