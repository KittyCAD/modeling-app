import type { FactoryCustomerJobDetail } from '@kittycad/lib'
import type { Signal } from '@preact/signals-core'
import {
  type Catalog,
  completeAddress,
  type Delivery,
  type ConfiguredPart,
  type Order,
  type Outcome,
  type Specifications,
} from '@src/lib/manufacturing/api'
import {
  type Drawing,
  isProjectPdf,
  MultipleSolidsError,
  type Part,
  parseSelection,
  sameProject,
  stepExtension,
} from '@src/lib/manufacturing/part'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { isErr } from '@src/lib/trap'
import { validate } from 'uuid'
import isEqual from 'react-fast-compare'

const specKeys = ['material', 'finish', 'quantity', 'notes'] as const
export type PartFields = Readonly<Record<(typeof specKeys)[number], string>>
export const emptySpecs: PartFields = {
  material: '',
  finish: '',
  quantity: '1',
  notes: '',
}

// Candidates and historical revisions can have incomplete fields. Adding
// a model to a new quote commits the parsed values, including numeric quantity.
export interface DraftPart extends Part {
  dependencies?: readonly string[]
  // Follow an explicit replacement through further edits in this revision.
  replaces?: string
  specs: PartFields | Specifications
}
export function partFields({ specs }: DraftPart): PartFields {
  return { ...specs, quantity: String(specs.quantity) }
}

export function availablePDFs(part?: Part) {
  return part?.project.pdfs.filter(isProjectPdf) ?? []
}

export function partSpecs(part: DraftPart): PartSpecs {
  const available = availablePDFs(part)
  return {
    fields: partFields(part),
    pdfs: (part.drawings ?? [])
      .filter((d) => !d.pending && available.includes(d.path))
      .map((d) => d.path),
  }
}

export function hasStaleDrawing(part: Part) {
  return part.drawings?.some(
    (d) => d.pending || !part.project.pdfs.includes(d.path)
  )
}

function isConfigured(part: DraftPart): part is ConfiguredPart {
  return typeof part.specs.quantity === 'number'
}

export function notesRequirement({
  material,
  finish,
}: Pick<PartFields, 'material' | 'finish'>) {
  const other = /^other\b/i
  const custom = [
    other.test(material) && 'material',
    other.test(finish) && 'finish',
  ]
    .filter(Boolean)
    .join(' and ')
  if (!custom) return ''
  return `Describe the custom ${custom} in the part notes. Blank spaces don't count toward a description.`
}

