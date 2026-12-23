import fc from 'fast-check'
import { signal, type Signal } from '@preact/signals-core'
import { expect, it } from 'vitest'
import {
  currentModelEdit,
  pendingPartsOf,
  draftActions,
  hasSubmissionChanges,
  type FactoryDraft,
  partsOf,
  reviewedDraft,
  reviewOrder,
  sameRevisionParts,
  selectModel,
} from '@src/lib/manufacturing/draft'
import type { Part } from '@src/lib/manufacturing/part'

const catalog = { materials: ['Aluminum'], finishes: ['Plain'], addresses: [] }
const fields = {
  material: 'Aluminum',
  finish: 'Plain',
  quantity: '3',
  notes: '  Deburr  ',
}
const plate: Part = {
  entry: 'plate.kcl',
  source: 'Assembly',
  files: [],
  project: {
    root: '/Assembly',
    id: 'assembly',
    version: 'one',
    pdfs: ['detail.pdf'],
  },
}

function addCard(state: Signal<FactoryDraft>, part: Part) {
  const actions = draftActions(state, () => true)
  const id = actions.addPendingPart(state.value)
  if (!id) throw new Error('Cannot create card')
  const read = new AbortController().signal
  expect(
    actions.startPartRead(state.value, id, part.entry, read)
  ).toBeUndefined()
  actions.finishPartRead(id, read, part)
  return id
}

it('keeps revision retries bound to the selected STEP file and its drawing across failures', () => {
  const original = { ...plate, specs: fields }
  const state = signal<FactoryDraft>({
    jobId: 'job',
    jobVersionId: 'revision',
    parts: [original],
    submittedParts: [original],
  })
  const actions = draftActions(state, () => true)
  const part: Part = {
    ...plate,
    entry: 'pin.step',
    modelWarning: { reason: 'unavailable', fingerprint: 'first' },
  }
  const id = addCard(state, part)
  const drawings = [{ path: 'detail.pdf', version: 'one' }]
  actions.changePendingSpecs(state.value, id, { fields, pdfs: [] })
  actions.changePendingDrawings(state.value, id, drawings)
  const retry = () => {
    const controller = new AbortController()
    expect(
      actions.startPartRead(state.value, id, part.entry, controller.signal)
    ).toBeUndefined()
    return controller
  }
  const interrupted = retry()
  interrupted.abort()
  actions.finishPartRead(id, interrupted.signal)
  actions.finishPartRead(id, retry().signal, new Error('Disconnected'))
  expect(
    actions.startPartRead(
      state.value,
      id,
      'other.kcl',
      new AbortController().signal
    )
  ).toBeInstanceOf(Error)
  actions.finishPartRead(id, retry().signal, {
    ...part,
    project: { ...part.project, version: 'two' },
  })
  expect(actions.commitPendingPart(state.value, id, catalog)).toBeInstanceOf(
    Error
  )
  actions.finishPartRead(id, retry().signal, part)
  expect(actions.commitPendingPart(state.value, id, catalog)).toBeUndefined()
  expect(partsOf(state.value)[1]).toMatchObject({
    entry: 'pin.step',
    project: { version: 'one' },
    drawings,
    specs: { quantity: 3, notes: 'Deburr' },
  })
})

it('preserves insertion order through shipping and review when cards finish out of order', () => {
  const state = signal<FactoryDraft>({
    delivery: {
      recipient: 'Person',
      phone: '2025550100',
      street1: 'Main',
      city: 'City',
      state: 'CA',
      zip: '90210',
    },
  })
  const actions = draftActions(state, () => true)
  const first = addCard(state, { ...plate, entry: 'z.kcl' })
  const second = addCard(state, { ...plate, entry: 'a.kcl' })
  for (const id of [second, first]) {
    actions.changePendingSpecs(state.value, id, {
      fields,
      pdfs: ['detail.pdf'],
    })
    expect(actions.commitPendingPart(state.value, id, catalog)).toBeUndefined()
  }
  expect(actions.showDetails(state.value, true)).toBeUndefined()
  expect(partsOf(state.value).map((p) => p.entry)).toEqual(['z.kcl', 'a.kcl'])
  const review = reviewOrder(state.value, catalog)
  if (review instanceof Error) throw review
  expect(review.parts.map((p) => p.entry)).toEqual(['z.kcl', 'a.kcl'])
})

