import {
  prepareDrag,
  type Candidate,
  type Point,
  type Rect,
} from '@src/lib/dragging/gesture'
import {
  empty,
  contains,
  emptyId,
  floatInSpace,
  grid,
  gutter,
  snapEnd,
  measureLayout,
  placeInSpace,
} from '@src/lib/workspaces/geometry'
import {
  leaves,
  updateLayout,
  type Layout,
  type LayoutLeaf,
} from '@src/lib/workspaces/layout'
import { edges, moveArea, insertArea } from '@src/lib/workspaces/layoutEdits'

export type Preview = {
  layout: Layout
  boxes: Map<string, Rect>
  action: string
}
const center = (r: Rect) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })

// A layout containing only one occupied Area can be rearranged anywhere in its bounds.
function freeParent(node: Layout, source: LayoutLeaf): Layout | undefined {
  if (node.kind === 'area') return
  const occupied = leaves(node).filter((a) => a.areaId !== emptyId)
  if (occupied.length === 1 && occupied[0].id === source.id) return node
  for (const child of node.children) {
    const space = freeParent(child, source)
    if (space) return space
  }
}

export function cornerResize(
  root: Layout,
  item: LayoutLeaf,
  bounds: Rect,
  hidden: ReadonlySet<string>,
  grab: Point
) {
  const boxes = measureLayout(root, bounds, hidden)
  const frame = freeParent(root, item) ?? item
  const space = boxes.get(frame.id)
  const original = boxes.get(item.id)
  return (point: Point): Candidate<Preview>[] => {
    if (!space || !original) return []
    function span(start: number, size: number, limit: number, delta: number) {
      if (Math.abs(delta) < 5) return size
      const end = start + size + delta
      const max = limit - start
      const value = Math.max(
        Math.min(size, grid - gutter),
        (point.alt ? end : snapEnd(end)) - start
      )
      return end >= limit - 10 || max - value < Math.max(16, max * 0.05)
        ? max
        : value
    }
    const width = span(
      original.x,
      original.width,
      space.x + space.width,
      point.x - grab.x
    )
    const height = span(
      original.y,
      original.height,
      space.y + space.height,
      point.y - grab.y
    )
    const layout =
      width === original.width && height === original.height
        ? root
        : updateLayout(root, frame.id, () =>
            placeInSpace(item, space, { ...original, width, height })
          )
    return [
      {
        key: 'size',
        distance: 0,
        value: {
          layout,
          boxes: measureLayout(layout, bounds, hidden),
          action: 'Resize',
        },
      },
    ]
  }
}

/**
 * Inspired by Joshua Horowitz, Andrew Blinn, and Jeffrey Heer,
 * “Declarative Dragging” (UIST ’26, Article 168).
 * https://doi.org/10.1145/3830398.3830556
 * Interactive examples: https://declarative-dragging.github.io/
 *
 * For each possible split or swap, `measureLayout` predicts where the dragged
 * Area would land without mounting another Editor or scene. We measure these
 * layouts once per gesture and use their geometry to rank and preview drops.
 * Placement inside a gap follows the pointer continuously.
 */
export function layoutCandidates(
  root: Layout,
  source: LayoutLeaf,
  bounds: Rect,
  hidden: ReadonlySet<string>,
  grab?: Point,
  rails: ReadonlyMap<string, Rect> = new Map(),
  adding = false
) {
  const original = measureLayout(root, bounds, hidden)
  const start = original.get(source.id) ?? rails.get(source.id)
  const lifted = source.collapsed ? { ...source, collapsed: false } : source
  const base = source.collapsed
    ? updateLayout(root, source.id, () => lifted)
    : root
  const measure = <A extends string>(layout: Layout, action: A) => ({
    layout,
    action,
    boxes: measureLayout(layout, bounds, hidden),
  })
  const frame = freeParent(root, source)
  const space = frame && original.get(frame.id)
  const targets = leaves(root).flatMap((item) => {
    const box = original.get(item.id)
    if (!box || item.collapsed) return []
    const actions =
      item.id === source.id || item.areaId === emptyId
        ? []
        : adding
          ? edges
          : [...edges, 'swap' as const]
    const options = prepareDrag({
      actions,
      project(action) {
        const layout =
          adding && action !== 'swap'
            ? insertArea(root, item.id, source, action)
            : moveArea(base, source.id, item.id, action)
        const result = measure(layout, action)
        const landing = result.boxes.get(source.id)
        if (!landing) return
        return { key: item.id + action, value: result, landing }
      },
      distance({ x, y }, { landing, value }) {
        const dx = (x - box.x) / box.width
        const dy = (y - box.y) / box.height
        const inset = {
          left: dx,
          right: 1 - dx,
          above: dy,
          below: 1 - dy,
          swap: Math.hypot(dx - 0.5, dy - 0.5),
        }
        const c = center(landing)
        return (
          inset[value.action] * Math.min(box.width, box.height) +
          Math.hypot(x - c.x, y - c.y) * 0.08
        )
      },
    })
    return [{ item, box, options }]
  })
  return (point: Point): Candidate<Preview>[] => {
    const { x, y } = point
    const target = targets.find((t) => contains(t.box, x, y))
    if (adding && target?.item.areaId === emptyId) {
      const layout = updateLayout(root, target.item.id, () => source)
      return [
        { key: target.item.id, value: measure(layout, 'Add'), distance: 0 },
      ]
    }
    if (!start && !adding) return []
    if (!adding)
      for (const [id, rail] of rails) {
        if (id === source.id || !contains(rail, x, y)) continue
        return [
          {
            key: id,
            distance: 0,
            value: measure(moveArea(root, source.id, id, 'swap'), 'Swap'),
          },
        ]
      }
    if (start && !source.collapsed && space && frame && contains(space, x, y)) {
      const rect = floatInSpace(
        space,
        start,
        grab ? x - grab.x + start.x + start.width / 2 : x,
        grab ? y - grab.y + start.y + start.height / 2 : y,
        point.alt
      )
      const next = updateLayout(root, frame.id, () =>
        placeInSpace(source, space, rect)
      )
      return [{ key: frame.id, distance: 0, value: measure(next, 'Move') }]
    }
    if (!target) return []
    const { item, box, options } = target
    if (item.id === source.id)
      return [
        { key: 'stay', distance: 0, value: measure(root, 'Keep position') },
      ]
    if (start && item.areaId === emptyId) {
      const rect = floatInSpace(box, start, x, y, point.alt)
      const replace = updateLayout(
        updateLayout(root, source.id, () => empty()),
        item.id,
        () => placeInSpace(lifted, box, rect)
      )
      return [
        {
          key: item.id,
          distance: 0,
          value: measure(replace, 'Place in space'),
        },
      ]
    }
    return options(point)
  }
}
