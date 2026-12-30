import { expect, it } from 'vitest'
import { matchLayout } from '@src/lib/workspaces/matchLayout'

function tile(left: number, right = left + 10) {
  return { left, right, top: 0, bottom: 100 }
}

it('minimizes travel across the whole layout even when the nearest tile is needed elsewhere', () => {
  // Pairing 60 with 100 first would send 110 all the way to 0.
  expect(matchLayout([tile(60), tile(110)], [tile(100), tile(0)])).toEqual(
    new Map([
      [0, 1],
      [1, 0],
    ])
  )
})

it('prefers a similar size when two destinations share a center', () => {
  expect(matchLayout([tile(0, 100)], [tile(45, 55), tile(5, 95)])).toEqual(
    new Map([[1, 0]])
  )
})

it('keeps stationary divisions paired when another division enters or exits', () => {
  const small = [tile(100), tile(0)]
  const large = [tile(0), tile(50), tile(100)]
  expect(matchLayout(small, large)).toEqual(
    new Map([
      [0, 1],
      [2, 0],
    ])
  )
  expect(matchLayout(large, small)).toEqual(
    new Map([
      [1, 0],
      [0, 2],
    ])
  )
})
