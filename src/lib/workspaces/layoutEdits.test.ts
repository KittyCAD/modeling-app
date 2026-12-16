import { it, expect } from 'vitest'
import fc from 'fast-check'
import { area } from '@src/lib/workspaces/presets'
import {
  createArrangement,
  leaves,
  validLayout,
  type Layout,
  type Workspace,
} from '@src/lib/workspaces/layout'
import {
  duplicateArea,
  moveArea,
  removeArea,
  edges,
} from '@src/lib/workspaces/layoutEdits'
import { createWorkspaceLibrary } from '@src/lib/workspaces/library'

const initial: Workspace = {
  id: 'user.global.test',
  label: 'Reading',
  defaultVersion: 1,
  defaultScope: 'global',
  layout: {
    kind: 'split',
    id: 'root',
    direction: 'horizontal',
    sizes: [1, 2],
    children: [area('a', 'global'), area('b', 'global')],
  },
}
function memory() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
  }
}
it('keeps the same placements through nested moves and swaps and saves their new shape', () => {
  fc.assert(
    fc.property(
      fc.array(
        fc.tuple(
          fc.nat(),
          fc.nat(),
          fc.constantFrom(...edges, 'swap' as const)
        ),
        { maxLength: 35 }
      ),
      (steps) => {
        const storage = memory()
        const first = createArrangement(initial, undefined, storage)
        const other = createArrangement(initial, undefined, storage)
        let tree: Layout = duplicateArea(initial.layout, 'a', 'below')
        const ids = leaves(tree)
          .map((a) => a.id)
          .sort()
        expect(new Set(ids).size).toBe(3)
        for (const [a, b, edge] of steps) {
          tree = moveArea(tree, ids[a % 3], ids[b % 3], edge)
          expect(
            leaves(tree)
              .map((a) => a.id)
              .sort()
          ).toEqual(ids)
          expect(validLayout(tree, 'global')).toBe(true)
        }
        first.set(tree)
        expect(createArrangement(initial, undefined, storage).get()).toEqual(
          tree
        )
        expect(other.get()).toEqual(initial.layout)
        first.undo()
        expect(first.get()).toEqual(initial.layout)
        first.redo()
        expect(first.get()).toEqual(tree)
      }
    )
  )
})
it('removes only the selected placement and refuses to remove the last one', () => {
  const remaining = removeArea(initial.layout, 'b')
  expect(remaining).toEqual(area('a', 'global'))
  expect(removeArea(remaining, 'a')).toEqual(remaining)
})
it('rejects duplicate placement IDs, malformed weights and incompatible scopes', () => {
  if (initial.layout.kind !== 'split') throw new Error('Missing split')
  expect(
    validLayout(
      {
        ...initial.layout,
        children: [area('a', 'global'), area('a', 'global')],
      },
      'global'
    )
  ).toBe(false)
  expect(validLayout({ ...initial.layout, sizes: [1] }, 'global')).toBe(false)
  expect(validLayout(area('a', 'file'), 'project')).toBe(false)
  expect(validLayout(area('a', 'global'), 'file')).toBe(true)
})
it('loads renamed definitions and header preferences without changing the stable ID', () => {
  const storage = memory()
  const library = createWorkspaceLibrary(storage)
  expect(library.save(initial)).toBeUndefined()
  library.setReveal(true)
  library.save({ ...initial, label: 'Writing' })
  const next = createWorkspaceLibrary(storage)
  expect(next.definitions.value).toEqual([{ ...initial, label: 'Writing' }])
  expect(next.revealHeaders.value).toBe(true)
  next.remove(initial.id)
  expect(createWorkspaceLibrary(storage).definitions.value).toEqual([])
})
it('preserves a newer library even when editing preferences', () => {
  const storage = memory()
  const raw = '{"version":42}'
  storage.setItem('zds.workspaceLibrary', raw)
  const library = createWorkspaceLibrary(storage)
  library.setReveal(true)
  expect(library.problem.value).toBeTruthy()
  expect(storage.getItem('zds.workspaceLibrary')).toBe(raw)
})

it('cancels an Arrange draft without disturbing saved layouts or prior redo history', () => {
  const storage = memory()
  const current = createArrangement(initial, undefined, storage)
  const prior = removeArea(initial.layout, 'a')
  current.set(prior)
  current.undo()
  current.begin()
  expect(current.canRedo()).toBe(false)
  current.set(removeArea(initial.layout, 'b'))
  expect(createArrangement(initial, undefined, storage).get()).toEqual(
    initial.layout
  )
  current.cancel()
  expect(current.get()).toEqual(initial.layout)
  current.redo()
  expect(current.get()).toEqual(prior)
})
it('submits the final draft as one undoable edit after local undo and redo', () => {
  const storage = memory()
  const current = createArrangement(initial, undefined, storage)
  current.begin()
  const first = duplicateArea(initial.layout, 'a', 'below')
  current.set(first)
  const last = removeArea(first, 'b')
  current.set(last)
  current.undo()
  expect(current.get()).toEqual(first)
  current.redo()
  current.submit()
  expect(createArrangement(initial, undefined, storage).get()).toEqual(last)
  current.undo()
  expect(current.get()).toEqual(initial.layout)
  expect(current.canUndo()).toBe(false)
})
