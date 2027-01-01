import { codeSelection } from '@src/lib/kcl/tools/focus'
import type { Selection } from '@src/machines/modelingSharedTypes'
import { expect, it } from 'vitest'

it('places the cursor at the document end without selections', () => {
  const selection = codeSelection(
    { graphSelections: [], otherSelections: [] },
    12
  )
  expect(selection.main).toMatchObject({ from: 12, to: 12 })
})

it.each([
  { starts: [1] },
  { starts: [1, 5] },
  { starts: [1, 5, 9] },
  { starts: [9, 5, 1] },
])('keeps all ranges and focuses the last input for $starts', ({ starts }) => {
  const graphSelections = starts.map<Selection>((from) => ({
    codeRef: { range: [from, from + 2, 0], pathToNode: [] },
  }))
  const selection = codeSelection({ graphSelections, otherSelections: [] }, 12)

  expect(selection.main.from).toBe(starts.at(-1))
  expect(selection.ranges.map(({ from, to }) => [from, to])).toEqual(
    starts.toSorted((a, b) => a - b).map((from) => [from, from + 2])
  )
})
