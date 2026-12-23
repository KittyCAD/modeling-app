import { createContext } from 'react'
import type { Signal } from '@preact/signals-react'

export const HomePreviewContext = createContext(false)

export type ToolbarMode = 'compact' | 'expanded' | 'hidden'
export const HomeToolbarContext = createContext<
  Signal<ToolbarMode> | undefined
>(undefined)

export const HomePreviewActionsContext = createContext<{
  projectReadOnly?: boolean
  openDesign?: () => void
  openArea?: (id: string) => void
}>({})
