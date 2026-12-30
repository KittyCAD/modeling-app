import styles from './AreaHeader.module.css'
import { useGesture } from '@src/lib/dragging/useGesture'
import { snap, type Point } from '@src/lib/dragging/gesture'
import { detents, resizePanels } from '@src/lib/workspaces/geometry'
import type { ImperativePanelGroupHandle } from 'react-resizable-panels'
import type { RefObject } from 'react'
import type { Layout } from '@src/lib/workspaces/layout'

/** Adjacent panels exchange space. All intermediate sizes stay local to the panel group. */
export function Divider({
  group,
  horizontal,
  index,
  arranging,
  minimums,
  model,
  commit,
  track,
}: {
  group: RefObject<ImperativePanelGroupHandle | null>
  horizontal: boolean
  index: number
  arranging: boolean
  minimums: readonly number[]
  model: Layout
  track: (point?: Point) => void
  commit: (sizes: number[]) => void
}) {
  const begin = useGesture<number[]>(model)
  const axis = horizontal ? 'x' : 'y'
  const dimension = horizontal ? 'width' : 'height'
  return (
    <div
      tabIndex={0}
      role="slider"
      data-layout-divider=""
      aria-label="Resize Areas"
      aria-orientation={horizontal ? 'horizontal' : 'vertical'}
      aria-valuenow={Math.round(
        group.current
          ?.getLayout()
          .slice(0, index)
          .reduce((a, b) => a + b, 0) ?? 50
      )}
      className={
        styles.divider +
        ' ' +
        (horizontal ? 'cursor-col-resize' : 'cursor-row-resize')
      }
      onKeyDown={(e) => {
        const delta =
          e.key === (horizontal ? 'ArrowLeft' : 'ArrowUp')
            ? -1
            : e.key === (horizontal ? 'ArrowRight' : 'ArrowDown')
              ? 1
              : 0
        const initial = group.current?.getLayout()
        if (!initial || !delta) return
        e.preventDefault()
        commit(
          resizePanels(initial, index, delta * (e.shiftKey ? 10 : 1), minimums)
        )
      }}
      onPointerDown={(e) => {
        const panel = group.current
        const handle = e.currentTarget
        const surface = handle.closest('[data-layout-surface]')
        const parent = handle.parentElement
        if (!panel || !surface || !parent) return
        const initial = panel.getLayout()
        const origin = surface.getBoundingClientRect()[axis]
        const start = handle.getBoundingClientRect()[axis] - origin
        const span = Array.from(parent.children)
          .filter((el) => el.hasAttribute('data-panel'))
          .reduce((sum, el) => sum + el.getBoundingClientRect()[dimension], 0)
        if (!span) return
        const other = Array.from(
          surface.querySelectorAll('[role=slider][data-layout-divider]')
        )
          .filter(
            (el) =>
              el !== handle &&
              el.getAttribute('aria-orientation') ===
                handle.getAttribute('aria-orientation') &&
              !parent.contains(el)
          )
          .map((el) => el.getBoundingClientRect()[axis] - origin)
        const base =
          start -
          (initial.slice(0, index).reduce((a, b) => a + b, 0) * span) / 100
        const stops = detents(span, base, other, arranging).map((v) => v + base)
        if (minimums[index] === 0)
          stops.push(start + (initial[index] * span) / 100)
        if (minimums[index - 1] === 0)
          stops.push(start - (initial[index - 1] * span) / 100)
        const down = horizontal ? e.clientX : e.clientY
        let previous: number | undefined
        function sizes(point: Point) {
          const raw = start + point[axis] - down
          previous = point.alt
            ? undefined
            : snap(raw, stops, arranging ? 9 : 4, previous)
          return resizePanels(
            initial,
            index,
            (((previous ?? raw) - start) * 100) / span,
            minimums
          )
        }
        begin(e, {
          candidates: (p) => [{ key: 'resize', distance: 0, value: sizes(p) }],
          preview: (value, point) => {
            track(point)
            if (value) panel.setLayout(value)
          },
          clear: () => {
            track()
            if (group.current === panel) panel.setLayout(initial)
          },
          commit,
        })
      }}
    />
  )
}
