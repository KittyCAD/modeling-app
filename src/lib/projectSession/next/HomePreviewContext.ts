import { createContext } from 'react'

export const HomePreviewContext = createContext(false)

export const HomePreviewActionsContext = createContext<{
  projectReadOnly?: boolean
  openDesign?: () => void
  openArea?: (id: string) => void
}>({})
