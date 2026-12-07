import type { App } from '@src/lib/app'
import { createContext } from 'react'

// Header adapters can import the context without starting the app during registry setup.
export const AppContext = createContext<App | undefined>(undefined)
