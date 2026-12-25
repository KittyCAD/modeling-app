import { createContext, type ReactNode } from 'react'

export const AccountDetailsContext = createContext<ReactNode>(null)

export const accountMenuItemClassName =
  '!font-sans flex min-h-7 items-center gap-2 rounded-md !py-0 !px-2 cursor-pointer hover:bg-3/60 !border-none text-left focus-visible:outline-primary'
