import { createPortal } from 'react-dom'
import { useCallback, useLayoutEffect, useState, type ReactNode } from 'react'

/** React owns each Area in one portal. Slots move its existing DOM container. */
export function createAreaPlacement() {
  const areas = new Map<string, HTMLElement>()
  const slots = new Map<string, HTMLElement>()

  function place(id: string) {
    const area = areas.get(id)
    const slot = slots.get(id)
    if (area && slot && area.parentElement !== slot) slot.appendChild(area)
  }

  return {
    focus(id: string) {
      const region = areas.get(id)?.querySelector<HTMLElement>('section')
      if (!region?.isConnected) return false
      if (!region.contains(document.activeElement))
        region.focus({ preventScroll: true })
      if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
        region.animate?.(
          [
            { boxShadow: 'inset 0 0 0 2px #4070ff' },
            { boxShadow: 'inset 0 0 0 2px transparent' },
          ],
          { duration: 750 }
        )
      return true
    },
    attach(id: string, area: HTMLElement) {
      areas.set(id, area)
      place(id)
      return () => {
        areas.delete(id)
        area.remove()
      }
    },
    slot(id: string, element: HTMLElement) {
      slots.set(id, element)
      place(id)
      return () => {
        if (slots.get(id) === element) {
          slots.delete(id)
          areas.get(id)?.remove()
        }
      }
    },
  }
}
type Placement = ReturnType<typeof createAreaPlacement>

export function AreaSlot({
  id,
  placement,
}: {
  id: string
  placement: Placement
}) {
  const slot = useCallback(
    (element: HTMLDivElement | null) => {
      if (element) return placement.slot(id, element)
    },
    [id, placement]
  )
  return (
    <div ref={slot} className="flex h-full w-full min-h-0 min-w-0 flex-1" />
  )
}

export function AreaPortal({
  id,
  placement,
  children,
  visible,
}: {
  id: string
  placement: Placement
  children: ReactNode
  visible: boolean
}) {
  const [element] = useState(() => {
    const element = document.createElement('div')
    element.className = 'flex h-full w-full min-h-0 min-w-0 flex-1'
    return element
  })
  const [opened, setOpened] = useState(visible)
  useLayoutEffect(() => {
    if (visible) setOpened(true)
  }, [visible])
  useLayoutEffect(() => placement.attach(id, element), [id, placement, element])
  return visible || opened ? createPortal(children, element) : null
}
