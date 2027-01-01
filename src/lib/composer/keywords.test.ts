import { expect, it } from 'vitest'
import { keywords } from '@src/lib/composer/keywords'
it('ignores shared words and ranks distinctive examples', async () => {
  const [a, b, c] = await keywords.score('export drawings', [
    ['Export', 'save a drawing'],
    ['Export project'],
    ['Export mesh'],
  ])
  expect(a).toBeGreaterThan(b)
  expect([b, c]).toEqual([0, 0])
})
it('requires two matching terms to suggest a lone skill', async () => {
  const docs = [['gear design']]
  expect(await keywords.score('gear', docs)).toEqual([0])
  expect((await keywords.score('help design gears', docs))[0]).toBeGreaterThan(
    0.7
  )
})
