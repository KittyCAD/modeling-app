import type { Rect } from '@src/lib/dragging/gesture'
import {
  empty,
  gutter,
  measureLayout,
  placeInSpace,
  type ExpandedSize,
} from '@src/lib/workspaces/geometry'
import {
  compactEmpty,
  emptyId,
  leaves,
  updateLayout,
  type Layout,
  type LayoutLeaf,
} from '@src/lib/workspaces/layout'

export const epsilon = 0.001
export const right = (r: Rect) => r.x + r.width
export const bottom = (r: Rect) => r.y + r.height

export function overlaps(a: Rect, b: Rect) {
  return (
    a.x < right(b) + gutter - epsilon &&
    b.x < right(a) + gutter - epsilon &&
    a.y < bottom(b) + gutter - epsilon &&
    b.y < bottom(a) + gutter - epsilon
  )
}

type Tile = { node: Layout; box: Rect }

// A pinwheel of rectangles has no straight cut. Only this local group needs
// two-dimensional positions. Include one trailing gutter in each fraction.
function interlocking(space: Rect, tiles: Tile[]): Layout {
  const width = space.width + gutter
  const height = space.height + gutter
  const frames = tiles.map(({ box }) => ({
    x: Math.max(0, (box.x - space.x) / width),
    y: Math.max(0, (box.y - space.y) / height),
    width: Math.min(1, (box.width + gutter) / width),
    height: Math.min(1, (box.height + gutter) / height),
  }))
  // Subtract the occupied frames so the remaining gaps still support Add Area.
  let gaps: Rect[] = [{ x: 0, y: 0, width: 1, height: 1 }]
  for (const frame of frames) {
    gaps = gaps.flatMap((gap) => {
      const x = Math.max(gap.x, frame.x),
        y = Math.max(gap.y, frame.y)
      const end = Math.min(right(gap), right(frame)),
        base = Math.min(bottom(gap), bottom(frame))
      if (end <= x || base <= y) return [gap]
      return [
        { ...gap, height: y - gap.y },
        { ...gap, y: base, height: bottom(gap) - base },
        { x: gap.x, y, width: x - gap.x, height: base - y },
        { x: end, y, width: right(gap) - end, height: base - y },
      ].filter((g) => g.width * width > gutter && g.height * height > gutter)
    })
  }
  const children = [...tiles.map((t) => t.node), ...gaps.map(() => empty())]
  return {
    kind: 'split',
    id: crypto.randomUUID(),
    direction: 'horizontal',
    children,
    sizes: children.map(() => 1),
    frames: [...frames, ...gaps],
  }
}

// Open panels divide the free space by weight. Reserve each ribbon's
// expanded size while keeping the visible panels in the same proportions.
function splitWeights(
  direction: ExpandedSize['direction'],
  children: Layout[],
  sizes: number[],
  expanded: ReadonlyMap<string, ExpandedSize>
) {
  if (!expanded.size) return sizes
  let open = 0
  let remaining = 0
  const restored = new Map<number, number>()
  for (const [i, child] of children.entries()) {
    const original = expanded.get(child.id)
    remaining += sizes[i]
    if (original?.direction === direction) {
      remaining -= original.size
      restored.set(i, original.size)
    } else open += sizes[i]
  }
  if (!restored.size || open <= 0 || remaining <= 0) return sizes
  return sizes.map((size, i) => restored.get(i) ?? size * (remaining / open))
}

// Group overlapping projections into bands. Every gap between bands is a
// legal cut, even if it runs across several of the old splits.
function partition(
  space: Rect,
  tiles: Tile[],
  horizontal: boolean,
  expanded: ReadonlyMap<string, ExpandedSize>
): Layout {
  if (tiles.length === 1) {
    const { node, box } = tiles[0]
    return placeInSpace(node, space, box)
  }
  for (const across of [horizontal, !horizontal]) {
    const axis = across ? 'x' : 'y'
    const length = across ? 'width' : 'height'
    const bands: { start: number; end: number; items: Tile[] }[] = []
    for (const tile of [...tiles].sort((a, b) => a.box[axis] - b.box[axis])) {
      const start = tile.box[axis],
        end = start + tile.box[length]
      const last = bands.at(-1)
      if (!last || start >= last.end + gutter - epsilon) {
        bands.push({ start, end, items: [tile] })
      } else {
        last.end = Math.max(last.end, end)
        last.items.push(tile)
      }
    }
    if (bands.length < 2) continue
    const children: Layout[] = []
    const sizes: number[] = []
    let offset = space[axis]
    function gap(size: number) {
      if (size > gutter + epsilon) {
        children.push(empty())
        sizes.push(size - gutter)
      }
    }
    for (const band of bands) {
      gap(band.start - offset)
      const size = band.end - band.start
      children.push(
        partition(
          { ...space, [axis]: band.start, [length]: size },
          band.items,
          !across,
          expanded
        )
      )
      sizes.push(size)
      offset = band.end + gutter
    }
    gap(space[axis] + space[length] + gutter - offset)
    const direction = across ? 'horizontal' : 'vertical'
    return {
      kind: 'split',
      id: crypto.randomUUID(),
      direction,
      children,
      sizes: splitWeights(direction, children, sizes, expanded),
    }
  }
  return interlocking(space, tiles)
}

