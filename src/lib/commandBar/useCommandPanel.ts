import { autoUpdate } from '@floating-ui/dom'
import { useLayoutEffect, type RefObject } from 'react'

/** Keep the menu outside scrolling Areas. A docked dialog needs room for its fields. */
export function useCommandPanel(
  anchor: RefObject<HTMLElement | null> | undefined,
  panel: HTMLElement | null,
  kind: 'completions' | 'dialog' | 'effort'
) {
  useLayoutEffect(() => {
    const box = anchor?.current
    if (!box || !panel) return
    const gap = 4
    const update = () => {
      const { top, bottom, left, right, width } = box.getBoundingClientRect()
      const below = window.innerHeight - bottom
      const minimum = kind === 'completions' ? 40 : 200
      const above = below < minimum && top > below
      const space = Math.max(0, (above ? top : below) - gap * 2)
      Object.assign(panel.style, {
        position: 'fixed',
        left: kind === 'effort' ? 'auto' : `${left}px`,
        right: kind === 'effort' ? `${window.innerWidth - right}px` : 'auto',
        width: `${width}px`,
        top: above ? 'auto' : `${bottom + gap}px`,
        bottom: above ? `${window.innerHeight - top + gap}px` : 'auto',
        maxHeight:
          kind === 'completions' ? `min(8rem, ${space}px)` : `${space}px`,
        overflowY: 'auto',
      })
    }
    return autoUpdate(box, panel, update)
  }, [anchor, panel, kind])
}
