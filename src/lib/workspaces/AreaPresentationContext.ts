import { createContext } from 'react'
import type { AreaConfig } from '@src/lib/workspaces/layout'

/** The settings and project permission of this placement, including locked views. */
export const AreaPresentationContext = createContext<{
  config?: AreaConfig
  projectReadOnly?: boolean
  hasProblemIndicator?: boolean
}>({})
