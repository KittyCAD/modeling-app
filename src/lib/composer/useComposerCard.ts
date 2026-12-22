import { autoUpdate } from '@floating-ui/dom'
import { useLayoutEffect, useRef, type RefObject } from 'react'

/** Keep the pill in flow and use its bounds as the starting frame of the
 * top-layer card. Near the bottom of an Area the card can grow upward. */
export function useComposerCard(
  pill: RefObject<HTMLDivElement | null>,
  inMode: boolean
) {
  const card = useRef<HTMLDivElement>(null)
  const motion = useRef<Animation | undefined>(undefined)
  useLayoutEffect(() => {
    const anchor = pill.current
    const panel = card.current
    if (!inMode || !anchor || !panel) return
    panel.showPopover?.()
    const cleanup = autoUpdate(anchor, panel, () => {
      const rect = anchor.getBoundingClientRect()
      const margin = 12
      const width = Math.min(
        window.innerWidth - margin * 2,
        Math.max(360, rect.width + 32)
      )
      panel.style.width = width + 'px'
      const left = rect.left + (rect.width - width) / 2
      panel.style.left =
        Math.max(margin, Math.min(left, window.innerWidth - width - margin)) +
        'px'
      panel.style.top =
        Math.max(
          margin,
          Math.min(rect.top, window.innerHeight - panel.offsetHeight - margin)
        ) + 'px'
    })
    motion.current = animateCard(anchor, panel, false)
    return () => {
      cleanup()
      motion.current?.cancel()
      motion.current = undefined
    }
  }, [inMode, pill])

  function collapse(done: () => void) {
    const anchor = pill.current
    const panel = card.current
    if (!anchor || !panel) return done()
    if (panel.inert) return
    // Reverse a partial entrance from its current frame. Once open, measure
    // again because edits, validation or resizing may have changed the card.
    const opening = motion.current
    if (opening?.playState === 'running') {
      opening.reverse()
    } else {
      motion.current = animateCard(anchor, panel, true)
    }
    const exit = motion.current
    if (!exit) return done()
    panel.inert = true
    exit.onfinish = done
  }
  return { card, collapse }
}

function animateCard(
  anchor: HTMLElement,
  panel: HTMLElement,
  closing: boolean
) {
  if (
    !panel.animate ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
    return
  const from = anchor.getBoundingClientRect()
  const to = panel.getBoundingClientRect()
  if (!to.width || !to.height || !from.width || !from.height) return
  const scaleX = from.width / to.width
  const scaleY = from.height / to.height
  const pill = {
    transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${scaleX}, ${scaleY})`,
    borderRadius: `${1.55 / scaleX}rem / ${1.55 / scaleY}rem`,
  }
  const card = { transform: 'none', borderRadius: '1.25rem' }
  return panel.animate(closing ? [card, pill] : [pill, card], {
    duration: 115,
    easing: 'cubic-bezier(.2,.8,.2,1)',
    fill: closing ? 'forwards' : 'none',
  })
}
