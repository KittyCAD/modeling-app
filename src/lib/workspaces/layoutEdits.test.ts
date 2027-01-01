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
  changeType,
  duplicateArea,
  moveArea,
  removeArea,
  edges,
} from '@src/lib/workspaces/layoutEdits'
import { readWorkspaces, saveWorkspace } from '@src/lib/workspaces/library'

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
          expect(validLayout(tree)).toBe(true)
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
it('keeps a collapsed Area across presets without saving or undoing a layout edit', () => {
  const storage = memory()
  const open = () => createArrangement(initial, undefined, storage)
  const destination = open()
  destination.keepCollapsed('a', initial.layout)
  destination.keepCollapsed('a', area('other', 'global'))
  expect(destination.get()).toEqual(initial.layout)
  destination.keepCollapsed('a', area('old', 'global', 'a', true))
  expect(leaves(destination.get()).map((item) => item.collapsed)).toEqual([
    true,
    false,
  ])
  expect(destination.canUndo()).toBe(false)
  expect(open().get()).toEqual(initial.layout)
  destination.keepCollapsed('b', area('old', 'global', 'b', true))
  expect(leaves(destination.get()).map((item) => item.collapsed)).toEqual([
    true,
    false,
  ])
})
it('keeps inherited folds out of status edits and saved layouts', () => {
  const storage = memory()
  const destination = createArrangement(initial, undefined, storage)
  destination.keepCollapsed('a', area('old', 'global', 'a', true))
  destination.setStatus({ start: [], end: [], hidden: ['example'] })
  expect(leaves(destination.get())[0].collapsed).toBe(true)
  const reopened = createArrangement(initial, undefined, storage)
  expect(reopened.get()).toEqual(initial.layout)
  expect(reopened.statusBar.value.hidden).toContain('example')
  destination.revealPlacement('a')
  expect(destination.get()).toEqual(initial.layout)
})
it('removes only the selected placement and refuses to remove the last one', () => {
  const remaining = removeArea(initial.layout, 'b')
  expect(remaining).toEqual(area('a', 'global'))
  expect(removeArea(remaining, 'a')).toEqual(remaining)
})
it('checks structure independently of the source for each placement', () => {
  if (initial.layout.kind !== 'split') throw new Error('Missing split')
  expect(
    validLayout({
      ...initial.layout,
      children: [area('a', 'global'), area('a', 'global')],
    })
  ).toBe(false)
  expect(validLayout({ ...initial.layout, sizes: [1] })).toBe(false)
  expect(validLayout(area('a', 'file'))).toBe(true)
  expect(validLayout(area('a', 'global'))).toBe(true)
})
it('rejects duplicate IDs, unusable layouts and invalid serialized definitions', () => {
  expect(
    readWorkspaces(JSON.stringify([initial, { ...initial, label: 'Second' }]))
  ).toBeUndefined()
  expect(
    readWorkspaces(
      JSON.stringify([
        {
          ...initial,
          layout: { ...area('invalid', 'file'), scope: 'unknown' },
        },
      ])
    )
  ).toBeUndefined()
  expect(readWorkspaces('invalid')).toBeUndefined()
})
it('keeps equivalent names readable but rejects new collisions', () => {
  const first = { ...initial, label: 'Café' }
  const other = { ...initial, id: 'user.global.copy', label: 'CAFE\u0301' }
  expect(readWorkspaces(JSON.stringify([first, other]))).toEqual([first, other])
  expect(saveWorkspace([first], other, [])).toBeInstanceOf(Error)
  expect(saveWorkspace([other], first, [])).toBeInstanceOf(Error)
  const existing = { ...other, label: 'Second' }
  expect(saveWorkspace([first, existing], other, [])).toBeInstanceOf(Error)
  expect(saveWorkspace([], other, [first])).toBeInstanceOf(Error)
  const renamed = { ...first, label: 'Cafe' }
  expect(saveWorkspace([first, other], renamed, [])).toEqual([renamed, other])
})
it('reserves personal names across the library and preset names within their scope', () => {
  const renamed = { ...initial, label: 'Writing' }
  const preset = { ...initial, id: 'writing', label: 'WRITING' }
  expect(saveWorkspace([initial], renamed, [preset])).toBeInstanceOf(Error)
  expect(
    saveWorkspace([initial], renamed, [{ ...preset, defaultScope: 'project' }])
  ).toEqual([renamed])
  expect(
    saveWorkspace(
      [initial],
      { ...initial, id: 'user.global.copy', label: 'READING' },
      []
    )
  ).toBeInstanceOf(Error)
})
it('keeps unsaved personal layout edits local to one Tab', () => {
  const first = createArrangement(initial)
  first.set(removeArea(initial.layout, 'a'))
  expect(first.get()).not.toEqual(initial.layout)
  expect(createArrangement(initial).get()).toEqual(initial.layout)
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

it('keeps Area settings for the same type and drops them when switching types', () => {
  const layout = {
    ...area('model', 'file', 'kcl.modeling'),
    config: { preview: true },
  }
  const unchanged = changeType(layout, 'model', {
    areaId: 'kcl.modeling',
    scope: 'file',
  })
  expect(leaves(unchanged)[0].config).toEqual({ preview: true })
  const code = changeType(unchanged, 'model', {
    areaId: 'editors.code',
    scope: 'file',
  })
  expect(leaves(code)[0].config).toBeUndefined()
})

it('applies new placement defaults to a saved layout and respects explicit overrides', () => {
  const storage = memory()
  const model = area('model', 'file', 'kcl.modeling')
  const workspace = { ...initial, layout: model }
  createArrangement(workspace, undefined, storage).set({
    ...model,
  })
  const updated = {
    ...workspace,
    layout: { ...model, config: { preview: true } },
  }
  const restored = createArrangement(updated, undefined, storage)
  expect(restored.get()).toMatchObject({
    config: { preview: true },
  })
  restored.set({ ...model, config: { preview: false } })
  expect(createArrangement(updated, undefined, storage).get()).toMatchObject({
    config: { preview: false },
  })
})
