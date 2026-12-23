import { createContext } from 'react'

export const HomePreviewContext = createContext(false)

export const HomePreviewDesignActionContext = createContext<
  (() => void) | undefined
>(undefined)
