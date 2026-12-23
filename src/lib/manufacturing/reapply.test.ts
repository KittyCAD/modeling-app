import type { DraftPart } from '@src/lib/manufacturing/draft'
import { reapplyParts } from '@src/lib/manufacturing/reapply'
import { expect, it } from 'vitest'

const plate = {
  entry: 'left/plate.kcl',
  source: 'Job',
  files: [],
  project: { id: 'assembly', version: 'one', root: '', pdfs: [] },
  drawings: [{ path: 'detail.pdf', version: 'one' }],
  specs: { material: 'Steel', finish: 'Plain', quantity: '1', notes: 'Deburr' },
} satisfies DraftPart
const right = { ...plate, entry: 'right/plate.kcl' }
const pin = { ...plate, entry: 'pin.kcl' }
const shaft = { ...plate, entry: 'shaft.kcl' }
const model = { ...plate, project: { ...plate.project, version: 'two' } }
const pdf = { ...plate, drawings: [{ path: 'detail.pdf', version: 'two' }] }
const edited = { ...plate, specs: { ...plate.specs, quantity: 3 } }

it('reapplies only changed fields using the same saved model and PDF', () => {
  const latest = {
    ...model,
    specs: {
      ...plate.specs,
      material: 'Brass',
      quantity: '8',
      notes: 'Polish',
    },
  }
  const mine = {
    ...model,
    specs: { ...plate.specs, finish: 'Satin', quantity: 1, notes: ' Deburr ' },
  }
  expect(reapplyParts([plate], [latest], [mine])).toEqual([
    { ...latest, specs: { ...latest.specs, finish: 'Satin' } },
  ])
  expect(
    reapplyParts([plate], [latest], [{ ...model, specs: edited.specs }])
  ).toMatchObject([{ specs: { quantity: '3', notes: 'Polish' } }])
})

it('keeps latest order and independent additions, removals and file changes', () => {
  const original = [plate, right, pin, shaft]
  const bracket = { ...plate, entry: 'bracket.kcl' }
  const nut = { ...plate, entry: 'nut.kcl' }
  const drawing = { ...pdf, entry: right.entry }
  const latest = [drawing, bracket, plate, pin]
  const mine = [model, right, shaft, nut]
  expect(reapplyParts(original, latest, mine)).toEqual([
    drawing,
    bracket,
    model,
    nut,
  ])
})

it('coalesces identical replacements and rejects competing additions to one path', () => {
  const latest = [right, pin]
  expect(reapplyParts([plate, right], latest, [pin, right])).toEqual(latest)
  const other = { ...pin, specs: edited.specs }
  expect(reapplyParts([right], latest, [right, other])).toBeUndefined()
})

it('does not combine independent removals into an empty job', () => {
  expect(reapplyParts([plate, right], [right], [plate])).toBeUndefined()
})

it.each([
  ['removal versus edit', [], [edited]],
  ['different replacements', [pin], [shaft]],
  ['different model versions', [model], [edited]],
  ['different PDF versions', [pdf], [edited]],
])('stops the entire proposal for %s', (_, a, b) => {
  const original = [plate, right]
  const latest = [right, ...a]
  const mine = [{ ...right, specs: edited.specs }, ...b]
  expect(reapplyParts(original, latest, mine)).toBeUndefined()
  expect(reapplyParts(original, mine, latest)).toBeUndefined()
})

it('stops when both revisions replace different parts with the same model', () => {
  expect(
    reapplyParts([plate, right], [pin, right], [plate, pin])
  ).toBeUndefined()
})
