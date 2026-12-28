import { selectionMode, type PickWindow } from '@src/lib/areaSelection/picking'

/** The viewport owns pointer capture and camera gestures. A drag consumes only its own release. */
export function attachSelectionBox(
  canvas: HTMLElement,
  options: {
    begin: (
      event: PointerEvent
    ) => ((window: PickWindow, additive: boolean) => void) | undefined
    cameraMoved: () => boolean
    cancel: () => void
  }
) {
  let drag:
    | {
        id: number
        x: number
        y: number
        commit: (window: PickWindow, additive: boolean) => void
        box?: HTMLElement
        cancelled?: boolean
      }
    | undefined
  function reset() {
    drag?.box?.remove()
    drag = undefined
  }
  function down(e: PointerEvent) {
    if (
      drag ||
      e.button !== 0 ||
      e.defaultPrevented ||
      e.pointerType === 'touch'
    )
      return
    const commit = options.begin(e)
    if (commit) drag = { id: e.pointerId, x: e.clientX, y: e.clientY, commit }
  }
  function move(e: PointerEvent) {
    if (!drag || drag.id !== e.pointerId || drag.cancelled) return
    if (options.cameraMoved()) {
      reset()
      return
    }
    if (!drag.box && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5)
      return
    const bounds = canvas.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return
    const x = Math.max(bounds.left, Math.min(bounds.right, e.clientX))
    const y = Math.max(bounds.top, Math.min(bounds.bottom, e.clientY))
    const left = Math.min(drag.x, x),
      right = Math.max(drag.x, x),
      top = Math.min(drag.y, y),
      bottom = Math.max(drag.y, y)
    const mode = selectionMode(drag.x, x)
    if (!drag.box) {
      drag.box = canvas.ownerDocument.createElement('div')
      drag.box.className =
        'pointer-events-none fixed z-50 border border-primary bg-primary/10'
      canvas.ownerDocument.body.append(drag.box)
    }
    Object.assign(drag.box.style, {
      left: left + 'px',
      top: top + 'px',
      width: right - left + 'px',
      height: bottom - top + 'px',
      borderStyle: mode === 'contained' ? 'solid' : 'dashed',
    })
    return {
      mode,
      left: (left - bounds.left) / bounds.width,
      right: (right - bounds.left) / bounds.width,
      top: (top - bounds.top) / bounds.height,
      bottom: (bottom - bounds.top) / bounds.height,
    }
  }
  function up(e: PointerEvent) {
    if (!drag || drag.id !== e.pointerId) return false
    const current = drag
    const area = move(e)
    reset()
    if (area && !e.defaultPrevented) current.commit(area, e.shiftKey)
    return !!current.box || !!current.cancelled
  }
  function escape(e: KeyboardEvent) {
    if (e.key !== 'Escape') return
    options.cancel()
    if (drag) {
      drag.box?.remove()
      drag.cancelled = true
    }
  }
  function cancel(e: PointerEvent) {
    if (e.pointerId === drag?.id) reset()
  }
  canvas.addEventListener('pointerdown', down)
  canvas.addEventListener('pointermove', move)
  canvas.addEventListener('pointercancel', cancel)
  canvas.addEventListener('lostpointercapture', cancel)
  canvas.ownerDocument.addEventListener('keydown', escape)
  return {
    up,
    dispose() {
      reset()
      options.cancel()
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointercancel', cancel)
      canvas.removeEventListener('lostpointercapture', cancel)
      canvas.ownerDocument.removeEventListener('keydown', escape)
    },
  }
}
