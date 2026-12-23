import { createContext, useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

// The same live choices used by the Area picker, including plugin availability.
export const AreaChoices = createContext<readonly { id: string }[]>([])

export const AreaMenuTarget = createContext<HTMLElement | null | undefined>(
  undefined
)

/** Keep controls in the Area's React tree so they share its state and providers. */
export function AreaMenu({
  children,
  persistent,
}: {
  children: ReactNode
  persistent?: boolean
}) {
  const target = useContext(AreaMenuTarget)
  if (target === undefined) return children
  return (
    target &&
    createPortal(
      persistent ? (
        <div className="contents" data-persistent-action="">
          {children}
        </div>
      ) : (
        children
      ),
      target
    )
  )
}
