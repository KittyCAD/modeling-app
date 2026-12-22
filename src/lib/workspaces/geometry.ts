import { snap, type Rect } from '@src/lib/dragging/gesture'
import {
  emptyId,
  leaves,
  type Layout,
  updateLayout,
} from '@src/lib/workspaces/layout'
import { area } from '@src/lib/workspaces/presets'

export { emptyId } from '@src/lib/workspaces/layout'
// A grid step includes the gutter after each square. Split weights exclude it.
export const gutter = 6
export const railSize = 36
export const grid = 60
export const areaRadius = 10
export function snapEnd(position: number) {
  return Math.round((position + gutter) / grid) * grid - gutter
}
export function empty(id: string = crypto.randomUUID()) {
  return area(id, 'global', emptyId)
}
export function clearArea(root: Layout, id: string) {
  return updateLayout(root, id, () => empty(id))
}
export function contains(r: Rect, x: number, y: number) {
  return x >= r.x && y >= r.y && x < r.x + r.width && y < r.y + r.height
}

/** Measure prospective panel weights without creating Editors, scenes or React roots. */
export function measureLayout(
  root: Layout,
  bounds: Rect,
  hidden: ReadonlySet<string> = new Set(),
  rails?: Map<string, Rect>
) {
  const boxes = new Map<string, Rect>()
  function visit(node: Layout, box: Rect) {
    boxes.set(node.id, box)
    if (node.kind === 'area') return
    if (node.frames) {
      for (const [i, frame] of node.frames.entries()) {
        const child = node.children[i]
        const items = leaves(child).filter((a) => !hidden.has(a.areaId))
        if (!items.length) continue
        const rect = {
          x: box.x + frame.x * (box.width + gutter),
          y: box.y + frame.y * (box.height + gutter),
          width: Math.max(0, frame.width * (box.width + gutter) - gutter),
          height: Math.max(0, frame.height * (box.height + gutter) - gutter),
        }
        if (items.every((a) => a.collapsed)) rails?.set(child.id, rect)
        else visit(child, rect)
      }
      return
    }
    const horizontal = node.direction === 'horizontal'
    const length = horizontal ? box.width : box.height
    const parts = node.children
      .map((child, i) => {
        const items = leaves(child).filter((a) => !hidden.has(a.areaId))
        const visible = items.some((a) => !a.collapsed)
        return { child, weight: node.sizes[i], visible, items }
      })
      .filter((p) => p.items.length)
    const open = parts.filter((p) => p.visible)
    const free = Math.max(
      0,
      length -
        railSize * (parts.length - open.length) -
        gutter * Math.max(0, parts.length - 1)
    )
    const total = open.reduce((n, p) => n + p.weight, 0)
    let offset = 0
    for (const part of parts) {
      const size = part.visible
        ? free * (total ? part.weight / total : 1 / open.length)
        : railSize
      const childBox = horizontal
        ? { ...box, x: box.x + offset, width: size }
        : { ...box, y: box.y + offset, height: size }
      if (part.visible) visit(part.child, childBox)
      else rails?.set(part.child.id, childBox)
      offset += size + gutter
    }
  }
  visit(root, bounds)
  return boxes
}

export function detents(
  length: number,
  origin: number,
  align: readonly number[],
  arranging: boolean
) {
  const stops = [
    length / 4,
    length / 3,
    length / 2,
    (length * 2) / 3,
    (length * 3) / 4,
    ...align.map((v) => v - origin),
  ]
  if (arranging)
    for (
      let i = Math.ceil((origin + gutter) / grid) * grid - gutter;
      i < origin + length;
      i += grid
    )
      stops.push(i - origin)
  return stops
}

/** Surround a placement with at most four strips of negative space. */
export function placeInSpace(item: Layout, space: Rect, rect: Rect): Layout {
  function wrap(
    node: Layout,
    direction: 'horizontal' | 'vertical',
    before: number,
    size: number,
    after: number
  ): Layout {
    const children = [node],
      sizes = [size]
    if (before > gutter) {
      children.unshift(empty())
      sizes.unshift(before - gutter)
    }
    if (after > gutter) {
      children.push(empty())
      sizes.push(after - gutter)
    }
    return children.length === 1
      ? node
      : { kind: 'split', direction, id: crypto.randomUUID(), children, sizes }
  }
  const x = rect.x - space.x,
    y = rect.y - space.y
  return wrap(
    wrap(item, 'horizontal', x, rect.width, space.width - x - rect.width),
    'vertical',
    y,
    rect.height,
    space.height - y - rect.height
  )
}

export function floatInSpace(
  space: Rect,
  source: Rect,
  x: number,
  y: number,
  alt: boolean
): Rect {
  function axis(
    start: number,
    length: number,
    desired: number,
    center: number
  ) {
    const size = Math.min(
      length,
      Math.max(grid - gutter, alt ? desired : snapEnd(desired))
    )
    const raw = center - size / 2
    const pos = alt
      ? raw
      : snap(
          raw,
          [start, start + length - size, Math.round(raw / grid) * grid],
          9
        )
    const offset = Math.min(length - size, Math.max(0, pos - start))
    const before = offset < Math.max(12, length * 0.05) ? 0 : offset
    const after =
      length - offset - size < Math.max(12, length * 0.05)
        ? 0
        : length - offset - size
    return [start + before, length - before - after]
  }
  const [left, width] = axis(space.x, space.width, source.width, x)
  const [top, height] = axis(space.y, space.height, source.height, y)
  return { x: left, y: top, width, height }
}

/** Once the adjacent panel reaches its minimum the divider pushes the next one. */
export function resizePanels(
  initial: readonly number[],
  index: number,
  delta: number,
  minimums?: readonly number[]
) {
  const sizes = initial.slice()
  const direction = delta > 0 ? 1 : -1
  const receiver = direction > 0 ? index - 1 : index
  let remaining = Math.abs(delta)
  for (
    let i = receiver + direction;
    i >= 0 && i < sizes.length && remaining > 0;
    i += direction
  ) {
    const change = Math.min(
      remaining,
      Math.max(0, sizes[i] - (minimums?.[i] ?? 5))
    )
    sizes[i] -= change
    sizes[receiver] += change
    remaining -= change
  }
  return sizes
}
