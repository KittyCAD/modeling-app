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

/** Discrete outcomes are measured once per gesture. Only placement inside a gap varies continuously. */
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
  // A layout containing only one occupied Area can be rearranged anywhere in its bounds.
  function freeParent(node: Layout): Layout | undefined {
    if (node.kind === 'area') return
    const occupied = leaves(node).filter((a) => a.areaId !== emptyId)
    if (occupied.length === 1 && occupied[0].id === source.id) return node
    for (const child of node.children) {
      const space = freeParent(child)
      if (space) return space
    }
  }
  const frame = freeParent(root)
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
  update: (next: Layout) => void
) {
  const surface = useRef<HTMLDivElement>(null)
  const preview = useSignal<{
    result: Preview
    source: string
    point: Point
  }>()
  const begin = useGesture<Preview>(layout)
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
    const candidates = layoutCandidates(
      layout,
      item,
      { x: 0, y: 0, width: box.width, height: box.height },
      hidden,
      {
        x: event.clientX - box.left,
        y: event.clientY - box.top,
        alt: event.altKey,
      },
      rails,
      adding
    )
    const local = (p: Point) => ({ ...p, x: p.x - box.left, y: p.y - box.top })
    const bounds = { x: 0, y: 0, width: box.width, height: box.height }
    const original = measureLayout(layout, bounds, hidden).get(item.id)
    const shrink = (point: Point) => {
      if (!original) return []
      const span = (start: number, size: number, position: number) => {
        const aligned = point.alt ? position : snapEnd(position)
        const value = Math.max(
          Math.min(size, grid - gutter),
          Math.min(size, aligned - start)
        )
        return size - value < Math.max(16, size * 0.05) ? size : value
      }
      const width = span(original.x, original.width, point.x)
      const height = span(original.y, original.height, point.y)
      const next =
        width === original.width && height === original.height
          ? layout
          : updateLayout(layout, item.id, () =>
              placeInSpace(item, original, { ...original, width, height })
            )
      return [
        {
          key: 'size',
          distance: 0,
          value: {
            layout: next,
            boxes: measureLayout(next, bounds, hidden),
            action: 'Resize',
          },
        },
      ]
    }
    begin(event, {
      candidates: (p) => (resize ? shrink(local(p)) : candidates(local(p))),
      preview: (result, p) => {
        track(p)
        preview.value = result
          ? { source: item.id, result, point: local(p) }
          : undefined
      },
      commit: (result) => {
        if (result.layout !== layout) update(result.layout)
      },
      clear: () => {
        track()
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
