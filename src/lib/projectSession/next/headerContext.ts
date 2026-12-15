import type { CommandSystemService } from '@src/registry/contracts/commands'
import type { ModelExportTarget } from '@src/lib/kcl/modeling/modelExportActions'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { createContext } from 'react'

/** The project opening rendered by the header and its contributions. */
export const ProjectHeaderSessionContext = createContext<
  | {
      session: OpenProjectSession
      activeEditor?: Editor
      commands: CommandSystemService
      modelExportTarget?: ModelExportTarget
      machineApiEnabled: boolean
    }
  | undefined
>(undefined)
