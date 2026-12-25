import { tabCandidates } from '@src/lib/workspaces/tabDrag'
import { expect, it } from 'vitest'
import fc from 'fast-check'
import { closest, snap } from '@src/lib/dragging/gesture'
import { areaResize } from '@src/lib/workspaces/areaResize'
import { layoutCandidates } from '@src/lib/workspaces/areaDrag'
import {
  resizePanels,
  detents,
  snapEnd,
  empty,
  measureLayout,
  placeInSpace,
  emptyId,
} from '@src/lib/workspaces/geometry'
import {
  createArrangement,
  leaves,
  validLayout,
  type Layout,
} from '@src/lib/workspaces/layout'
import { area } from '@src/lib/workspaces/presets'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'

const bounds = { x: 0, y: 0, width: 806, height: 600 }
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
  expect(boxes.get('right')).toEqual({ x: 406, y: 42, width: 400, height: 558 })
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

it('highlights a half or the whole stationary panel even when both outcomes land in the same place', () => {
  const candidates = layoutCandidates(root, source, bounds, new Set())
  const at = (x: number, y: number) =>
    closest(candidates({ x, y, alt: false }))?.value.highlight
  const panel = { x: 406, y: 0, width: 400, height: 600 }
  expect(at(606, 300)).toEqual(panel)
  expect(at(410, 300)).toEqual({ ...panel, width: 200 })
  expect(at(800, 300)).toEqual({ ...panel, x: 606, width: 200 })
  expect(at(606, 1)).toEqual({ ...panel, height: 300 })
  expect(at(606, 599)).toEqual({ ...panel, y: 300, height: 300 })
  expect(at(200, 300)).toBeUndefined()
})

it('holds the approached edge across a divider until the pointer enters the next Area', () => {
  const tree = {
    ...root,
    children: [source, right, area('last', 'global')],
    sizes: [1, 1, 1],
  }
  const candidates = layoutCandidates(
    tree,
    source,
    { ...bounds, width: 1212 },
    new Set()
  )
  const at = (x: number, previous?: string) =>
    closest(candidates({ x, y: 300, alt: false }), previous)
  const fromLeft = at(805)
  const fromRight = at(813)
  expect(fromLeft?.value.action).toBe('right')
  expect(fromRight?.value.action).toBe('left')
  for (const x of [807, 809, 811]) {
    expect(at(x, fromLeft?.key)?.value).toBe(fromLeft?.value)
    expect(at(x, fromRight?.key)?.value).toBe(fromRight?.value)
  }
  expect(at(812, fromLeft?.key)?.value).toBe(fromRight?.value)
  expect(at(1213, fromRight?.key)).toBeUndefined()
})

it('moves into empty space without duplicating the placement or deleting the source gap', () => {
  const tree = {
    ...root,
    children: [source, right, empty('gap')],
    sizes: [1, 1, 2],
  }
  const options = layoutCandidates(tree, source, bounds, new Set())
  const fit = options({ x: 600, y: 300, alt: false })[0].value
  expect(fit.highlight).toEqual(measureLayout(tree, bounds).get('gap'))
  const result = fit.layout
  expect(validLayout(result)).toBe(true)
  expect(leaves(result)[0].areaId).toBe(emptyId)
  expect(leaves(result).filter((a) => a.areaId !== emptyId)).toEqual([
    right,
    source,
  ])
})
it('moves across the seam between empty slots without resizing or recentering the Area', () => {
  const tree: Layout = {
    ...root,
    children: [source, right].map((item) => ({
      ...root,
      direction: 'vertical',
      id: item.id + '-column',
      sizes: [194, 400],
      children: [item, empty()],
    })),
  }
  const grab = { x: 180, y: 33, alt: true }
  const move = layoutCandidates(tree, source, bounds, new Set(), grab)
  const before = measureLayout(tree, bounds)
  for (const x of [390, 403, 420]) {
    const preview = move({ x, y: 294, alt: true })[0].value
    expect(preview.action).toBe('Move')
    expect(preview.highlight).toEqual({
      x: x - grab.x,
      y: 261,
      width: 400,
      height: 194,
    })
    expect(preview.boxes.get(right.id)).toEqual(before.get(right.id))
    expect(measureLayout(preview.layout, bounds).get(source.id)).toEqual(
      preview.highlight
    )
    expect(validLayout(preview.layout)).toBe(true)
    expect(
      leaves(preview.layout).filter((item) => item.id === source.id)
    ).toHaveLength(1)
  }
  expect(move(grab)[0].value.layout).toBe(tree)
})

it('uses the original footprint as free space and slides along a neighbor inside the old Area', () => {
  const tree = {
    ...root,
    sizes: [280, 114, 400],
    children: [source, empty(), right],
  }
  const move = layoutCandidates(tree, source, bounds, new Set(), {
    x: 12,
    y: 70,
    alt: false,
  })
  expect(move({ x: 71, y: 70, alt: false })[0].value.highlight).toEqual({
    ...bounds,
    x: 60,
    width: 280,
  })
  expect(move({ x: 71, y: 70, alt: true })[0].value.highlight).toEqual({
    ...bounds,
    x: expect.closeTo(59, 6),
    width: 280,
  })
  const along = move({ x: 245, y: 70, alt: false })[0].value
  expect(along.highlight).toEqual({ ...bounds, x: 120, width: 280 })
  expect(along.boxes.get(right.id)).toEqual({ ...bounds, x: 406, width: 400 })
})

