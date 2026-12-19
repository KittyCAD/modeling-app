import { useSignals } from '@preact/signals-react/runtime'
import { useFollowSession } from '@src/lib/zookeeper/useFollowSession'
import { useLayoutEffect, useRef } from 'react'

export function FollowOutline() {
  useSignals()
  const outline = useRef<HTMLDivElement>(null)
  const follow = useFollowSession()
  const active = follow?.following.value && follow.running.value
  useLayoutEffect(() => {
    const layer = outline.current
    const root = layer?.parentElement
    if (!active || !layer || !root) {
      return
    }
    const panes = [
      root.querySelector('[data-panel-id="left-toolbar"]'),
      root.querySelector('[data-panel-id="modeling-scene"]'),
    ].filter((pane): pane is Element => pane !== null)
    if (!panes.length) {
      return
    }
    const update = () => {
      const bounds = root.getBoundingClientRect()
      const rects = panes.map((pane) => pane.getBoundingClientRect())
      layer.style.inset = [
        Math.min(...rects.map((rect) => rect.top)) - bounds.top,
        bounds.right - Math.max(...rects.map((rect) => rect.right)),
        bounds.bottom - Math.max(...rects.map((rect) => rect.bottom)),
        Math.min(...rects.map((rect) => rect.left)) - bounds.left,
      ]
        .map((value) => `${value}px`)
        .join(' ')
      layer.style.opacity = '1'
    }
    const observer = new ResizeObserver(update)
    panes.forEach((pane) => observer.observe(pane))
    observer.observe(root)
    update()
    return () => {
      observer.disconnect()
      layer.style.opacity = '0'
    }
  }, [active])

  return (
    <div
      ref={outline}
      data-testid="follow-zookeeper-outline"
      aria-hidden="true"
      className="pointer-events-none absolute z-40 opacity-0 shadow-[inset_0_0_0_4px_var(--follow-accent),inset_0_0_36px_color-mix(in_srgb,var(--follow-accent)_45%,transparent)] [--follow-accent:theme(colors.ml-green)] transition-opacity duration-300"
    />
  )
}
