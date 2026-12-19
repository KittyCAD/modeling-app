import { expect, it } from 'vitest'
import { parsePage } from '@src/lib/javascriptPages/script'

const assembly = 'engine.kcl'
const pin = { part: 'pin', from: [0, -24, 0], turn: [0, 0, 90] }
const section = { normal: [0, 1, 0], offset: -4, parts: ['housing'] }

it('keeps animated placements and section views in JavaScript pages', () => {
  const blocks = [
    { scene: { parts: ['housing', pin] } },
    { text: 'Inspect the pin.' },
    { scene: { parts: ['housing', 'pin'], section } },
  ]
  expect(parsePage({ assembly, blocks })).toMatchObject({
    assembly,
    blocks: [
      { scene: { parts: [{ part: 'housing' }, pin] } },
      blocks[1],
      { scene: { section } },
    ],
  })
})

it.each([
  { parts: ['pin', 'pin'] },
  { parts: ['pin'], camera: [0, 0, 0] },
  { parts: [{ part: 'pin', from: [1, 2] }] },
  { parts: ['pin'], section },
])('rejects invalid page scenes %j', (scene) => {
  expect(parsePage({ assembly, blocks: [{ scene }] })).toBeInstanceOf(Error)
})
