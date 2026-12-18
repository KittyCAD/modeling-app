import {
  useLayoutEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from 'react'

export type Point = { x: number; y: number; alt: boolean }
export type Rect = { x: number; y: number; width: number; height: number }
export type Candidate<T> = { value: T; distance: number; key: string }

/** The current target keeps a small lead so tiny pointer movements don't flip a preview. */
export function closest<T>(
  options: readonly Candidate<T>[],
  previous?: string,
  resistance = 6
) {
  let best: Candidate<T> | undefined
  const score = (c: Candidate<T>) =>
    c.distance - (c.key === previous ? resistance : 0)
  for (const candidate of options)
    if (!best || score(candidate) < score(best)) best = candidate
  return best
}
export function snap(
  value: number,
  stops: readonly number[],
  radius: number,
  previous?: number
) {
  if (
    previous !== undefined &&
    stops.includes(previous) &&
    Math.abs(value - previous) < radius * 1.6
  )
    return previous
  const nearest = closest(
    stops.map((stop) => ({
      key: String(stop),
      value: stop,
      distance: Math.abs(value - stop),
    }))
  )
  return nearest && nearest.distance <= radius ? nearest.value : value
}

type Drag<T> = {
  candidates: (point: Point) => readonly Candidate<T>[]
  preview: (next: T | undefined, point: Point) => void
  commit: (result: T) => void
  clear: () => void
}

/** Pointer capture belongs to one gesture. Only a release over a valid candidate commits. */
export function useGesture<T>(model: unknown) {
  const cancel = useRef<() => void>(undefined)
  useLayoutEffect(() => () => cancel.current?.(), [model])
  return (e: ReactPointerEvent<HTMLElement>, drag: Drag<T>) => {
    if (e.button !== 0 || !e.isPrimary || e.ctrlKey || e.metaKey) return
    cancel.current?.()
    const target = e.currentTarget
    const id = e.pointerId
    const start = { x: e.clientX, y: e.clientY }
    const controller = new AbortController()
    const options = { signal: controller.signal }
    let moved = false
    let choice: Candidate<T> | undefined
    function finish() {
      controller.abort()
      cancel.current = undefined
      if (target.hasPointerCapture(id)) target.releasePointerCapture(id)
      if (moved) {
        drag.clear()
        const suppress = (event: MouseEvent) => {
          event.preventDefault()
          event.stopImmediatePropagation()
        }
        target.addEventListener('click', suppress, {
          once: true,
          capture: true,
        })
        const release = () =>
          target.removeEventListener('click', suppress, true)
        target.addEventListener('pointerdown', release, {
          once: true,
          capture: true,
        })
        setTimeout(() => {
          release()
          target.removeEventListener('pointerdown', release, true)
        }, 1000)
      }
    }
    function move(event: PointerEvent) {
      if (event.pointerId !== id) return
      const point = { x: event.clientX, y: event.clientY, alt: event.altKey }
      if (!moved && Math.hypot(point.x - start.x, point.y - start.y) < 5) return
      moved = true
      choice = closest(drag.candidates(point), choice?.key)
      drag.preview(choice?.value, point)
    }
    target.setPointerCapture(id)
    cancel.current = finish
    target.addEventListener('pointermove', move, options)
    target.addEventListener(
      'pointerup',
      (event: PointerEvent) => {
        if (event.pointerId !== id) return
        move(event)
        finish()
        if (moved && choice) drag.commit(choice.value)
      },
      options
    )
    for (const type of ['lostpointercapture', 'pointercancel'] as const)
      target.addEventListener(
        type,
        (event: PointerEvent) => {
          if (event.pointerId === id) finish()
        },
        options
      )
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          finish()
        }
      },
      options
    )
    window.addEventListener('blur', finish, options)
    window.addEventListener('resize', finish, options)
  }
}
