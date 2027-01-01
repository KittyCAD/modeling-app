import { autoUpdate } from '@floating-ui/dom'
import { useLayoutEffect, type RefObject } from 'react'

// Reserve room for the dialog while showing completions so both open on the same side.
const minimumPanelSpace = 200

/** Keep the menu outside scrolling Areas. */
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
      const viewport = window.visualViewport
      const viewportTop = viewport?.offsetTop ?? 0
      const spaceAbove = top - viewportTop
      const spaceBelow =
        viewportTop + (viewport?.height ?? window.innerHeight) - bottom
      const above = spaceBelow < minimumPanelSpace && spaceAbove > spaceBelow
      const space = Math.max(0, (above ? spaceAbove : spaceBelow) - gap * 2)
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
