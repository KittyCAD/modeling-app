import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { createContext } from 'react'

/** The project opening rendered by the header and its contributions. */
export const ProjectHeaderSessionContext = createContext<
  OpenProjectSession | undefined
>(undefined)
