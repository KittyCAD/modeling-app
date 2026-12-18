import type { ProjectConversationInputs } from '@src/lib/zookeeper/registry/projectConversationInputs'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { ReadonlySignal } from '@preact/signals-core'
import type { KclManager } from '@src/lang/KclManager'
import type { SketchActivity } from '@src/lib/kcl/machine/sketchActivity'
import type { Selections } from '@src/machines/modelingSharedTypes'
import type { ZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import { createContext } from 'react'

/** The project conversation may borrow selection and editing from the current Modeling view. */
export interface ZookeeperModel {
  model: KclManager
  sketchActivity?: ReadonlySignal<SketchActivity>
  sketchControl?: (
    event: 'entered' | 'exited'
  ) => HTMLButtonElement | Error | undefined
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
      auth: ProjectConversationInputs['auth']
      settings: ProjectConversationInputs['settings']
      editableCopy: ProjectConversationInputs['editableCopy']
      editor: ReadonlySignal<Editor | undefined>
      controller: ReadonlySignal<ZookeeperSessionController | undefined>
      model: ReadonlySignal<ZookeeperModel | undefined>
    }
  | undefined
>(undefined)
