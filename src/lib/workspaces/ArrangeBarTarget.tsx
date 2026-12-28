import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefCallback,
} from 'react'
import { createPortal } from 'react-dom'

const Target = createContext<{
  active: boolean
  toggle: RefCallback<HTMLButtonElement>
  setActive: (active: boolean) => void
  element: HTMLDivElement | null
  attach: (element: HTMLDivElement | null) => void
} | null>(null)

export function ArrangeBarProvider({ children }: { children: ReactNode }) {
  const restoreFocus = useRef(false)
  const toggle = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return
    if (restoreFocus.current) button.focus({ preventScroll: true })
    return () => {
      restoreFocus.current = button === document.activeElement
    }
  }, [])
  const [active, setActive] = useState(false)
  const [element, attach] = useState<HTMLDivElement | null>(null)
  return (
    <Target.Provider value={{ active, setActive, element, attach, toggle }}>
      {children}
    </Target.Provider>
  )
}

export function useArrangeToggleRef() {
  return useContext(Target)?.toggle
}

export function ArrangeBarSlot({ children }: { children: ReactNode }) {
  const target = useContext(Target)
  if (!target?.active) return children
  return (
    <div
      ref={target.attach}
      className="shrink-0 [-webkit-app-region:no-drag]"
    />
  )
}

export function ArrangeBarPortal({ children }: { children: ReactNode }) {
  const target = useContext(Target)
  const setActive = target?.setActive
  useLayoutEffect(() => {
    setActive?.(true)
    return () => setActive?.(false)
  }, [setActive])
  if (!target) return children
  return target.element && createPortal(children, target.element)
}
