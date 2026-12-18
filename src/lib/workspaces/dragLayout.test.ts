import { tabCandidates } from '@src/lib/workspaces/tabDrag'
import { expect, it } from 'vitest'
import fc from 'fast-check'
import { closest, snap } from '@src/lib/dragging/gesture'
import { cornerResize, layoutCandidates } from '@src/lib/workspaces/areaDrag'
import {
  gutter,
  resizePanels,
  detents,
  snapEnd,
  empty,
  measureLayout,
  placeInSpace,
  emptyId,
} from '@src/lib/workspaces/geometry'
import { leaves, validLayout, type Layout } from '@src/lib/workspaces/layout'
import { area } from '@src/lib/workspaces/presets'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'

const bounds = { x: 0, y: 0, width: 800 + gutter, height: 600 }
const source = area('left', 'global')
const right = area('right', 'global')
const root: Layout = {
  kind: 'split',
  id: 'root',
  direction: 'horizontal',
  sizes: [1, 1],
  children: [source, right],
}
it('measures occupied space after subtracting dividers and collapsed headers', () => {
  const nested: Layout = {
    kind: 'split',
    id: 'side',
    direction: 'vertical',
    children: [area('closed', 'global', 'x', true), right],
    sizes: [4, 1],
  }
  const boxes = measureLayout({ ...root, children: [source, nested] }, bounds)
  expect(boxes.get('left')).toEqual({ ...bounds, width: 400 })
  expect(boxes.get('right')).toEqual({
    x: 400 + gutter,
    y: 36 + gutter,
    width: 400,
    height: 564 - gutter,
  })
  expect(boxes.has('closed')).toBe(false)
})
it('previews a swap at the center and a vertical split at the top edge', () => {
  const options = layoutCandidates(root, source, bounds, new Set())
  const at = (y: number) =>
    closest(options({ x: 604, y, alt: false }))?.value.layout
  expect(at(300)).toMatchObject({
    direction: 'horizontal',
    children: [right, source],
  })
  expect(at(10)).toMatchObject({
    direction: 'vertical',
    children: [source, right],
  })
  expect(at(-1)).toBeUndefined()
})
it('moves into empty space without duplicating the placement or deleting the source gap', () => {
  const tree = {
    ...root,
    children: [source, right, empty('gap')],
    sizes: [1, 1, 2],
  }
  const options = layoutCandidates(tree, source, bounds, new Set())
  const result = options({ x: 600, y: 300, alt: false })[0].value.layout
  expect(validLayout(result, 'global')).toBe(true)
  expect(leaves(result)[0].areaId).toBe(emptyId)
  expect(leaves(result).filter((a) => a.areaId !== emptyId)).toEqual([
    right,
    source,
  ])
})
it('keeps an inset Area inside its frame throughout free movement', () => {
  const tree = placeInSpace(source, bounds, {
    x: 0,
    y: 0,
    width: 200,
    height: 240,
  })
  const options = layoutCandidates(tree, source, bounds, new Set())
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: bounds.width - 1 }),
      fc.integer({ min: 0, max: 599 }),
      (x, y) => {
        const { layout, boxes } = options({ x, y, alt: false })[0].value
        expect(validLayout(layout, 'global')).toBe(true)
        expect(leaves(layout).filter((a) => a.areaId !== emptyId)).toEqual([
          source,
        ])
        const box = boxes.get(source.id)
        if (!box) throw new Error('Missing source')
        expect(box.x).toBeGreaterThanOrEqual(0)
        expect(box.y).toBeGreaterThanOrEqual(0)
        expect(box.x + box.width).toBeLessThanOrEqual(bounds.width + 0.001)
        expect(box.y + box.height).toBeLessThanOrEqual(600.001)
      }
    )
  )
})
it('grows straight down through empty space without snapping the untouched width or moving neighbors', () => {
  const frame = { ...bounds, width: 400 }
  const inset = placeInSpace(source, frame, {
    x: 30,
    y: 60,
    width: 298,
    height: 230,
  })
  const tree = { ...root, children: [inset, right] }
  const resize = cornerResize(tree, source, bounds, new Set(), {
    x: 320,
    y: 280,
    alt: false,
  })
  const result = resize({ x: 322, y: 590, alt: false })[0].value
  expect(result.boxes.get(source.id)).toEqual({
    x: 30,
    y: 60,
    width: 298,
    height: 540,
  })
  expect(result.boxes.get(right.id)).toEqual({
    x: 400 + gutter,
    y: 0,
    width: 400,
    height: 600,
  })
  expect(validLayout(result.layout, 'global')).toBe(true)
})

it('uses the corner grab offset and can undo a partial resize in the same drag', () => {
  const tree = placeInSpace(source, bounds, { ...bounds, height: 300 })
  const grab = { x: 796, y: 290, alt: true }
  const resize = cornerResize(tree, source, bounds, new Set(), grab)
  expect(
    resize({ ...grab, y: 400 })[0].value.boxes.get(source.id)?.height
  ).toBeCloseTo(410)
  expect(resize(grab)[0].value.layout).toEqual(tree)
  expect(resize({ ...grab, y: 610 })[0].value.layout).toEqual(source)
})

