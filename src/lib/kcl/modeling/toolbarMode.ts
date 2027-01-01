import { createContext } from 'react'
import type { Signal } from '@preact/signals-react'

/** Each Modeling view retains its toolbar choice while its behavior reloads. */
export type ToolbarMode = 'compact' | 'expanded' | 'hidden'
export const ModelingToolbarContext = createContext<
  Signal<ToolbarMode> | undefined
>(undefined)
