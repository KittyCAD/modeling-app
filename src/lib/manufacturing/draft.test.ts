import { signal } from '@preact/signals-core'
import { expect, it } from 'vitest'
import {
  draftActions,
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
    actions.chooseCandidate(state.value, plate)
    actions.changeSpecs(state.value, { fields: specs, pdfs: [] })
    expect(actions.savePart(state.value, options)).toMatchObject({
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
  actions.chooseCandidate(state.value, plate)
  for (const input of [
    { fields: { ...fields, quantity: '1.5' }, pdfs: [] },
    { fields, pdfs: ['absent.pdf'] },
    { fields: { ...fields, finish: 'Retired' }, pdfs: [] },
  ]) {
    actions.changeSpecs(state.value, input)
    expect(actions.savePart(state.value, catalog)).toBeInstanceOf(Error)
    expect(state.value.parts).toBeUndefined()
  }
  actions.changeSpecs(state.value, { fields, pdfs: ['detail.pdf'] })
  const before = state.value
  expect(actions.savePart(before, catalog)).toBeUndefined()
  expect(state.value.parts).toMatchObject([
    {
      specs: { quantity: 3, notes: 'Deburr' },
      drawings: [{ path: 'detail.pdf' }],
    },
  ])
  const saved = state.value
  expect(actions.savePart(before, catalog)).toBeInstanceOf(Error)
  expect(actions.chooseCandidate(saved, plate)).toBeInstanceOf(Error)
  expect(
    actions.chooseCandidate(saved, {
      ...plate,
      entry: 'shaft.kcl',
      project: { ...plate.project, id: 'other' },
    })
  ).toBeInstanceOf(Error)
  expect(state.value).toBe(saved)
  actions.showDetails(saved, true)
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
