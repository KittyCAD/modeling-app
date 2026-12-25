import {
  snap,
  type Candidate,
  type Point,
  type Rect,
} from '@src/lib/dragging/gesture'
import type { Preview } from '@src/lib/workspaces/areaDrag'
import { grid, gutter, snapEnd } from '@src/lib/workspaces/geometry'
import {
  bottom,
  epsilon,
  measureAreaSpace,
  overlaps,
  right,
} from '@src/lib/workspaces/areaSpace'
import type { Layout, LayoutLeaf } from '@src/lib/workspaces/layout'

export const resizeHandles = [
  'left',
  'right',
  'top',
  'bottom',
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
] as const
export type ResizeHandle = (typeof resizeHandles)[number]

// The opposite corner stays fixed. Each obstacle limits width, height, or
// either one for a diagonal collision. Try the closest legal corner.
function resizeRect(
  start: Rect,
  bounds: Rect,
  obstacles: Rect[],
  handle: ResizeHandle,
  grab: Point,
  point: Point
): Rect {
  const left = handle.includes('left')
  const top = handle.includes('top')
  const fixedX = left ? right(start) : start.x
  const fixedY = top ? bottom(start) : start.y
  const dx = left || handle.includes('right') ? point.x - grab.x : 0
  const dy = top || handle.includes('bottom') ? point.y - grab.y : 0
  function size(
    fixed: number,
    length: number,
    delta: number,
    reverse: boolean,
    limit: number,
    stops: number[]
  ) {
    if (Math.abs(delta) < 5) return length
    const sign = reverse ? -1 : 1
    const raw = fixed + sign * length + delta
    const max = sign * (limit - fixed)
    // A neighboring edge can sit between grid lines. Let the last few
    // pixels close that gap even when the nearest grid line falls short.
    const aligned = snap(raw, [limit, ...stops], point.alt ? gutter : 10)
    const edge =
      point.alt || aligned !== raw || stops.includes(raw)
        ? aligned
        : reverse
          ? Math.round(raw / grid) * grid
          : snapEnd(raw)
    const value = sign * (edge - fixed)
    if (sign * (limit - raw) <= gutter || max - value <= gutter) return max
    const clamped = Math.max(Math.min(length, grid - gutter), value)
    return sign * delta > 0
      ? Math.max(length, clamped)
      : Math.min(length, clamped)
  }
  const width = size(
    fixedX,
    start.width,
    dx,
    left,
    left ? bounds.x : right(bounds),
    obstacles
      .filter(
        (b) =>
          b.y < bottom(start) + gutter - epsilon &&
          bottom(b) + gutter > start.y + epsilon
      )
      .map((b) => (left ? right(b) + gutter : b.x - gutter))
  )
  const height = size(
    fixedY,
    start.height,
    dy,
    top,
    top ? bounds.y : bottom(bounds),
    obstacles
      .filter(
        (b) =>
          b.x < right(start) + gutter - epsilon &&
          right(b) + gutter > start.x + epsilon
      )
      .map((b) => (top ? bottom(b) + gutter : b.y - gutter))
  )
  const rect = (w: number, h: number) => ({
    x: left ? fixedX - w : fixedX,
    y: top ? fixedY - h : fixedY,
    width: w,
    height: h,
  })
  const wanted = rect(width, height)
  const blocked = obstacles
    .filter((b) => overlaps(wanted, b))
    .map((b) => ({
      w: (left ? fixedX - right(b) : b.x - fixedX) - gutter,
      h: (top ? fixedY - bottom(b) : b.y - fixedY) - gutter,
    }))
  let best = start
  let distance = Infinity
  for (const w of [width, ...blocked.map((b) => b.w)]) {
    if (w < Math.min(width, start.width) - epsilon) continue
    let h = height
    for (const b of blocked) if (w > b.w + epsilon) h = Math.min(h, b.h)
    if (h < Math.min(height, start.height) - epsilon) continue
    const d = Math.hypot(width - w, height - h)
    if (d < distance) {
      distance = d
      best = rect(w, h)
    }
  }
  return best
}

export function areaResize(
  root: Layout,
  item: LayoutLeaf,
  bounds: Rect,
  hidden: ReadonlySet<string>,
  grab: Point,
  handle: ResizeHandle
) {
  const { boxes, obstacles, place } = measureAreaSpace(
    root,
    item,
    bounds,
    hidden
  )
  const start = boxes.get(item.id)
  return (point: Point): Candidate<Preview>[] => {
    if (!start) return []
    const rect = resizeRect(start, bounds, obstacles, handle, grab, point)
    const { layout, boxes: projected } = place(rect)
    return [
      {
        key: 'size',
        distance: 0,
        value: {
          layout,
          boxes: projected,
          highlight: projected.get(item.id),
          action: 'Resize',
        },
      },
    ]
  }
}