export function measureAreaSpace(
  root: Layout,
  item: LayoutLeaf,
  bounds: Rect,
  hidden: ReadonlySet<string>
) {
  const rails = new Map<string, Rect>()
  const expanded = new Map<string, ExpandedSize>()
  const boxes = measureLayout(root, bounds, hidden, { rails, expanded })
  const obstacles = [...rails.values()]
  for (const leaf of leaves(root)) {
    const box = boxes.get(leaf.id)
    if (box && leaf.id !== item.id && leaf.areaId !== emptyId)
      obstacles.push(box)
  }
  const path: Layout[] = []
  function locate(node: Layout): boolean {
    if (
      node.id !== item.id &&
      (node.kind === 'area' || !node.children.some(locate))
    )
      return false
    path.push(node)
    return true
  }
  locate(root)

  function rebuild(target: Rect) {
    // Keep unaffected outer groups and the weights of their collapsed panels.
    const frame =
      path.find((node, i) => {
        const parent = path[i + 1]
        if (
          parent?.kind === 'split' &&
          (parent.frames ||
            leaves(parent).every(
              (a) => a.id === item.id || a.areaId === emptyId
            ))
        )
          return false
        const box = boxes.get(node.id)
        return (
          box &&
          box.x <= target.x + epsilon &&
          box.y <= target.y + epsilon &&
          right(box) >= right(target) - epsilon &&
          bottom(box) >= bottom(target) - epsilon
        )
      }) ?? root
    const space = boxes.get(frame.id)
    if (!space) return root
    const tiles: Tile[] = []
    const disabled: Layout[] = []
    function collect(node: Layout) {
      const box = boxes.get(node.id) ?? rails.get(node.id)
      if (!box) disabled.push(node)
      else if (node.id === item.id) tiles.push({ node, box: target })
      else if (node.kind === 'area') {
        if (node.areaId !== emptyId) tiles.push({ node, box })
      } else if (
        rails.has(node.id) ||
        (!path.includes(node) && !overlaps(box, target))
      ) {
        if (leaves(node).some((a) => a.areaId !== emptyId))
          tiles.push({ node, box })
      } else node.children.forEach(collect)
    }
    collect(frame)
    // Keep disabled placements with the dragged Area so re-enabling a
    // contribution cannot overwrite a visible neighbor or lose its settings.
    const source = tiles.find((t) => t.node.id === item.id)
    if (disabled.length && source) {
      source.node = {
        kind: 'split',
        id: crypto.randomUUID(),
        direction: frame.kind === 'split' ? frame.direction : 'horizontal',
        children: [source.node, ...disabled],
        sizes: [1, ...disabled.map(() => 1)],
      }
    }
    const next = partition(
      space,
      tiles,
      frame.kind === 'split' && frame.direction === 'horizontal',
      expanded
    )
    const projectedRails = new Map<string, Rect>()
    const measured = measureLayout(next, space, hidden, {
      rails: projectedRails,
    })
    const moved = tiles.some(({ node, box }) => {
      const actual = measured.get(node.id) ?? projectedRails.get(node.id)
      return (
        !actual ||
        Math.abs(actual.x - box.x) > epsilon ||
        Math.abs(actual.y - box.y) > epsilon ||
        Math.abs(actual.width - box.width) > epsilon ||
        Math.abs(actual.height - box.height) > epsilon
      )
    })
    return updateLayout(root, frame.id, () =>
      moved ? interlocking(space, tiles) : next
    )
  }

  function place(rect: Rect) {
    const start = boxes.get(item.id)
    if (
      !start ||
      (Math.abs(rect.x - start.x) < epsilon &&
        Math.abs(rect.y - start.y) < epsilon &&
        Math.abs(rect.width - start.width) < epsilon &&
        Math.abs(rect.height - start.height) < epsilon)
    ) {
      return { layout: root, boxes }
    }
    const layout = compactEmpty(rebuild(rect))
    return { layout, boxes: measureLayout(layout, bounds, hidden) }
  }

  return { boxes, obstacles, place }
}