it('keeps the same pending card between completed rows when earlier cards are canceled or removed', () => {
  const state = signal<FactoryDraft>({ parts: [{ ...plate, specs: fields }] })
  const actions = draftActions(state, () => true)
  const canceled = addCard(state, { ...plate, entry: 'cancel.kcl' })
  const first = addCard(state, { ...plate, entry: 'first.kcl' })
  const last = addCard(state, { ...plate, entry: 'last.kcl' })
  actions.changePendingSpecs(state.value, last, { fields, pdfs: [] })
  actions.commitPendingPart(state.value, last, catalog)
  const rows = () =>
    (state.value.parts ?? []).map((row) => ('id' in row ? row.id : row.entry))
  expect(rows()).toEqual(['plate.kcl', canceled, first, 'last.kcl'])
  actions.cancelPendingPart(state.value, canceled)
  actions.removePart(state.value, partsOf(state.value)[0])
  expect(rows()).toEqual([first, 'last.kcl'])
  actions.changePendingSpecs(state.value, first, { fields, pdfs: [] })
  actions.commitPendingPart(state.value, first, catalog)
  expect(rows()).toEqual(['first.kcl', 'last.kcl'])
})

it('keeps concurrent selections separate and ignores late completions for canceled or replaced reads', () => {
  const state = signal<FactoryDraft>({})
  const actions = draftActions(state, () => true)
  const first = actions.addPendingPart(state.value)
  const second = actions.addPendingPart(state.value)
  if (!first || !second) throw new Error('Missing pending cards')
  const a = new AbortController().signal
  const b = new AbortController().signal
  const c = new AbortController().signal
  expect(
    actions.startPartRead(state.value, first, plate.entry, a)
  ).toBeUndefined()
  expect(
    actions.startPartRead(state.value, second, plate.entry, b)
  ).toBeInstanceOf(Error)
  expect(
    actions.startPartRead(state.value, second, 'pin.kcl', b)
  ).toBeUndefined()
  actions.finishPartRead(second, b, { ...plate, entry: 'pin.kcl' })
  actions.changePendingSpecs(state.value, second, {
    fields,
    pdfs: ['detail.pdf'],
  })
  expect(hasSubmissionChanges(state.value)).toBe(true)
  expect(actions.clearPendingSelection(state.value, second)).toBeInstanceOf(
    Error
  )
  expect(
    actions.startPartRead(state.value, second, 'other.kcl', c)
  ).toBeUndefined()
  expect(hasSubmissionChanges(state.value)).toBe(true)
  expect(
    actions.commitPendingPart(state.value, second, catalog)
  ).toBeInstanceOf(Error)
  actions.finishPartRead(second, c, { ...plate, entry: 'other.kcl' })
  expect(
    actions.commitPendingPart(state.value, second, catalog)
  ).toBeUndefined()
  expect(actions.showDetails(state.value, true)).toBeInstanceOf(Error)
  expect(reviewOrder(state.value, catalog)).toBeInstanceOf(Error)
  expect(
    actions.startPartRead(state.value, first, 'shaft.kcl', c)
  ).toBeUndefined()
  actions.finishPartRead(first, a, plate)
  expect(pendingPartsOf(state.value)).toMatchObject([
    { id: first, entry: 'shaft.kcl' },
  ])
  actions.cancelPendingPart(state.value, first)
  actions.finishPartRead(first, c, { ...plate, entry: 'shaft.kcl' })
  expect(pendingPartsOf(state.value)).toHaveLength(0)
  expect(state.value.parts).toMatchObject([
    {
      entry: 'other.kcl',
      specs: { quantity: 3, notes: 'Deburr' },
      drawings: [{ path: 'detail.pdf' }],
    },
  ])
})

