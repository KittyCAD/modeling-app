import { createContext, useContext, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

const Target = createContext<{
  element: HTMLDivElement | null
  attach: (element: HTMLDivElement | null) => void
} | null>(null)

export function ArrangeBarProvider({ children }: { children: ReactNode }) {
  const [element, attach] = useState<HTMLDivElement | null>(null)
  return (
    <Target.Provider value={{ element, attach }}>{children}</Target.Provider>
  )
}

export function ArrangeBarSlot() {
  const target = useContext(Target)
  return (
    <div
      ref={target?.attach}
      className="shrink-0 [-webkit-app-region:no-drag]"
    />
  )
}

export function ArrangeBarPortal({ children }: { children: ReactNode }) {
  const target = useContext(Target)
  return target?.element ? createPortal(children, target.element) : children
}