it('fits the Area to a narrower gap, leaving the original slot empty and its neighbor fixed', () => {
  const tree = {
    ...root,
    sizes: [400, 200, 194],
    children: [source, right, empty()],
  }
  const move = layoutCandidates(tree, source, bounds, new Set())
  const fit = move({ x: 684, y: 300, alt: false })[0].value
  const before = measureLayout(tree, bounds)
  expect(fit.action).toBe('Fill space')
  expect(fit.highlight).toEqual(before.get(tree.children[2].id))
  expect(fit.boxes.get(source.id)).toEqual(fit.highlight)
  expect(fit.boxes.get(right.id)).toEqual(before.get(right.id))
  expect(leaves(fit.layout)).toEqual([tree.children[2], right, source])
  expect(validLayout(fit.layout)).toBe(true)
  expect(move({ x: 684, y: 300, alt: true })).toEqual([])
  expect(
    move({ x: 506, y: 300, alt: false }).some((c) => c.value.action === 'swap')
  ).toBe(true)
})

it.each(['horizontal', 'vertical'] as const)(
  'keeps the destination and neighbor fixed when a %s drop joins two gaps',
  (direction) => {
    const across = direction === 'horizontal'
    const frame = { ...bounds, width: 1018, height: 1018 }
    const tree = {
      ...root,
      direction,
      sizes: [1, 2, 3, 4],
      children: [empty(), source, right, empty('destination')],
    }
    const current = createArrangement({
      id: 'gap-' + direction,
      label: 'Gaps',
      defaultScope: 'global',
      defaultVersion: 1,
      layout: tree,
    })
    const original = measureLayout(tree, frame)
    const move = layoutCandidates(tree, source, frame, new Set())
    const preview = move({
      x: across ? 800 : 300,
      y: across ? 300 : 800,
      alt: false,
    })[0].value
    current.begin()
    current.set(preview.layout)
    current.submit()
    expect(current.get()).toBe(preview.layout)
    expect(leaves(current.get())).toHaveLength(3)
    const after = measureLayout(current.get(), frame)
    expect(after.get(source.id)).toEqual(preview.highlight)
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      expect(after.get(source.id)![key]).toBeCloseTo(
        original.get('destination')![key]
      )
      expect(after.get(right.id)![key]).toBeCloseTo(
        original.get(right.id)![key]
      )
    }
    current.undo()
    expect(current.get()).toEqual(tree)
  }
)

it('offers a drop below the last ribbon when dragging directly from the picker', () => {
  const rail = { ...right, collapsed: true }
  const add = layoutCandidates(
    rail,
    source,
    bounds,
    new Set(),
    undefined,
    new Map(),
    true
  )
  const placed = add({ x: 400, y: 300, alt: false })[0].value
  expect(leaves(placed.layout)).toEqual([rail, source])
  expect(placed.highlight).toEqual({ ...bounds, y: 42, height: 558 })
  expect(add({ x: 400, y: 20, alt: false })).toEqual([])
  expect(add({ x: 400, y: 650, alt: false })).toEqual([])
})

it('finds an exact fit across nested empty slots while keeping a ribbon and all neighbors fixed', () => {
  const rail = area('rail', 'global', 'chat', true)
  const tree: Layout = {
    ...root,
    sizes: [1, 248, 256, 248],
    children: [
      rail,
      source,
      right,
      {
        ...root,
        id: 'last',
        direction: 'vertical',
        children: [empty(), empty()],
      },
    ],
  }
  const move = layoutCandidates(tree, source, bounds, new Set(), {
    x: 45,
    y: 24,
    alt: true,
  })
  const before = measureLayout(tree, bounds)
  const result = move({ x: 730, y: 300, alt: true })[0].value
  expect(result.highlight).toEqual({
    ...bounds,
    x: 558,
    width: expect.closeTo(248, 6),
  })
  expect(result.boxes.get(right.id)).toEqual(before.get(right.id))
  const rails = new Map<string, typeof bounds>()
  measureLayout(result.layout, bounds, new Set(), { rails })
  expect(rails.get(rail.id)).toEqual({ ...bounds, width: 36 })
  expect(leaves(result.layout)).toContain(rail)
})