it('releases the interrupted read while account edits are paused', () => {
  const state = signal<FactoryDraft>({})
  let enabled = true
  const actions = draftActions(state, () => enabled)
  const id = actions.addPendingPart(state.value)
  if (!id) throw new Error('Missing pending card')
  const controller = new AbortController()
  actions.startPartRead(state.value, id, plate.entry, controller.signal)
  enabled = false
  controller.abort()
  actions.finishPartRead(id, controller.signal, plate)
  expect(pendingPartsOf(state.value)).toEqual([{ id }])
})

it('updates a revision model after a sibling read finishes without losing the sibling', () => {
  const original = { ...plate, specs: fields }
  const state = signal<FactoryDraft>({
    jobId: 'job',
    jobVersionId: 'version',
    parts: [original],
    submittedParts: [original],
  })
  const actions = draftActions(state, () => true)
  const id = actions.addPendingPart(state.value)
  if (!id) throw new Error('Missing pending card')
  const read = new AbortController().signal
  const pin = { ...plate, entry: 'pin.kcl' }
  expect(
    actions.startPartRead(state.value, id, pin.entry, read)
  ).toBeUndefined()
  actions.editPart(state.value, original)
  const started = state.value
  actions.finishPartRead(id, read, pin)
  const latest = state.value
  expect(currentModelEdit(latest, started)).toBe(true)
  const saved = { ...plate, project: { ...plate.project, version: 'two' } }
  expect(actions.selectModel(latest, saved)).toBeUndefined()
  expect(state.value.editing?.model.project.version).toBe('two')
  expect(pendingPartsOf(state.value)).toMatchObject([{ id, part: pin }])
  expect(currentModelEdit(state.value, started)).toBe(false)
})

it('rejects late model updates after picking, changing or reopening an edit, or starting another revision', () => {
  const original = { ...plate, specs: fields }
  const revision = {
    jobId: 'job',
    jobVersionId: 'version',
    parts: [original],
    submittedParts: [original],
  } as const
  const state = signal<FactoryDraft>(revision)
  const actions = draftActions(state, () => true)
  actions.editPart(state.value, original)
  const started = state.value
  actions.pickModel(state.value, true)
  expect(currentModelEdit(state.value, started)).toBe(false)
  actions.pickModel(state.value, false)
  actions.revisePart(state.value, original, {
    specs: { ...fields, quantity: '4' },
  })
  expect(currentModelEdit(state.value, started)).toBe(false)
  actions.editPart(state.value)
  expect(currentModelEdit(state.value, started)).toBe(false)
  actions.editPart(state.value, original)
  expect(currentModelEdit(state.value, started)).toBe(false)
  actions.startRevision(state.value, { ...revision, jobVersionId: 'next' })
  expect(currentModelEdit(state.value, started)).toBe(false)
})

it('keeps revision model and drawing pins while committing an additional part', () => {
  const original = { ...plate, specs: fields }
  const state = signal<FactoryDraft>({
    jobId: 'job',
    jobVersionId: 'version',
    parts: [original],
  })
  const actions = draftActions(state, () => true)
  const id = addCard(state, {
    ...plate,
    entry: 'pin.kcl',
    project: { ...plate.project, version: 'two' },
  })
  actions.changePendingDrawings(state.value, id, [
    { path: 'detail.pdf', version: 'two' },
  ])
  actions.changePendingSpecs(state.value, id, { fields, pdfs: [] })
  expect(actions.commitPendingPart(state.value, id, catalog)).toBeUndefined()
  expect(state.value.parts?.[0]).toBe(original)
  expect(reviewOrder(state.value, catalog)).toMatchObject({
    parts: [
      { project: { version: 'one' } },
      {
        project: { version: 'two' },
        drawings: [{ path: 'detail.pdf', version: 'two' }],
      },
    ],
  })
})

