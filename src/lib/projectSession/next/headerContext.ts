import type { useWorkspace } from '@src/lib/workspaces/useWorkspace'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { createContext } from 'react'

/** The project opening rendered by the header and its contributions. */
export const ProjectHeaderSessionContext = createContext<
  | {
      session: OpenProjectSession
      activeEditor?: Editor
      selection: Pick<
        ReturnType<typeof useWorkspace>,
        'workspace' | 'options' | 'select'
      >
    }
  | undefined
>(undefined)
