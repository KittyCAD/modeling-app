import { createContext } from 'react'
import type { SceneConnectionPolicy } from '@src/lib/kcl/scene/connectionHandoff'

export const SceneConnectionPolicyContext = createContext<
  SceneConnectionPolicy | undefined
>(undefined)