it.each(['material', 'finish'] as const)(
  'requires notes on the part with a custom %s, including an unchanged revision line',
  (key) => {
    const other = 'Other (please specify in notes below)'
    const options = {
      ...catalog,
      materials: ['Aluminum', other],
      finishes: ['Plain', other],
    }
    const specs = { ...fields, [key]: other, notes: '   ' }
    const state = signal<FactoryDraft>({})
    const actions = draftActions(state, () => true)
    const id = addCard(state, plate)
    actions.changePendingSpecs(state.value, id, { fields: specs, pdfs: [] })
    expect(actions.commitPendingPart(state.value, id, options)).toMatchObject({
      message: expect.stringContaining('notes'),
    })

    const revision: FactoryDraft = {
      jobId: 'job',
      jobVersionId: 'version',
      parts: [
        { ...plate, specs: { ...specs, quantity: 1 } },
        { ...plate, entry: 'pin.kcl', specs: fields },
      ],
    }
    expect(reviewOrder(revision, options)).toMatchObject({
      message: expect.stringMatching(/plate.kcl: .*notes/),
    })
    expect(
      reviewOrder(
        {
          ...revision,
          parts: [{ ...plate, specs: { ...specs, notes: 'Custom' } }],
        },
        options
      )
    ).not.toBeInstanceOf(Error)
  }
)

it('only commits valid specifications and project drawings, even without a form', () => {
  const state = signal<FactoryDraft>({})
  const actions = draftActions(state, () => true)
  const id = addCard(state, plate)
  for (const input of [
    { fields: { ...fields, quantity: '1.5' }, pdfs: [] },
    { fields, pdfs: ['absent.pdf'] },
    { fields: { ...fields, finish: 'Retired' }, pdfs: [] },
  ]) {
    actions.changePendingSpecs(state.value, id, input)
    expect(actions.commitPendingPart(state.value, id, catalog)).toBeInstanceOf(
      Error
    )
    expect(partsOf(state.value)).toHaveLength(0)
  }
  actions.changePendingSpecs(state.value, id, { fields, pdfs: ['detail.pdf'] })
  const before = state.value
  expect(actions.commitPendingPart(before, id, catalog)).toBeUndefined()
  expect(state.value.parts).toMatchObject([
    {
      specs: { quantity: 3, notes: 'Deburr' },
      drawings: [{ path: 'detail.pdf' }],
    },
  ])
  const saved = state.value
  expect(actions.commitPendingPart(before, id, catalog)).toBeInstanceOf(Error)
  const next = actions.addPendingPart(saved)
  if (!next) throw new Error('Missing pending card')
  const read = new AbortController().signal
  expect(
    actions.startPartRead(state.value, next, plate.entry, read)
  ).toBeInstanceOf(Error)
  actions.startPartRead(state.value, next, 'shaft.kcl', read)
  actions.finishPartRead(next, read, {
    ...plate,
    entry: 'shaft.kcl',
    project: { ...plate.project, id: 'other' },
  })
  expect(pendingPartsOf(state.value)[0].issue).toBeInstanceOf(Error)
  actions.cancelPendingPart(state.value, next)
  actions.showDetails(state.value, true)
  expect(reviewOrder(state.value, catalog)).toBeInstanceOf(Error)
  actions.setDelivery(state.value, 'recipient', 'User')
  actions.setDelivery(state.value, 'phone', '2025550100')
  actions.setDelivery(state.value, 'street1', 'Main')
  actions.setDelivery(state.value, 'city', 'City')
  actions.setDelivery(state.value, 'state', 'CA')
  actions.setDelivery(state.value, 'zip', '90210')
  expect(reviewOrder(state.value, { ...catalog, finishes: [] })).toMatchObject({
    message: expect.stringContaining('material and finish'),
  })
  const review = reviewOrder(state.value, catalog)
  if (review instanceof Error) throw review
  expect(review.parts[0]).toBe(saved.parts?.[0])
})

