/** Coalesce size changes so layout writes cannot trigger another resize during delivery. */
export function observeResize(
  elements: readonly Element[],
  resize: () => void
) {
  let active = true
  let frame: number | undefined
  const observer = new ResizeObserver(() => {
    if (!active || frame !== undefined) return
    frame = window.requestAnimationFrame(() => {
      frame = undefined
      if (active) resize()
    })
  })
  for (const element of elements) observer.observe(element)
  return () => {
    active = false
    observer.disconnect()
    if (frame !== undefined) window.cancelAnimationFrame(frame)
  }
}