export function configure(
  part: DraftPart,
  catalog: Catalog
): ConfiguredPart | Error {
  const { material, finish, notes, quantity: input } = part.specs
  if (
    !catalog.materials.includes(material) ||
    !catalog.finishes.includes(finish)
  )
    return new Error(
      'Select a material and finish from the Zoo Manufacturing catalog.'
    )
  const requirement = notesRequirement(part.specs)
  if (requirement && !notes.trim()) return new Error(requirement)
  // Only the editor and historical inputs supply strings. Saved rows
  // already carry parsed specifications, but the catalog can change.
  const quantity = Number(input)
  if (!Number.isSafeInteger(quantity) || quantity < 1)
    return new Error('Quantity must be a positive whole number.')
  if (isConfigured(part)) return part
  return { ...part, specs: { material, finish, quantity, notes: notes.trim() } }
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
  | 'saveAddress'
  | 'expedited'

export interface PartSpecs {
  fields: PartFields
  pdfs: readonly string[]
}

export function hasPartEdits(draft: FactoryDraft) {
  if (draft.picking !== undefined) return true
  const edit = draft.editing
  if (!edit) return false
  const { part, model } = edit
  return (
    hasEdits(partSpecs(model), partSpecs(part)) ||
    (!!draft.jobId &&
      (model.entry !== part.entry ||
        model.project.version !== part.project.version ||
        !isEqual(model.drawings, part.drawings)))
  )
}

function hasEdits(specs: PartSpecs, saved: PartSpecs) {
  return (
    specKeys.some((key) => specs.fields[key] !== saved.fields[key]) ||
    specs.pdfs.length !== saved.pdfs.length ||
    specs.pdfs.some((path) => !saved.pdfs.includes(path))
  )
}

export type PendingPart = {
  id: string
  entry?: string
  reading?: AbortSignal
  issue?: string | Error
  part?: DraftPart
  // Keep the user's inputs, never the previous model, while checking a replacement.
  retained?: Pick<DraftPart, 'specs' | 'drawings'>
}

// A pending card occupies its final slot from insertion through analysis.
// Completing it replaces that slot, even if another card finishes first.
type PartCard = PendingPart | DraftPart

export function isPending(card: PartCard): card is PendingPart {
  return 'id' in card
}

export function pendingPartsOf(draft: FactoryDraft) {
  const cards: readonly PartCard[] = draft.parts ?? []
  return cards.filter(isPending)
}

function stalePart() {
  return new Error('The quote changed in another pane. Try again.')
}

function unfinishedPart() {
  return new Error('Finish or cancel this part before choosing another model.')
}

// A multi-solid file was read successfully. Keep it selected, but never
// confuse its reserved path with an analyzed part that can be committed.
export function pendingEntry(card: PendingPart) {
  if (
    !card.issue ||
    card.retained ||
    card.part?.modelWarning ||
    card.issue instanceof MultipleSolidsError ||
    (card.entry && stepExtension.test(card.entry))
  )
    return card.entry
}

function reserved(draft: FactoryDraft, entry: string, id?: string) {
  return (
    pendingPartsOf(draft).some(
      (card) => card.id !== id && pendingEntry(card) === entry
    ) ||
    (id !== undefined &&
      (partsOf(draft).some((part) => part.entry === entry) ||
        draft.editing?.model.entry === entry))
  )
}

function validateAddition(draft: FactoryDraft, part: Part, id: string) {
  if (reserved(draft, part.entry, id))
    return new Error('Choose each model only once.')
  // An incomplete drawing selection on a sibling card must not block this one.
  if (
    pendingPartsOf(draft).some(
      (card) =>
        card.id !== id &&
        card.part &&
        !sameProject(card.part.project, part.project)
    )
  )
    return new Error('Choose a model from the same project.')
  return parseSelection(
    [part, ...partsOf(draft)],
    draft.jobId ? 'revision' : 'draft'
  )
}

function withSpecs(
  model: DraftPart,
  specs: PartSpecs,
  revising: boolean
): DraftPart {
  return {
    ...model,
    specs: specs.fields,
    drawings: revising ? model.drawings : specs.pdfs.map((path) => ({ path })),
  }
}

function configuredCard(card: PendingPart, catalog: Catalog) {
  if (card.reading) return new Error('Wait for part analysis to finish.')
  if (!card.part || card.issue) return new Error('Choose a saved model.')
  if (hasStaleDrawing(card.part))
    return new Error('Choose a supporting PDF from this project.')
  return configure(card.part, catalog)
}

export function pendingPartError(card: PendingPart, catalog: Catalog) {
  const result = configuredCard(card, catalog)
  if (isErr(result)) return result
}

type Revision = { jobId: string; jobVersionId: string }
type Request = Revision | { jobId?: never; jobVersionId?: never }
type Editable = {
  reviewedDelivery?: Delivery
  parts?: readonly PartCard[]
  editing?: { part: DraftPart; model: DraftPart }
  picking?: true
  shipping?: false
  order?: never
  receipt?: never
}

type Committed = {
  reviewedDelivery?: never
  editing?: never
  picking?: never
}

type Shipping = Committed & {
  shipping: true
  parts: readonly [DraftPart, ...DraftPart[]]
  order?: never
  receipt?: never
}

// During review the order owns the parts, including any acknowledged cloud versions.
type Review = Committed & {
  rejection?: Error
  shipping?: never
  order: ReviewedOrder
  parts?: never
  receipt?: never
}
export type SubmissionOutcome = Outcome & {
  detail?: Promise<FactoryCustomerJobDetail | undefined>
}

type Receipt = Committed & {
  shipping?: never
  parts: readonly DraftPart[]
  receipt: Extract<SubmissionOutcome, { kind: 'submitted' }>
  order?: never
}

export type FactoryDraft = Readonly<
  Request & {
    submittedParts?: readonly DraftPart[]
    opening?: OpenProjectSession
    copiedFrom?: { tabId: string; signal: AbortSignal }
    copyUncertain?: boolean
    delivery?: Readonly<Partial<Record<DeliveryField, string>>>
    createdDelivery?: Delivery
  } & (Editable | Shipping | Review | Receipt)
>

export function partsOf(draft: FactoryDraft): readonly DraftPart[] {
  const cards: readonly PartCard[] = draft.order?.parts ?? draft.parts ?? []
  const complete = (card: PartCard): card is DraftPart => !isPending(card)
  return cards.every(complete) ? cards : cards.filter(complete)
}

// Parse the submitted inputs at the jobs boundary. A retired catalog option
// is still editable, but a missing version cannot identify a model to revise.
export function revisionFor(detail: FactoryCustomerJobDetail) {
  const { project_id: projectId, current_version: version, job } = detail
  const selected = version?.submitted_inputs?.parts
  if (
    !projectId ||
    !validate(projectId) ||
    !selected ||
    !version?.id ||
    job.current_version_id !== version.id ||
    !['new', 'quoting', 'waiting_on_customer'].includes(job.status)
  )
    return
  const parts = parseSelection(
    selected.map(
      (item): DraftPart => ({
        specs: {
          material: item.material ?? '',
          finish: item.finish ?? '',
          quantity: String(item.quantity ?? ''),
          notes: item.notes ?? '',
        },
        entry: item.path,
        dependencies: item.dependencies,
        source: 'Job ' + job.id,
        files: [],
        project: {
          id: projectId,
          version: item.project_version_id,
          root: '',
          pdfs: [],
        },
        drawings: item.supporting_files?.map((d) => ({
          path: d.path,
          version: d.project_version_id,
        })),
      })
    ),
    'revision'
  )
  if (isErr(parts)) return
  return {
    jobId: job.id,
    jobVersionId: version.id,
    parts,
    submittedParts: parts,
  }
}

// Compare what gets submitted, ignoring the source label and available PDFs.
export function sameRevisionParts(
  submitted: readonly DraftPart[],
  proposed: readonly DraftPart[]
) {
  function inputs(part: DraftPart) {
    return {
      version: part.project.version,
      ...part.specs,
      quantity: Number(part.specs.quantity),
      notes: part.specs.notes.trim(),
      drawings: (part.drawings ?? [])
        .map(({ path, version }) => JSON.stringify([path, version]))
        .sort(),
    }
  }
  const byPath = (parts: readonly DraftPart[]) =>
    Object.fromEntries(parts.map((part) => [part.entry, inputs(part)]))
  return isEqual(byPath(submitted), byPath(proposed))
}

export function pendingDrawings(parts: readonly Part[]) {
  return parts.some((part) => part.drawings?.some((d) => d.pending))
}

function selectedParts(draft: FactoryDraft) {
  if (draft.shipping) return draft.parts
  if (draft.parts?.some(isPending))
    return new Error('Finish or cancel each part before continuing.')
  const parts = parseSelection(
    partsOf(draft),
    draft.jobId ? 'revision' : 'draft'
  )
  if (isErr(parts)) return parts
  if (draft.jobId ? pendingDrawings(parts) : parts.some(hasStaleDrawing))
    return new Error(
      'Edit the part and choose PDFs from its saved version before continuing.'
    )
  return parts
}

function hasCandidateEdits(part: DraftPart) {
  return (
    !!part.drawings?.length ||
    specKeys.some((key) => part.specs[key] !== emptySpecs[key])
  )
}

export function hasSubmissionChanges(draft: FactoryDraft) {
  return (
    !draft.receipt &&
    !!(
      partsOf(draft).length ||
      draft.jobId ||
      draft.order ||
      pendingPartsOf(draft).some(
        (card) => card.retained || (card.part && hasCandidateEdits(card.part))
      ) ||
      Object.keys(draft.delivery ?? {}).length
    )
  )
}

export function defaultRevision(catalog: Catalog) {
  return (
    catalog.addresses.find((item) => item.is_default_shipping)?.revision_id ??
    catalog.addresses[0]?.revision_id ??
    ''
  )
}

// A previously selected card can be archived while Review is unmounted.
// Don't silently replace it with the new default or hide manual entry.
export function shippingRevision(draft: FactoryDraft, catalog: Catalog) {
  const selected = draft.delivery?.revision
  if (selected === undefined) return defaultRevision(catalog)
  return catalog.addresses.some((item) => item.revision_id === selected)
    ? selected
    : ''
}

type ReviewedParts = Pick<Order, 'helpers' | 'expedited' | 'reviewWarnings'> & {
  parts: [ConfiguredPart, ...ConfiguredPart[]]
}
export type NewOrder = ReviewedParts & { jobId?: never; delivery: Delivery }
export type ReviewedOrder =
  | NewOrder
  | (ReviewedParts & Revision & { delivery?: never })

export function reviewOrder(
  draft: FactoryDraft,
  catalog: Catalog
): ReviewedOrder | Error {
  const { jobId } = draft
  if (hasPartEdits(draft))
    return new Error('Finish editing your part before reviewing your job.')
  const parts = selectedParts(draft)
  if (isErr(parts)) return parts
  const configuredParts: ConfiguredPart[] = []
  for (const part of parts) {
    const configured = configure(part, catalog)
    if (isErr(configured))
      return new Error(part.entry + ': ' + configured.message)
    configuredParts.push(configured)
  }
  const [first, ...rest] = configuredParts
  if (jobId)
    return {
      jobId,
      jobVersionId: draft.jobVersionId,
      parts: [first, ...rest],
      expedited: false,
    }
  const field = (key: DeliveryField) => draft.delivery?.[key]?.trim() ?? ''
  const revision = shippingRevision(draft, catalog)
  const delivery: Delivery | undefined = revision
    ? catalog.addresses.find((item) => item.revision_id === revision)
    : {
        saveAddress: field('saveAddress') === 'on',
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
  if (!delivery || !completeAddress(delivery))
    return new Error('Enter the delivery address, recipient and phone number.')
  const created = draft.createdDelivery
  const reuse =
    !revision &&
    created?.revision_id &&
    created.saveAddress === delivery.saveAddress &&
    isEqual(created.contact, delivery.contact) &&
    isEqual(created.postal, delivery.postal)
  return {
    parts: [first, ...rest],
    delivery: reuse ? created : delivery,
    expedited: field('expedited') === 'on',
  }
}

export function canReturnToReview(draft: FactoryDraft, catalog: Catalog) {
  const verified = draft.reviewedDelivery
  if (!verified || !completeAddress(verified)) return false
  const revision = draft.delivery?.revision
  return (
    !revision ||
    catalog.addresses.some(
      (item) =>
        item.revision_id === revision && revision === verified.revision_id
    )
  )
}

export function reviewedDraft(draft: FactoryDraft, order: ReviewedOrder) {
  const { opening, copiedFrom, delivery } = draft
  const request: Request =
    order.jobId !== undefined
      ? { jobId: order.jobId, jobVersionId: order.jobVersionId }
      : {}
  return {
    ...request,
    submittedParts: draft.submittedParts,
    opening,
    copiedFrom,
    // Pin an implicit default too. A later catalog refresh may change it.
    delivery:
      draft.shipping && order.delivery
        ? {
            ...delivery,
            revision:
              delivery?.revision === ''
                ? ''
                : (order.delivery.revision_id ?? ''),
          }
        : delivery,
    order,
  }
}

// Sibling reads replace the draft but preserve the active edit.
export function currentModelEdit(
  current: FactoryDraft,
  started: FactoryDraft
): boolean {
  return (
    started.editing !== undefined &&
    current.editing === started.editing &&
    current.picking === started.picking &&
    current.jobId === started.jobId &&
    current.jobVersionId === started.jobVersionId &&
    current.submittedParts === started.submittedParts &&
    current.parts?.includes(started.editing.part) === true
  )
}

// A replacement model inherits the requested specifications. A drawing from
// a different model or revision needs an explicit decision before submission.
export function selectModel(
  draft: FactoryDraft,
  selected: Part,
  opening?: OpenProjectSession
): FactoryDraft | Error {
  if (draft.order || draft.receipt || draft.shipping)
    return new Error('Return to editing to choose another model.')
  const parts = partsOf(draft).slice()
  if (
    draft.jobId &&
    (!selected.project?.id || selected.project.id !== parts[0]?.project.id)
  )
    return new Error('Choose a saved model from the submitted project.')
  if (reserved(draft, selected.entry))
    return new Error('Choose each model only once.')
  const edit = draft.editing
  const index = edit ? parts.indexOf(edit.part) : 0
  if (edit && edit.part !== parts[index])
    return new Error('The quote changed in another pane. Try again.')
  const before = edit?.model ?? parts[index]
  const next: DraftPart = { ...selected, specs: before?.specs ?? emptySpecs }
  const original = before?.replaces ?? before?.entry
  if (
    edit &&
    original &&
    original !== selected.entry &&
    draft.submittedParts?.some((part) => part.entry === original) &&
    !parts.some((part) => part !== edit.part && part.replaces === original)
  ) {
    next.replaces = original
  }
  if (
    before?.drawings?.length &&
    sameProject(before.project, selected.project)
  ) {
    const changed =
      before.entry !== selected.entry ||
      before.project.version !== selected.project.version
    next.drawings = before.drawings.map((d) =>
      changed && d.version ? { ...d, pending: true } : d
    )
  }
  parts.splice(index, 1, next)
  const selection = parseSelection(
    parts,
    draft.jobId ? 'revision' : 'submission'
  )
  if (isErr(selection)) return selection
  if (edit)
    return {
      ...draft,
      opening: opening ?? draft.opening,
      editing: { ...edit, model: next },
      picking: undefined,
    }
  return {
    ...draft,
    opening,
    parts: before
      ? draft.parts?.map((card) => (card === before ? next : card))
      : [...(draft.parts ?? []), ...selection],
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
  function update(
    draft: FactoryDraft,
    changes: Partial<Editable> & Pick<FactoryDraft, 'opening'>
  ) {
    if (
      current(draft) &&
      !draft.copyUncertain &&
      !draft.receipt &&
      !draft.shipping &&
      !draft.order
    )
      state.value = { ...draft, ...changes }
  }
  function pendingCard(draft: FactoryDraft, id: string) {
    if (!current(draft) || draft.copyUncertain) return
    return pendingPartsOf(draft).find((item) => item.id === id)
  }
  function replaceCard(
    draft: FactoryDraft,
    card: PendingPart,
    opening?: OpenProjectSession
  ) {
    update(draft, {
      opening: draft.opening ?? opening,
      parts: draft.parts?.map((item) =>
        isPending(item) && item.id === card.id ? card : item
      ),
    })
  }

  function edit(draft: FactoryDraft, shipping: boolean, catalog?: Catalog) {
    if (!current(draft) || draft.receipt) return
    if (hasPartEdits(draft))
      return new Error('Save or cancel your part changes before continuing.')
    const editable: FactoryDraft = {
      ...draft,
      copyUncertain: undefined,
      order: undefined,
      parts: draft.order?.parts ?? draft.parts,
      reviewedDelivery: draft.order?.delivery,
      // A rejected job may already have saved the manually entered address.
      createdDelivery:
        draft.delivery?.revision === '' && draft.order?.delivery?.revision_id
          ? draft.order.delivery
          : draft.createdDelivery,
      editing: undefined,
      shipping: false,
    }
    if (shipping && !draft.jobId) {
      if (
        catalog &&
        draft.reviewedDelivery &&
        canReturnToReview(draft, catalog)
      ) {
        const result = reviewOrder(editable, catalog)
        if (isErr(result)) return result
        if (result.jobId === undefined)
          state.value = reviewedDraft(draft, {
            ...result,
            delivery: draft.reviewedDelivery,
          })
        return
      }
      const parts = selectedParts(editable)
      if (isErr(parts)) return parts
      state.value = {
        ...editable,
        shipping: true,
        reviewedDelivery: undefined,
        delivery: draft.reviewedDelivery
          ? { ...draft.delivery, revision: '' }
          : draft.delivery,
        editing: undefined,
        parts,
        picking: undefined,
      }
    } else state.value = editable
  }
  return {
    discard(draft: FactoryDraft) {
      if (current(draft)) state.value = {}
    },
    confirmCopyMissing(draft: FactoryDraft) {
      if (draft.copyUncertain) edit(draft, true)
    },
    startRevision(
      draft: FactoryDraft,
      revision: NonNullable<ReturnType<typeof revisionFor>>
    ) {
      if (current(draft) && !draft.copyUncertain) state.value = revision
    },
    pickModel(draft: FactoryDraft, picking: boolean) {
      update(draft, { picking: picking || undefined })
    },
    selectModel(draft: FactoryDraft, part: Part, opening?: OpenProjectSession) {
      if (!current(draft) || draft.copyUncertain) return
      const next = selectModel(draft, part, opening)
      if (isErr(next)) return next
      state.value = next
    },
    addPendingPart(draft: FactoryDraft, opening?: OpenProjectSession) {
      const cards = draft.parts ?? []
      if (
        !current(draft) ||
        draft.shipping ||
        draft.order ||
        draft.receipt ||
        draft.copyUncertain ||
        cards.length >= 100
      )
        return
      const id = crypto.randomUUID()
      update(draft, {
        opening: draft.opening ?? opening,
        parts: [...cards, { id }],
      })
      return id
    },
    cancelPendingPart(draft: FactoryDraft, id: string) {
      const card = pendingCard(draft, id)
      if (!card) return
      const parts = draft.parts?.filter((item) => item !== card)
      update(draft, {
        parts,
        opening: parts?.length ? draft.opening : undefined,
      })
    },
    clearPendingSelection(draft: FactoryDraft, id: string) {
      const card = pendingCard(draft, id)
      if (!card) return stalePart()
      if (card.retained || (card.part && hasCandidateEdits(card.part)))
        return unfinishedPart()
      replaceCard(draft, { id })
    },
    startPartRead(
      draft: FactoryDraft,
      id: string,
      entry: string,
      reading: AbortSignal,
      opening?: OpenProjectSession
    ) {
      const card = pendingCard(draft, id)
      if (
        !card ||
        reading.aborted ||
        opening?.signal.aborted ||
        (opening && draft.opening && opening !== draft.opening)
      )
        return stalePart()
      if (reserved(draft, entry, id))
        return new Error('Choose each model only once.')
      // Retry the pinned revision model. A retry must never move its drawings
      // or specifications to another project save.
      if (draft.jobId && card.part?.modelWarning && entry === card.part.entry) {
        replaceCard(draft, { ...card, reading }, opening)
        return
      }
      let retained = card.retained
      if (card.part && hasCandidateEdits(card.part)) {
        if (draft.jobId) return unfinishedPart()
        retained = { specs: card.part.specs, drawings: card.part.drawings }
      }
      replaceCard(draft, { id, entry, reading, retained }, opening)
    },
    finishPartRead(
      id: string,
      reading: AbortSignal,
      result?: Part | Error | string
    ) {
      // Another card may have changed while this one was being analyzed.
      const draft = state.peek()
      const card = pendingPartsOf(draft).find((item) => item.id === id)
      if (card?.reading !== reading) return
      if (reading.aborted || !result || !available()) {
        // Unmount can interrupt a read during a credential refresh, while edits
        // are blocked. Release only that read; never accept its result.
        if (draft.parts && !draft.shipping && !draft.receipt)
          state.value = {
            ...draft,
            parts: draft.parts.map((item) =>
              item === card
                ? card.part
                  ? { ...card, reading: undefined }
                  : { id, retained: card.retained }
                : item
            ),
          }
        return
      }
      const { entry, retained } = card
      if (typeof result === 'string' || isErr(result)) {
        replaceCard(draft, { ...card, reading: undefined, issue: result })
        return
      }
      const opening = draft.opening
      const project = opening?.project.peek()
      if (
        result.entry !== entry ||
        (card.part && card.part.project.version !== result.project.version) ||
        opening?.signal.aborted ||
        (project &&
          !sameProject(result.project, {
            root: project.contents.path,
            id: project.storage?.projectId,
          }))
      ) {
        replaceCard(draft, { ...card, reading: undefined, issue: stalePart() })
        return
      }
      const checked = validateAddition(draft, result, id)
      replaceCard(
        draft,
        isErr(checked)
          ? { ...card, reading: undefined, issue: checked }
          : {
              id,
              entry,
              part: card.part
                ? { ...card.part, modelWarning: result.modelWarning }
                : { ...result, specs: emptySpecs, ...retained },
            }
      )
    },
    changePendingSpecs(draft: FactoryDraft, id: string, specs: PartSpecs) {
      const card = pendingCard(draft, id)
      if (card?.part)
        replaceCard(draft, {
          ...card,
          part: withSpecs(card.part, specs, !!draft.jobId),
        })
    },
    changePendingDrawings(
      draft: FactoryDraft,
      id: string,
      drawings: Drawing[]
    ) {
      const card = pendingCard(draft, id)
      if (draft.jobId && card?.part)
        replaceCard(draft, { ...card, part: { ...card.part, drawings } })
    },
    commitPendingPart(draft: FactoryDraft, id: string, catalog: Catalog) {
      const card = pendingCard(draft, id)
      if (!card) return stalePart()
      const part = configuredCard(card, catalog)
      if (isErr(part)) return part
      const checked = validateAddition(draft, part, id)
      if (isErr(checked)) return checked
      update(draft, {
        parts: draft.parts?.map((item) => (item === card ? part : item)),
      })
    },
    editPart(draft: FactoryDraft, part?: DraftPart) {
      update(draft, {
        editing: part && { part, model: part },
        picking: undefined,
      })
    },
    changeSpecs(draft: FactoryDraft, specs: PartSpecs) {
      const editing = draft.editing
      if (editing)
        update(draft, {
          editing: {
            ...editing,
            model: withSpecs(editing.model, specs, !!draft.jobId),
          },
        })
    },
    savePart(draft: FactoryDraft, catalog: Catalog) {
      const { parts = [], editing } = draft
      if (
        !current(draft) ||
        !editing ||
        draft.picking !== undefined ||
        !parts.includes(editing.part)
      )
        return stalePart()
      const model = editing.model
      let drawings = model.drawings
      if (draft.jobId) {
        if (drawings?.some((d) => d.pending))
          return new Error(
            'Keep, replace or remove each drawing before updating this part.'
          )
      } else {
        const pdfs = partSpecs(model).pdfs
        drawings = availablePDFs(model)
          .filter((path) => pdfs.includes(path))
          .map((path) => ({ path }))
      }
      const part = configure({ ...model, drawings }, catalog)
      if (isErr(part)) return part
      update(draft, {
        parts: parts.map((item) => (item === editing.part ? part : item)),
        editing: undefined,
      })
    },
    removePart(draft: FactoryDraft, part: DraftPart) {
      if (
        draft.jobId &&
        (partsOf(draft).length === 1 || draft.picking !== undefined)
      )
        return
      if (!draft.parts?.includes(part)) return
      const parts = draft.parts.filter((item) => item !== part)
      update(draft, {
        parts,
        opening: parts.length ? draft.opening : undefined,
        editing: draft.editing?.part === part ? undefined : draft.editing,
      })
    },
    revisePart(
      draft: FactoryDraft,
      part: DraftPart,
      change: { specs: PartFields } | { drawings: Drawing[] | undefined }
    ) {
      if (!draft.jobId) return
      if (draft.editing?.model === part)
        update(draft, {
          editing: { ...draft.editing, model: { ...part, ...change } },
        })
      else
        update(draft, {
          parts: draft.parts?.map((item) =>
            item === part ? { ...part, ...change } : item
          ),
        })
    },
    showDetails(draft: FactoryDraft, shipping: boolean, catalog?: Catalog) {
      if (!draft.copyUncertain) return edit(draft, shipping, catalog)
    },
    setDelivery(draft: FactoryDraft, name: DeliveryField, value: string) {
      if (current(draft) && draft.shipping && !draft.copyUncertain)
        state.value = {
          ...draft,
          delivery: { ...draft.delivery, [name]: value },
        }
    },
  }
}
