import { createContext } from 'react'

export const DockPanelHeaderTarget = createContext<
  HTMLElement | null | undefined
>(undefined)
