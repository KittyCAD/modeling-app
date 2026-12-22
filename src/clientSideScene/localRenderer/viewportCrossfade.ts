const FADE_MS = 200

/**
 * Hold one composited viewport frame over the incoming scene. The outgoing
 * renderer and its picker can be retired as soon as the handoff is accepted.
 */
export function captureViewportCrossfade(
  source: HTMLCanvasElement,
  viewport: HTMLElement
) {
  if (!viewport.isConnected || !source.width || !source.height) {
    return
  }
  const frame = document.createElement('canvas')
  const context = frame.getContext('2d')
  if (!context) return
  frame.width = source.width
  frame.height = source.height
  context.drawImage(source, 0, 0)
  frame.dataset.nativeHandoffFade = ''
  frame.setAttribute('aria-hidden', 'true')
  Object.assign(frame.style, {
    position: 'absolute',
    inset: '0',
    width: '100%',
    height: '100%',
    zIndex: '1',
    pointerEvents: 'none',
  })

  let scheduled: number | undefined
  let cleanup: ReturnType<typeof setTimeout> | undefined
  let finished = false
  const cancel = () => {
    if (finished) return
    finished = true
    if (scheduled !== undefined) cancelAnimationFrame(scheduled)
    clearTimeout(cleanup)
    frame.remove()
    frame.width = 0
    frame.height = 0
    viewport.removeEventListener('pointerdown', cancel, true)
    viewport.removeEventListener('wheel', cancel, true)
    window.removeEventListener('resize', cancel)
  }
  return {
    play() {
      if (finished || frame.isConnected) return
      viewport.append(frame)
      viewport.addEventListener('pointerdown', cancel, true)
      viewport.addEventListener('wheel', cancel, true)
      window.addEventListener('resize', cancel)
      // Give the destination canvas a paint before starting the fade clock.
      // Publishing the new renderer can take more than one animation frame.
      scheduled = requestAnimationFrame(() => {
        scheduled = requestAnimationFrame(() => {
          const start = performance.now()
          const step = () => {
            const progress = (performance.now() - start) / FADE_MS
            if (progress >= 1) {
              cancel()
              return
            }
            frame.style.opacity = String((1 - progress) ** 2)
            scheduled = requestAnimationFrame(step)
          }
          clearTimeout(cleanup)
          cleanup = setTimeout(cancel, FADE_MS)
          step()
        })
      })
      // An occluded viewport may stop delivering animation frames entirely.
      cleanup = setTimeout(cancel, 2000)
    },
    cancel,
  }
}
