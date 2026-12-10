import { Popover } from '@headlessui/react'
import {
  autoUpdate,
  computePosition,
  flip,
  offset,
  type Placement,
  shift,
  size,
} from '@floating-ui/dom'
import { useEffect, useRef, type ReactNode, type RefObject } from 'react'

const viewportPadding = 8

/** Render in a Portal so the panel can float above its trigger's layout. */
export function FloatingPopoverPanel({
  buttonRef,
  placement,
  gap = 6,
  className,
  children,
  'data-testid': testId,
}: {
  buttonRef: RefObject<HTMLButtonElement | null>
  placement: Placement
  gap?: number
  className: string
  children: ReactNode
  'data-testid'?: string
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const button = buttonRef.current
    const panel = panelRef.current
    if (!button || !panel) return
    let disposed = false
    const update = () => {
      void computePosition(button, panel, {
        strategy: 'fixed',
        placement,
        middleware: [
          offset(gap),
          flip({ padding: viewportPadding }),
          shift({ padding: viewportPadding }),
          size({
            padding: viewportPadding,
            apply({ availableHeight }) {
              panel.style.setProperty(
                '--popover-available-height',
                `${Math.max(0, availableHeight)}px`
              )
            },
          }),
        ],
      }).then(({ x, y }) => {
        if (!disposed)
          Object.assign(panel.style, {
            left: `${x}px`,
            top: `${y}px`,
            visibility: 'visible',
          })
      })
    }
    const stop = autoUpdate(button, panel, update)
    return () => {
      disposed = true
      stop()
    }
  }, [buttonRef, gap, placement])

  return (
    <Popover.Panel
      ref={panelRef}
      className={className}
      data-testid={testId}
      style={{ position: 'fixed', left: 0, top: 0, visibility: 'hidden' }}
    >
      {children}
    </Popover.Panel>
  )
}
