import fc from 'fast-check'
import { expect, it } from 'vitest'
import {
  areaResize,
  resizeHandles,
  type ResizeHandle,
} from '@src/lib/workspaces/areaResize'
import {
  empty,
  measureLayout,
  placeInSpace,
} from '@src/lib/workspaces/geometry'
import {
  compactEmpty,
  createArrangement,
  emptyId,
  leaves,
  updateLayout,
  validLayout,
  type Layout,
  type LayoutLeaf,
} from '@src/lib/workspaces/layout'
import { area } from '@src/lib/workspaces/presets'
import {
  canRemoveGap,
  insertArea,
  removeArea,
} from '@src/lib/workspaces/layoutEdits'

const source = area('a', 'global')
const b = area('b', 'global')
const c = area('c', 'global')
const d = area('d', 'global')
const bounds = { x: 0, y: 0, width: 294, height: 294 }
function split(
  direction: 'horizontal' | 'vertical',
  sizes: number[],
  ...children: Layout[]
): Layout {
  return { kind: 'split', id: crypto.randomUUID(), direction, sizes, children }
}
const grab = { x: 17, y: 23, alt: true }
function resize(
  layout: Layout,
  handle: ResizeHandle,
  x: number,
  y: number,
  item: LayoutLeaf = source,
  hidden = new Set<string>()
) {
  const result = areaResize(
    layout,
    item,
    bounds,
    hidden,
    grab,
    handle
  )({ ...grab, x: x + grab.x, y: y + grab.y })[0].value
  expect(validLayout(result.layout)).toBe(true)
  return result
}

it.each(resizeHandles)(
  'resizes the %s handle and keeps the opposite side fixed',
  (handle) => {
    const start = { x: 100, y: 100, width: 94, height: 94 }
    const inset = placeInSpace(source, bounds, start)
    const left = handle.includes('left'),
      top = handle.includes('top')
    const x = left ? -150 : 150,
      y = top ? -150 : 150
    const expanded = resize(inset, handle, x, y)
    expect(expanded.highlight).toEqual({
      x: left ? 0 : 100,
      y: top ? 0 : 100,
      width: left || handle.includes('right') ? 194 : 94,
      height: top || handle.includes('bottom') ? 194 : 94,
    })
    expect(
      resize(expanded.layout, handle, left ? 100 : -100, top ? 100 : -100)
        .highlight
    ).toEqual(start)
  }
)

it('cleans up fully empty splits and adjacent spaces when a draft changes, in one undo step', () => {
  const layout = split(
    'horizontal',
    [1, 1, 1],
    source,
    split('vertical', [1, 1], b, empty()),
    empty()
  )
  const current = createArrangement({
    id: 'draft',
    defaultVersion: 1,
    defaultScope: 'global',
    label: 'Draft',
    layout,
  })
  current.begin()
  current.set(
    split(
      'horizontal',
      [1, 1, 1],
      source,
      split('vertical', [1, 1], empty(), empty()),
      empty()
    )
  )
  expect(current.get()).toMatchObject({
    sizes: [1, 2],
    children: [source, { areaId: emptyId }],
  })
  current.undo()
  expect(current.get()).toEqual(layout)
  expect(current.canUndo()).toBe(false)
})

it('crosses an unrelated column split, stopping at the first occupied edge', () => {
  const layout = split(
    'horizontal',
    [94, 194],
    split('vertical', [94, 194], source, b),
    split('vertical', [94, 194], split('horizontal', [1, 1], empty(), c), d)
  )
  const { boxes, highlight, layout: next } = resize(layout, 'right', 300, 0)
  expect(highlight).toEqual({ x: 0, y: 0, width: 194, height: 94 })
  const original = measureLayout(layout, bounds)
  for (const item of [b, c, d])
    expect(boxes.get(item.id)).toEqual(original.get(item.id))
  expect(leaves(next)).toEqual([source, c, b, d])
  expect(resize(next, 'right', 100, 0).layout).toBe(next)
})

it('fills to an off-grid neighbor instead of snapping back to a smaller width', () => {
  const layout = split('horizontal', [94, 40, 148], source, empty(), b)
  const result = areaResize(
    layout,
    source,
    bounds,
    new Set(),
    grab,
    'right'
  )({
    ...grab,
    x: grab.x + 46,
    alt: false,
  })[0].value
  expect(result.highlight).toEqual({ ...bounds, width: 140 })
  expect(leaves(result.layout)).toEqual([source, b])
})

it('slides along the unobstructed axis of a corner and stops at collapsed ribbons', () => {
  const rail = { ...c, collapsed: true }
  const layout = split('horizontal', [1, 1, 1], source, empty(), rail)
  const inset = resize(layout, 'bottom', 0, -130).layout
  const { layout: next, highlight } = resize(inset, 'bottom-right', 300, 50)
  expect(highlight).toEqual({ x: 0, y: 0, width: 252, height: 214 })
  expect(leaves(next)).toContain(rail)
})

