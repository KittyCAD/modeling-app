import { createGesture, type Drag } from '@src/lib/dragging/gesture'

/** Capture one pointer and release all listeners when the gesture ends. */
export function capturePointer<T>(
  target: HTMLElement,
  e: PointerEvent,
  drag: Drag<T>,
  onFinish: () => void
) {
  const id = e.pointerId
  const start = { x: e.clientX, y: e.clientY }
  const controller = new AbortController()
  const options = { signal: controller.signal }
  const gesture = createGesture(start, drag)
  function cleanup() {
    if (controller.signal.aborted) return
    controller.abort()
    onFinish()
    if (target.hasPointerCapture(id)) target.releasePointerCapture(id)
    if (gesture.moved) {
      const suppress = (event: MouseEvent) => {
        event.preventDefault()
        event.stopImmediatePropagation()
      }
      target.addEventListener('click', suppress, {
        once: true,
        capture: true,
      })
      const release = () => target.removeEventListener('click', suppress, true)
      target.addEventListener('pointerdown', release, {
        once: true,
        capture: true,
      })
      // zds-performance-exception: resource-cleanup -- Remove the drag click guard if the browser never sends a click or another pointerdown.
      setTimeout(() => {
        release()
        target.removeEventListener('pointerdown', release, true)
      }, 1000)
    }
  }
  function finish() {
    cleanup()
    gesture.cancel()
  }
  const point = (event: PointerEvent) => ({
    x: event.clientX,
    y: event.clientY,
    alt: event.altKey,
  })
  function move(event: PointerEvent) {
    if (event.pointerId === id) gesture.move(point(event))
  }
  target.setPointerCapture(id)
  target.addEventListener('pointermove', move, options)
  target.addEventListener(
    'pointerup',
    (event: PointerEvent) => {
      if (event.pointerId !== id) return
      try {
        gesture.release(point(event))
      } finally {
        cleanup()
      }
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
  return finish
}
