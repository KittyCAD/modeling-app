import { expect, it } from 'vitest'
import { parsePage } from '@src/lib/javascriptPages/script'

const page = (scene: unknown) =>
  parsePage({ assembly: 'motor.kcl', blocks: [{ scene }] })

it('keeps animated placements and part-specific cutaways in a JavaScript page', () => {
  const pin = { part: 'pin', from: [0, -24, 0], turn: [0, 0, 90] }
  const section = { normal: [0, 1, 0], offset: -4, parts: ['housing'] }
  expect(page({ parts: ['housing', pin], section })).toMatchObject({
    blocks: [{ scene: { parts: [{ part: 'housing' }, pin], section } }],
  })
})

it.each([
  { parts: ['pin', 'pin'] },
  { parts: ['pin'], camera: [0, 0, 0] },
  { parts: [{ part: 'pin', from: [1, 2] }] },
  {
    parts: ['pin'],
    section: { normal: [0, 1, 0], offset: 0, parts: ['missing'] },
  },
])('rejects invalid scene data before loading the model', (scene) => {
  expect(page(scene)).toBeInstanceOf(Error)
})
