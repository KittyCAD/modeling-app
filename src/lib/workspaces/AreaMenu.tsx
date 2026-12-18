import { createContext, useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export const AreaMenuTarget = createContext<HTMLElement | null | undefined>(
  undefined
)

/** Keep controls in the Area's React tree so they share its state and providers. */
export function AreaMenu({ children }: { children: ReactNode }) {
  const target = useContext(AreaMenuTarget)
  if (target === undefined) return children
  return target && createPortal(children, target)
}
