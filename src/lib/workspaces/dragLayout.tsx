import {
  linked,
  placeStatus,
  statusDestination,
  type Destination as StatusDestination,
  type StatusPlacement,
} from '@src/lib/workspaces/status'
import {
  companionsFor,
  type Companion,
} from '@src/lib/workspaces/registry/companions'
import type { Arrangement } from '@src/lib/workspaces/layout'
import styles from './AreaHeader.module.css'
import { useSignal } from '@preact/signals-react'
import { useSignals } from '@preact/signals-react/runtime'
import { useId, useRef, type PointerEvent } from 'react'
import {
  type Point,
  type Rect,
  type Candidate,
  useGesture,
} from '@src/lib/dragging/gesture'
import {
  empty,
  contains,
  emptyId,
  floatInSpace,
  grid,
  gutter,
  areaRadius,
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

type Preview = { layout: Layout; boxes: Map<string, Rect>; action: string }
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
 * “Declarative Dragging” (UIST 2026). https://declarative-dragging.github.io/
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
  const measure = (layout: Layout, action: string) => ({
    layout,
    action,
    boxes: measureLayout(layout, bounds, hidden),
  })
  const frame = freeParent(root, source)
  const space = frame && original.get(frame.id)
  const targets = leaves(root).flatMap((item) => {
    const box = original.get(item.id)
    if (!box || item.collapsed) return []
    const options =
      item.id === source.id || item.areaId === emptyId
        ? []
        : (adding ? edges : [...edges, 'swap' as const]).map((edge) => {
            const result = measure(
              adding && edge !== 'swap'
                ? insertArea(root, item.id, source, edge)
                : moveArea(base, source.id, item.id, edge),
              edge
            )
            const landing = result.boxes.get(source.id)
            return { result, edge, landing }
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
    const dx = (x - box.x) / box.width,
      dy = (y - box.y) / box.height
    const inset = { left: dx, right: 1 - dx, above: dy, below: 1 - dy, swap: 0 }
    return options.flatMap(({ result, landing, edge }) => {
      if (!landing) return []
      const c = center(landing)
      const distance =
        edge === 'swap' ? Math.hypot(dx - 0.5, dy - 0.5) : inset[edge]
      return [
        {
          key: item.id + edge,
          value: result,
          distance:
            distance * Math.min(box.width, box.height) +
            Math.hypot(x - c.x, y - c.y) * 0.08,
        },
      ]
    })
  }
}

export function useLayoutDrag(
  layout: Layout,
  hidden: ReadonlySet<string>,
  update: (next: Layout) => void,
  arrangement?: Arrangement,
  companions: readonly Companion[] = []
) {
  const surface = useRef<HTMLDivElement>(null)
  const preview = useSignal<{
    result: Preview
    source: string
    point: Point
  }>()
  type Pin = { placement: StatusPlacement; to: StatusDestination }
  const begin = useGesture<Preview | Pin>(layout)
  const pointer = useSignal<Point>()
  const track = (point?: Point) => {
    pointer.value = point
  }
  function start(
    event: PointerEvent<HTMLElement>,
    item: LayoutLeaf,
    resize = false,
    adding = false
  ) {
    const box = surface.current?.getBoundingClientRect()
    if (!box) return
    const rails = new Map<string, Rect>()
    for (const el of surface.current?.querySelectorAll<HTMLElement>(
      '[data-rail-id]'
    ) ?? []) {
      const r = el.getBoundingClientRect()
      if (el.dataset.railId)
        rails.set(el.dataset.railId, {
          x: r.left - box.left,
          y: r.top - box.top,
          width: r.width,
          height: r.height,
        })
    }
    const local = (p: Point) => ({ ...p, x: p.x - box.left, y: p.y - box.top })
    const bounds = { x: 0, y: 0, width: box.width, height: box.height }
    const grab = local({
      x: event.clientX,
      y: event.clientY,
      alt: event.altKey,
    })
    const candidates = resize
      ? cornerResize(layout, item, bounds, hidden, grab)
      : layoutCandidates(layout, item, bounds, hidden, grab, rails, adding)
    const companion =
      !resize && !adding && arrangement?.arranging.peek()
        ? companionsFor(companions, item)[0]
        : undefined
    begin(event, {
      candidates: (p) => {
        const target = arrangement?.statusTarget.peek()
        if (companion && target) {
          const to = statusDestination(p, target.element)
          if (to)
            return [
              {
                key: 'pin',
                distance: 0,
                value: { placement: linked(item, companion.id), to },
              },
            ]
        }
        return candidates(local(p))
      },
      preview: (result, p) => {
        track(p)
        if (arrangement)
          arrangement.dropPreview.value =
            result && 'placement' in result ? result : undefined
        preview.value =
          result && 'layout' in result
            ? { source: item.id, result, point: local(p) }
            : undefined
      },
      commit: (result) => {
        if ('placement' in result) {
          const target = arrangement?.statusTarget.peek()
          if (target)
            arrangement?.setStatus(
              placeStatus(target.layout, result.placement, result.to)
            )
        } else if (result.layout !== layout) update(result.layout)
      },
      clear: () => {
        track()
        if (arrangement) arrangement.dropPreview.value = undefined
        preview.value = undefined
      },
    })
  }
  const startNew = (event: PointerEvent<HTMLElement>, item: LayoutLeaf) =>
    start(event, item, false, true)
  return { surface, preview, start, startNew, pointer, track }
}

export function Grid({
  preview: current,
  labels,
}: {
  preview: ReturnType<typeof useLayoutDrag>['preview']
  labels: Map<string, string>
}) {
  useSignals()
  const preview = current.value
  const pattern = useId()
  const cell = grid - gutter
  return (
    <div
      aria-hidden
      className={`pointer-events-none absolute inset-0 overflow-hidden ${preview ? 'z-40 ' + styles.canvasColor : '-z-10'}`}
    >
      <svg
        className={`absolute inset-0 h-full w-full ${styles.pattern}`}
        aria-hidden
      >
        <defs>
          <pattern
            id={pattern}
            width={grid}
            height={grid}
            patternUnits="userSpaceOnUse"
          >
            <rect
              className={styles.cell}
              x={0.5}
              y={0.5}
              width={cell - 1}
              height={cell - 1}
              rx={areaRadius - 0.5}
            />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${pattern})`} />
      </svg>
      {preview && (
        <>
          {leaves(preview.result.layout).map((item) => {
            const r = preview.result.boxes.get(item.id)
            if (!r || item.areaId === emptyId) return null
            return (
              <div
                key={item.id}
                className={
                  styles.tile +
                  ' absolute grid place-items-center overflow-hidden border text-sm font-medium motion-safe:transition-all motion-safe:duration-150 ' +
                  (item.id === preview.source ? styles.destination : 'b-4 bg-2')
                }
                style={{
                  left: r.x,
                  top: r.y,
                  width: r.width,
                  height: r.height,
                }}
              >
                {labels.get(item.areaId) ?? item.areaId}
              </div>
            )
          })}
          <div
            className="absolute rounded-md bg-primary px-2 py-1 text-xs capitalize text-white shadow"
            style={{
              left: 'clamp(0px,' + (preview.point.x + 10) + 'px,100% - 8rem)',
              top: 'clamp(0px,' + (preview.point.y + 10) + 'px,100% - 2rem)',
            }}
          >
            {labels.get(
              leaves(preview.result.layout).find((a) => a.id === preview.source)
                ?.areaId ?? ''
            )}{' '}
            · {preview.result.action}
          </div>
        </>
      )}
    </div>
  )
}
