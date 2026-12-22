import {
  closest,
  prepareDrag,
  snap,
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
  measureLayout,
  placeInSpace,
} from '@src/lib/workspaces/geometry'
import {
  bottom,
  epsilon,
  measureAreaSpace,
  overlaps,
  right,
} from '@src/lib/workspaces/areaSpace'
import {
  leaves,
  updateLayout,
  type Layout,
  type LayoutLeaf,
} from '@src/lib/workspaces/layout'
import {
  edges,
  moveArea,
  insertArea,
  type Destination,
} from '@src/lib/workspaces/layoutEdits'

export type Preview = {
  layout: Layout
  boxes: Map<string, Rect>
  highlight?: Rect
  action: string
}
const center = (r: Rect) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })

// A split highlights the chosen half of the current panel, even if removing the
// source will resize that panel when the user releases the pointer.
function dropRegion(box: Rect, action: Destination): Rect {
  const { x, y, width, height } = box
  switch (action) {
    case 'left':
      return { ...box, width: width / 2 }
    case 'right':
      return { ...box, x: x + width / 2, width: width / 2 }
    case 'above':
      return { ...box, height: height / 2 }
    case 'below':
      return { ...box, y: y + height / 2, height: height / 2 }
    case 'swap':
      return box
  }
}

// If the grab offset would put the Area through a neighbor, the nearest
// legal position will touch a workspace edge or one of the obstacles.
function moveInSpace(
  start: Rect,
  bounds: Rect,
  obstacles: Rect[],
  grab?: Point
) {
  function axis(key: 'x' | 'y') {
    const size = key === 'x' ? start.width : start.height
    const origin = bounds[key]
    const end = (key === 'x' ? right(bounds) : bottom(bounds)) - size
    const offset = grab ? grab[key] - start[key] : size / 2
    const stops = obstacles
      .flatMap((r) => [
        r[key] - size - gutter,
        (key === 'x' ? right(r) : bottom(r)) + gutter,
      ])
      .filter((v) => v >= origin - epsilon && v <= end + epsilon)
    return (point: Point) => {
      // Only offer drops under the pointer, including exact fits in tight gaps.
      const low = Math.max(origin, point[key] - size)
      const high = Math.min(end, point[key])
      const raw = point[key] - offset
      const desired =
        point.alt || Math.abs(raw - start[key]) < epsilon
          ? raw
          : snap(raw, [origin, end, Math.round(raw / grid) * grid, ...stops], 9)
      return [
        Math.max(low, Math.min(high, desired)),
        ...stops.filter((v) => v >= low - epsilon && v <= high + epsilon),
      ]
    }
  }
  const horizontal = axis('x')
  const vertical = axis('y')
  return (point: Point) => {
    const lefts = horizontal(point)
    const tops = vertical(point)
    let best: Rect | undefined
    let distance = Infinity
    for (const x of lefts) {
      for (const y of tops) {
        const d = (x - lefts[0]) ** 2 + (y - tops[0]) ** 2
        if (d >= distance) continue
        const rect = { ...start, x, y }
        if (obstacles.some((b) => overlaps(rect, b))) continue
        if (!d) return rect
        best = rect
        distance = d
      }
    }
    return best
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
  const {
    boxes: original,
    obstacles,
    place,
  } = measureAreaSpace(root, source, bounds, hidden)
  const start = original.get(source.id) ?? rails.get(source.id)
  const lifted = source.collapsed ? { ...source, collapsed: false } : source
  const base = source.collapsed
    ? updateLayout(root, source.id, () => lifted)
    : root
  const measure = <A extends string>(
    layout: Layout,
    action: A,
    region?: Rect
  ) => {
    const boxes = measureLayout(layout, bounds, hidden)
    return { layout, action, boxes, highlight: region ?? boxes.get(source.id) }
  }
  const move =
    start && !source.collapsed && !adding
      ? moveInSpace(start, bounds, obstacles, grab)
      : undefined
  const targets = leaves(root).flatMap((item) => {
    const box = item.collapsed ? rails.get(item.id) : original.get(item.id)
    if (!box || (item.collapsed && adding)) return []
    let actions: readonly Destination[] = []
    if (item.id !== source.id && item.areaId !== emptyId) {
      if (item.collapsed) actions = ['swap']
      else actions = adding ? edges : [...edges, 'swap']
    }
    const options = prepareDrag({
      actions,
      project(action) {
        const layout =
          adding && action !== 'swap'
            ? insertArea(root, item.id, source, action)
            : moveArea(item.collapsed ? root : base, source.id, item.id, action)
        const result = measure(layout, action, dropRegion(box, action))
        // A swap between collapsed Areas has no expanded landing rectangle.
        const landing = item.collapsed ? box : result.boxes.get(source.id)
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
    if (!contains(bounds, x, y)) return []
    const target = targets.find((t) => contains(t.box, x, y))
    if (adding && target?.item.areaId === emptyId) {
      const layout = updateLayout(root, target.item.id, () => source)
      return [
        { key: target.item.id, value: measure(layout, 'Add'), distance: 0 },
      ]
    }
    if (!start && !adding) return []
    if (
      move &&
      (!target ||
        target.item.id === source.id ||
        target.item.areaId === emptyId)
    ) {
      const rect = move(point)
      if (rect) {
        const result = place(rect)
        if (result.layout !== root) {
          return [
            {
              key: 'move',
              distance: 0,
              value: {
                ...result,
                highlight: result.boxes.get(source.id),
                action: 'Move',
              },
            },
          ]
        }
      }
      if (target?.item.areaId === emptyId) {
        return [
          {
            key: 'blocked',
            distance: 0,
            value: { layout: root, boxes: original, action: 'No room' },
          },
        ]
      }
    }
    if (!target) {
      // Let the gesture's existing 6px preference hold the previous edge while
      // crossing a divider. Inside a panel only its own targets can win.
      return targets.flatMap(({ box, options }) => {
        const px = Math.max(box.x, Math.min(x, box.x + box.width))
        const py = Math.max(box.y, Math.min(y, box.y + box.height))
        const distance = Math.hypot(x - px, y - py)
        if (distance > gutter) return []
        const edge = closest(options({ ...point, x: px, y: py }))
        return edge ? [{ ...edge, distance }] : []
      })
    }
    const { item, box, options } = target
    if (item.id === source.id)
      return [
        {
          key: 'stay',
          distance: 0,
          value: { layout: root, boxes: original, action: 'Keep position' },
        },
      ]
    if (start && source.collapsed && item.areaId === emptyId) {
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