it('lets a divider consume empty space while protecting occupied panels', () => {
  expect(resizePanels([50, 20, 30], 1, 60, [5, 0, 5])).toEqual([95, 0, 5])
  expect(resizePanels([20, 80], 1, -20, [0, 5])).toEqual([0, 100])
})

it('resists jitter at a detent but releases on a deliberate move', () => {
  expect(snap(96, [100], 6)).toBe(100)
  expect(snap(108, [100], 6, 100)).toBe(100)
  expect(snap(111, [100], 6, 100)).toBe(111)
})
it('reorders identical Home destinations without selecting a different Tab', () => {
  const tabs = createWorkspaceTabs()
  tabs.visitHome('/home', 'home')
  tabs.visitHome('/home', 'home:b')
  tabs.visitHome('/home', 'home:c')
  const before = tabs.items.peek()
  tabs.reorder('home', 2)
  expect(tabs.items.value).toEqual([before[1], before[2], before[0]])
  expect(tabs.activeId.value).toBe('home:c')
  tabs.dispose()
})

it('pushes the next neighbor only once the adjacent panel reaches its minimum', () => {
  expect(resizePanels([30, 20, 50], 1, 10)).toEqual([40, 10, 50])
  expect(resizePanels([30, 20, 50], 1, 25)).toEqual([55, 5, 40])
  expect(resizePanels([30, 20, 50], 2, -100)).toEqual([5, 5, 90])
})

it('lifts a collapsed Area from a rail into the visible split', () => {
  const closed = { ...source, collapsed: true }
  const options = layoutCandidates(
    { ...root, children: [closed, right] },
    closed,
    bounds,
    new Set(),
    undefined,
    new Map([['left', { x: 0, y: 0, width: 36, height: 600 }]])
  )
  const target = closest(options({ x: 400, y: 595, alt: false }))
  expect(target?.value.layout).toMatchObject({
    direction: 'vertical',
    children: [right, source],
  })
})

it('aligns corner and divider snaps with the same cell edge and gutter', () => {
  const end = snapEnd(177)
  expect(end).toBe(176)
  expect(detents(500, 60, [], true)).toContain(end - 60)
  const layout = placeInSpace(source, bounds, {
    x: 60,
    y: 60,
    width: end - 60,
    height: end - 60,
  })
  const boxes = measureLayout(layout, bounds)
  const occupied = boxes.get(source.id)
  expect(occupied?.x).toBeCloseTo(60)
  expect(occupied?.y).toBeCloseTo(60)
  expect(occupied?.width).toBeCloseTo(116)
  expect(occupied?.height).toBeCloseTo(116)
  const bottom = leaves(layout).at(-1)
  expect(bottom && boxes.get(bottom.id)?.y).toBeCloseTo(180)
})

it('places a new Area into a gap or splits an occupied Area without swapping it out', () => {
  const item = area('third', 'global')
  const into = (tree: Layout, x: number) =>
    closest(
      layoutCandidates(
        tree,
        item,
        bounds,
        new Set(),
        undefined,
        new Map(),
        true
      )({ x, y: 300, alt: false })
    )?.value.layout
  expect(
    into({ ...root, children: [source, empty('space')] }, 600)
  ).toMatchObject({ children: [source, item] })
  expect(into(root, 798)).toMatchObject({ children: [source, right, item] })
  expect(into(root, -20)).toBeUndefined()
})

it('distinguishes a center swap from a right split even when both land in the same rectangle', () => {
  const candidates = layoutCandidates(root, source, bounds, new Set())
  const at = (x: number) =>
    closest(candidates({ x, y: 300, alt: false }))?.value
  const center = at(604)
  const edge = at(798)
  expect(center?.action).toBe('swap')
  expect(edge?.action).toBe('right')
  expect(edge?.boxes.get(source.id)).toEqual(center?.boxes.get(source.id))
})

it('previews the full Tab order at the grab offset, including unequal widths and gaps', () => {
  const tabs = [80, 130, 60].map((width, i) => ({
    id: String(i),
    box: { x: [0, 84, 218][i], y: 0, width, height: 32 },
  }))
  const candidates = tabCandidates(
    tabs,
    0,
    { x: 0, y: 0, width: 278, height: 32 },
    17
  )
  const at = (x: number, y = 16) =>
    closest(candidates({ x, y, alt: false }))?.value
  expect([17, 151, 215, 151, 17].map((x) => at(x)?.index)).toEqual([
    0, 1, 2, 1, 0,
  ])
  expect(at(215)?.offsets).toEqual(
    new Map([
      ['0', 198],
      ['1', -84],
      ['2', -84],
    ])
  )
  expect(at(215, 60)).toBeUndefined()
})