it('keeps full-sized drops anywhere in the open strip across staggered columns', () => {
  const lower = area('lower', 'global')
  const inset = placeInSpace(
    source,
    { x: 0, y: 0, width: 400, height: 400 },
    { x: 0, y: 0, width: 177, height: 135 }
  )
  const tree: Layout = {
    ...root,
    children: [
      {
        ...root,
        id: 'one',
        direction: 'vertical',
        sizes: [400, 194],
        children: [inset, lower],
      },
      {
        ...root,
        id: 'two',
        direction: 'vertical',
        sizes: [194, 400],
        children: [right, empty()],
      },
    ],
  }
  const grab = { x: 36, y: 17, alt: true }
  const move = layoutCandidates(tree, source, bounds, new Set(), grab)
  const before = measureLayout(tree, bounds)
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 629 }),
      fc.integer({ min: 200, max: 265 }),
      (x, y) => {
        const result = move({ x: x + grab.x, y: y + grab.y, alt: true })[0]
          .value
        expect(validLayout(result.layout)).toBe(true)
        expect(result.highlight).toEqual({
          x: expect.closeTo(x, 6),
          y: expect.closeTo(y, 6),
          width: expect.closeTo(177, 6),
          height: expect.closeTo(135, 6),
        })
        for (const item of [lower, right]) {
          const after = result.boxes.get(item.id)
          const original = before.get(item.id)
          if (!original || !after) throw new Error('Missing neighbor')
          for (const key of ['x', 'y', 'width', 'height'] as const)
            expect(after[key]).toBeCloseTo(original[key], 6)
        }
      }
    )
  )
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
        expect(validLayout(layout)).toBe(true)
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
  const resize = areaResize(
    tree,
    source,
    bounds,
    new Set(),
    {
      x: 320,
      y: 280,
      alt: false,
    },
    'bottom-right'
  )
  const result = resize({ x: 322, y: 590, alt: false })[0].value
  expect(result.highlight).toEqual(result.boxes.get(source.id))
  expect(result.boxes.get(source.id)).toEqual({
    x: 30,
    y: 60,
    width: 298,
    height: 540,
  })
  expect(result.boxes.get(right.id)).toEqual({
    x: 406,
    y: 0,
    width: 400,
    height: 600,
  })
  expect(validLayout(result.layout)).toBe(true)
})

it('uses the corner grab offset and can undo a partial resize in the same drag', () => {
  const tree = placeInSpace(source, bounds, { ...bounds, height: 300 })
  const grab = { x: 796, y: 290, alt: true }
  const resize = areaResize(
    tree,
    source,
    bounds,
    new Set(),
    grab,
    'bottom-right'
  )
  expect(
    resize({ ...grab, y: 400 })[0].value.boxes.get(source.id)?.height
  ).toBe(410)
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

it('keeps ribbon swaps distinct from the neighboring split across the same divider', () => {
  const closed = { ...right, collapsed: true }
  const ribbon = { x: 770, y: 0, width: 36, height: 600 }
  const tree = {
    ...root,
    children: [source, area('middle', 'global'), closed],
    sizes: [1, 1, 1],
  }
  const candidates = layoutCandidates(
    tree,
    source,
    bounds,
    new Set(),
    undefined,
    new Map([[closed.id, ribbon]])
  )
  const at = (x: number, previous?: string) =>
    closest(candidates({ x, y: 300, alt: false }), previous)
  const swap = at(782)
  const split = at(760)
  expect(swap?.value.highlight).toEqual(ribbon)
  expect(swap?.value.action).toBe('swap')
  expect(split?.value.action).toBe('right')
  expect(at(765, swap?.key)?.value).toBe(swap?.value)
  expect(at(769, split?.key)?.value).toBe(split?.value)
  expect(at(762, swap?.key)?.value).toBe(split?.value)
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

it('expands a dragged ribbon to fill a gap and previews its final rectangle', () => {
  const closed = { ...source, collapsed: true }
  const gap = empty('gap')
  const tree = { ...root, children: [closed, right, gap], sizes: [1, 1, 1] }
  const rails = new Map<string, typeof bounds>()
  measureLayout(tree, bounds, new Set(), { rails })
  const drag = layoutCandidates(
    tree,
    closed,
    bounds,
    new Set(),
    undefined,
    rails
  )
  const result = drag({ x: 720, y: 180, alt: false })[0].value
  expect(leaves(result.layout)).toEqual([gap, right, source])
  expect(result.highlight).toEqual(
    measureLayout(result.layout, bounds).get(source.id)
  )
  expect(validLayout(result.layout)).toBe(true)
})

it('aligns corner and divider snaps with the same cell edge and gutter', () => {
  const end = snapEnd(177)
  expect(end).toBe(174)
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
  expect(occupied?.width).toBeCloseTo(114)
  expect(occupied?.height).toBeCloseTo(114)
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
    home: false,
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

it('keeps Home on the left in drag previews while other tabs can swap places', () => {
  const tabs = ['home', 'first', 'last'].map((id, i) => ({
    id,
    home: i === 0,
    box: { x: i * 100, y: 0, width: 96, height: 32 },
  }))
  const strip = { x: 0, y: 0, width: 296, height: 32 }
  const drag = (from: number, x: number) =>
    closest(
      tabCandidates(
        tabs,
        from,
        strip,
        from * 100 + 10
      )({ x, y: 16, alt: false })
    )?.value
  expect(drag(0, 210)?.index).toBe(0)
  expect(drag(2, 10)?.index).toBe(1)
  expect(drag(2, 10)?.offsets.get('home')).toBe(0)
})
