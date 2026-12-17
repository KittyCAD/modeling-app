import styles from './AreaHeader.module.css'
import { useSignal } from '@preact/signals-react'
import { useSignals } from '@preact/signals-react/runtime'
import { useId, useRef, type PointerEvent } from 'react'
import type { Point, Rect } from '@src/lib/dragging/gesture'
import { useGesture } from '@src/lib/dragging/useGesture'
import {
  cornerResize,
  layoutCandidates,
  type Preview,
} from '@src/lib/workspaces/areaDrag'
import { emptyId, grid, gutter, areaRadius } from '@src/lib/workspaces/geometry'
import {
  leaves,
  type Layout,
  type LayoutLeaf,
} from '@src/lib/workspaces/layout'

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
    begin(event, {
      candidates: (point) => candidates(local(point)),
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
                  ' absolute grid place-items-center overflow-hidden border text-sm font-medium motion-safe:transition-[left,top,width,height] motion-safe:duration-75 motion-safe:ease-out ' +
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
