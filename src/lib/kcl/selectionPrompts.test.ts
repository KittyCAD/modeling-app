import { expect, it, vi } from 'vitest'
import { sourcePrompts } from '@src/lib/kcl/selectionPrompts'

it('uses the selected module for source coordinates and refuses a missing module', async () => {
  const selection = {
    graphSelections: [
      {
        codeRef: {
          range: [2, 5, 1] as [number, number, number],
          pathToNode: [],
        },
      },
    ],
    otherSelections: [],
  }
  const files = { 1: { relPath: 'lib/part.kcl', fileContents: 'a\nbcd' } }
  const ranges = await sourcePrompts(selection, new Map(), files, vi.fn())
  expect(ranges).toMatchObject([
    {
      file: 'lib/part.kcl',
      range: { start: { line: 2, column: 0 }, end: { line: 2, column: 3 } },
    },
  ])
  expect(await sourcePrompts(selection, new Map(), {}, vi.fn())).toBeInstanceOf(
    Error
  )
})