it.each(['horizontal', 'vertical'] as const)(
  'preserves the expanded size of a %s ribbon after a neighboring resize',
  (direction) => {
    const layout = split(direction, [1, 1, 1], source, empty(), {
      ...c,
      collapsed: true,
    })
    const expand = (root: Layout) =>
      measureLayout(
        updateLayout(root, c.id, () => c),
        bounds
      ).get(c.id)
    const across = direction === 'horizontal'
    const next = resize(
      layout,
      'bottom-right',
      across ? 300 : 0,
      across ? 0 : 300
    )
    expect(leaves(next.layout)).toHaveLength(2)
    expect(expand(next.layout)).toEqual(expand(layout))
  }
)

it('preserves a disabled Area when its empty neighbor is consumed', () => {
  const layout = split(
    'horizontal',
    [1, 1],
    source,
    split('vertical', [1, 1], b, empty())
  )
  const hidden = new Set([b.areaId])
  const result = resize(layout, 'right', 200, 0, source, hidden)
  expect(result.highlight).toEqual(bounds)
  expect(leaves(result.layout)).toContain(b)
})

it('combines only rectangular gaps in a group with two-dimensional positions', () => {
  const group: Layout = {
    kind: 'split',
    id: 'group',
    direction: 'horizontal',
    sizes: [1, 1, 1, 1],
    children: [source, empty(), empty(), empty()],
    frames: [
      { x: 0, y: 0, width: 0.5, height: 0.5 },
      { x: 0.5, y: 0, width: 0.5, height: 0.5 },
      { x: 0, y: 0.5, width: 0.5, height: 0.5 },
      { x: 0.5, y: 0.5, width: 0.5, height: 0.5 },
    ],
  }
  const next = compactEmpty(group)
  expect(validLayout(next)).toBe(true)
  expect(leaves(next)).toHaveLength(3)
  expect(measureLayout(next, bounds).get(source.id)).toEqual(
    measureLayout(group, bounds).get(source.id)
  )
  expect(compactEmpty(next)).toBe(next)
})

it('saves an interlocking layout, then returns to ordinary splits when the cut clears', () => {
  const layout = split(
    'vertical',
    [194, 94],
    split(
      'horizontal',
      [194, 94],
      split(
        'vertical',
        [1, 1],
        b,
        split('horizontal', [1, 1], source, empty())
      ),
      c
    ),
    split('horizontal', [94, 194], empty(), d)
  )
  const { layout: next, highlight, boxes } = resize(layout, 'bottom', 0, 150)
  expect(next).toHaveProperty('frames')
  expect(highlight).toEqual({ x: 0, y: 100, width: 94, height: 194 })
  const workspace = {
    id: 'test',
    label: 'Test',
    defaultScope: 'global' as const,
    defaultVersion: 1,
    layout,
  }
  let data: string | null = null
  const storage = {
    setItem: (_: string, value: string) => {
      data = value
    },
    getItem: () => data,
  }
  const current = createArrangement(workspace, undefined, storage)
  current.begin()
  current.set(next)
  current.submit()
  const restored = createArrangement(workspace, undefined, storage).get()
  expect(restored).toEqual(next)
  expect(measureLayout(restored, bounds)).toEqual(boxes)
  expect(
    validLayout(insertArea(restored, c.id, area('e', 'global'), 'right'))
  ).toBe(true)
  expect(validLayout(removeArea(restored, c.id))).toBe(true)
  const center = leaves(restored).find((a) => a.areaId === emptyId)
  if (!center) throw new Error('Missing center gap')
  expect(canRemoveGap(restored, center.id)).toBe(false)
  const smaller = resize(restored, 'bottom', 0, -100)
  expect(smaller.layout).not.toHaveProperty('frames')
  expect(smaller.highlight).toEqual({ x: 0, y: 100, width: 94, height: 94 })
})

it('preserves each neighbor and each placement across sequences of edits', () => {
  fc.assert(
    fc.property(
      fc.array(
        fc.tuple(
          fc.constantFrom(source, b, c, d),
          fc.constantFrom(...resizeHandles),
          fc.integer({ min: -160, max: 160 }),
          fc.integer({ min: -160, max: 160 })
        ),
        { minLength: 3, maxLength: 12 }
      ),
      (gestures) => {
        let tree = split(
          'horizontal',
          [1, 1],
          split('vertical', [1, 1], source, b),
          split('vertical', [1, 1], c, d)
        )
        for (const [item, handle, x, y] of gestures) {
          const before = measureLayout(tree, bounds)
          const result = resize(tree, handle, x, y, item)
          tree = compactEmpty(result.layout)
          const after = measureLayout(tree, bounds)
          expect(leaves(tree).filter((a) => a.areaId !== emptyId)).toHaveLength(
            4
          )
          for (const a of [source, b, c, d]) {
            const box = after.get(a.id)
            if (!box) throw new Error('Missing Area')
            const expected = a === item ? result.highlight : before.get(a.id)
            for (const key of ['x', 'y', 'width', 'height'] as const)
              expect(box[key]).toBeCloseTo(expected?.[key] ?? NaN, 4)
          }
        }
      }
    )
  )
})
