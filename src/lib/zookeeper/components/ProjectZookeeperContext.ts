import type { ProjectShellInputs } from '@src/lib/projectSession/next/shellInputs'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { ReadonlySignal } from '@preact/signals-core'
import type { KclManager } from '@src/lang/KclManager'
import type { Selections } from '@src/machines/modelingSharedTypes'
import type { ZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import { createContext, type RefObject } from 'react'

/** The project conversation may borrow selection and editing from the current Modeling view. */
export interface ZookeeperModel {
  model: KclManager
  sketchToolbar?: (
    tool: string,
    sketchName?: string,
    isCurrent?: () => boolean
  ) => Promise<Error | undefined>
  signal: AbortSignal
  selection: ReadonlySignal<Selections>
}

export const ProjectZookeeperContext = createContext<
  | {
      opening: OpenProjectSession
      auth: ProjectShellInputs['auth']
      settings: ProjectShellInputs['settings']
      editableCopy: ProjectShellInputs['editableCopy']
      editor: ReadonlySignal<Editor | undefined>
      controller: ReadonlySignal<ZookeeperSessionController | undefined>
      composerOrigin: RefObject<number | undefined>
      model: ReadonlySignal<ZookeeperModel | undefined>
    }
  | undefined
>(undefined)
