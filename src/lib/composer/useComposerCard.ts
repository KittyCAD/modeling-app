import { autoUpdate } from '@floating-ui/dom'
import { useLayoutEffect, useRef, type RefObject } from 'react'

/** Keep the pill in flow and use its bounds as the starting frame of the
 * top-layer card. Near the bottom of an Area the card can grow upward. */
export function useComposerCard(
  pill: RefObject<HTMLDivElement | null>,
  inMode: boolean
) {
  const card = useRef<HTMLDivElement>(null)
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
    if (
      panel.animate &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      const from = anchor.getBoundingClientRect()
      const to = panel.getBoundingClientRect()
      if (!to.width || !to.height || !from.width || !from.height) return cleanup
      const scaleX = from.width / to.width
      const scaleY = from.height / to.height
      panel.animate(
        [
          {
            transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${scaleX}, ${scaleY})`,
            borderRadius: `${1.55 / scaleX}rem / ${1.55 / scaleY}rem`,
          },
          { transform: 'none', borderRadius: '1.25rem' },
        ],
        { duration: 170, easing: 'cubic-bezier(.2,.8,.2,1)' }
      )
    }
    return cleanup
  }, [inMode, pill])
  return card
}