it('ignores card order but checks each model’s specs on revision', () => {
  const a = { ...plate, specs: fields }
  const b = { ...a, entry: 'pin.kcl' }
  const edited = { ...b, specs: { ...fields, quantity: '4' } }
  expect(sameRevisionParts([a, b], [b, a])).toBe(true)
  expect(sameRevisionParts([a, b], [edited, a])).toBe(false)
})

it('compares drawing pins independently of their order', () => {
  const a = { path: 'a.pdf', version: 'one' }
  const b = { path: 'b.pdf', version: 'two' }
  const part = { ...plate, specs: fields, drawings: [a, b] }
  expect(sameRevisionParts([part], [{ ...part, drawings: [b, a] }])).toBe(true)
  expect(
    sameRevisionParts(
      [part],
      [{ ...part, drawings: [b, { ...a, version: 'two' }] }]
    )
  ).toBe(false)
})

it('requires a decision on a carried drawing and retains the approved version through review and editing', () => {
  const original: FactoryDraft = {
    jobId: 'job',
    jobVersionId: 'version',
    parts: [
      {
        ...plate,
        specs: fields,
        drawings: [{ path: 'detail.pdf', version: 'one' }],
      },
    ],
  }
  const changed = selectModel(original, {
    ...plate,
    project: { ...plate.project, version: 'two' },
  })
  if (changed instanceof Error) throw changed
  const state = signal<FactoryDraft>(changed)
  const actions = draftActions(state, () => true)
  expect(reviewOrder(changed, catalog)).toBeInstanceOf(Error)
  const part = partsOf(changed)[0]
  expect(part.drawings?.[0].pending).toBe(true)
  actions.revisePart(changed, part, {
    drawings: [{ path: 'detail.pdf', version: 'one', pending: false }],
  })
  const order = reviewOrder(state.value, catalog)
  if (order instanceof Error) throw order
  expect(order).toMatchObject({
    jobId: 'job',
    jobVersionId: 'version',
    parts: [
      {
        specs: { quantity: 3 },
        project: { version: 'two' },
        drawings: [{ version: 'one' }],
      },
    ],
  })
  const review = reviewedDraft(state.value, order)
  state.value = review
  actions.removePart(review, part)
  expect(state.value).toBe(review)
  actions.showDetails(state.value, false)
  expect(state.value.order).toBeUndefined()
  expect(state.value.parts).toMatchObject([
    {
      project: { version: 'two' },
      drawings: [{ version: 'one' }],
      specs: { quantity: 3 },
    },
  ])
})

it('keeps surviving cards in insertion order through arbitrary completions and removals', () => {
  fc.assert(
    fc.property(
      fc.array(
        fc.record({
          priority: fc.integer(),
          action: fc.constantFrom('keep', 'cancel', 'remove', 'pending'),
        }),
        { minLength: 1, maxLength: 12 }
      ),
      (steps) => {
        const state = signal<FactoryDraft>({})
        const actions = draftActions(state, () => true)
        const cards = steps.map(({ priority, action }, i) => {
          const entry = 'part-' + i + '.kcl'
          return {
            id: addCard(state, { ...plate, entry }),
            entry,
            priority,
            action,
          }
        })
        const expected: string[] = cards.map((c) => c.id)
        for (const { id, entry, action } of [...cards].sort(
          (a, b) => a.priority - b.priority
        )) {
          const index = expected.indexOf(id)
          if (action === 'cancel') {
            actions.cancelPendingPart(state.value, id)
            expected.splice(index, 1)
          } else if (action !== 'pending') {
            actions.changePendingSpecs(state.value, id, { fields, pdfs: [] })
            expect(
              actions.commitPendingPart(state.value, id, catalog)
            ).toBeUndefined()
            expected[index] = entry
            if (action === 'remove') {
              const part = partsOf(state.value).find((p) => p.entry === entry)
              if (!part) throw new Error('Missing completed part')
              actions.removePart(state.value, part)
              expected.splice(index, 1)
            }
          }
          expect(
            state.value.parts?.map((c) => ('id' in c ? c.id : c.entry))
          ).toEqual(expected)
        }
      }
    )
  )
})
