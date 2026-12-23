import styles from './AreaHeader.module.css'
import { CustomIcon } from '@src/components/CustomIcon'
import { useSignal } from '@preact/signals-react'
import { useSignals } from '@preact/signals-react/runtime'
import { useId, useRef, type PointerEvent } from 'react'
import type { Point, Rect } from '@src/lib/dragging/gesture'
import { useGesture } from '@src/lib/dragging/useGesture'
import { layoutCandidates, type Preview } from '@src/lib/workspaces/areaDrag'
import {
  grid,
  gutter,
  areaRadius,
  railSize,
} from '@src/lib/workspaces/geometry'
import { areaResize, type ResizeHandle } from '@src/lib/workspaces/areaResize'
import type { Layout, LayoutLeaf } from '@src/lib/workspaces/layout'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'

export function useLayoutDrag(
  layout: Layout,
  hidden: ReadonlySet<string>,
  update: (next: Layout) => void
) {
  const surface = useRef<HTMLDivElement>(null)
  const preview = useSignal<{
    result: Preview | undefined
    source: LayoutLeaf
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
    resize?: ResizeHandle,
    adding = false
  ) {
    const box = surface.current?.getBoundingClientRect()
    if (!box) return
    const origin = event.currentTarget.closest<HTMLElement>(
      '[data-area-id], [data-rail-id]'
    )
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
      ? areaResize(layout, item, bounds, hidden, grab, resize)
      : layoutCandidates(layout, item, bounds, hidden, grab, rails, adding)
    begin(event, {
      candidates: (point) => candidates(local(point)),
      preview: (result, p) => {
        track(p)
        if (origin) origin.dataset.dragSource ??= ''
        preview.value = { source: item, result, point: local(p) }
      },
      commit: (result) => {
        if (result.layout !== layout) update(result.layout)
      },
      clear: () => {
        if (origin) delete origin.dataset.dragSource
        track()
        preview.value = undefined
      },
    })
  }
  const startNew = (event: PointerEvent<HTMLElement>, item: LayoutLeaf) =>
    start(event, item, undefined, true)
  function resize(
    item: LayoutLeaf,
    handle: ResizeHandle,
    x: number,
    y: number
  ) {
    const box = surface.current?.getBoundingClientRect()
    if (!box) return
    const origin = { x: 0, y: 0, alt: false }
    const bounds = { x: 0, y: 0, width: box.width, height: box.height }
    const next = areaResize(
      layout,
      item,
      bounds,
      hidden,
      origin,
      handle
    )({ x, y, alt: false })[0]?.value.layout
    if (next && next !== layout) update(next)
  }
  return { surface, preview, start, startNew, pointer, track, resize }
}

export function Grid({
  preview,
  areas,
}: {
  preview: ReturnType<typeof useLayoutDrag>['preview']
  areas: readonly AreaContribution[]
}) {
  const pattern = useId()
  const cell = grid - gutter
  return (
    <>
      <svg
        className={`pointer-events-none absolute inset-0 -z-10 h-full w-full ${styles.pattern}`}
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
      <DragPreview preview={preview} areas={areas} />
    </>
  )
}

// Leave the perimeter ribbons visible even when dragging along the canvas edge.
const labelInset = railSize + gutter
function labelOffset(position: number, dimension: '100cqw' | '100cqh') {
  return `clamp(${labelInset}px, ${position + 12}px, ${dimension} - 100% - ${labelInset}px)`
}

function DragPreview({
  preview,
  areas,
}: {
  preview: ReturnType<typeof useLayoutDrag>['preview']
  areas: readonly AreaContribution[]
}) {
  useSignals()
  const current = preview.value
  if (!current) return null
  const { source, result, point } = current
  const area = areas.find(
    (a) => a.id === source.areaId && a.scope === source.scope
  )
  const rect = result?.highlight
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 z-40 overflow-hidden"
    >
      {rect && (
        <div
          className={styles.destination}
          style={{
            left: rect.x,
            top: rect.y,
            width: rect.width,
            height: rect.height,
          }}
        />
      )}
      <div
        className="absolute left-0 top-0 flex w-max items-center gap-1.5 rounded-md bg-primary px-2 py-1.5 text-xs font-medium text-white shadow"
        style={{
          maxWidth: `calc(100% - ${2 * labelInset}px)`,
          transform: `translate(${labelOffset(point.x, '100cqw')}, ${labelOffset(point.y, '100cqh')})`,
        }}
      >
        <CustomIcon
          name={area?.icon ?? 'layout'}
          className="h-4 w-4 shrink-0"
        />
        <span className="truncate">{area?.label ?? source.areaId}</span>
        {result && (
          <span className="shrink-0 capitalize">· {result.action}</span>
        )}
      </div>
    </div>
  )
}
