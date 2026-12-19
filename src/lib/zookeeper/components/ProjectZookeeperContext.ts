import type { ProjectConversationInputs } from '@src/lib/zookeeper/registry/projectConversationInputs'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { ReadonlySignal } from '@preact/signals-core'
import type { ModelingDocument } from '@src/lib/kcl/modeling/document'
import type { ZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import { createContext, type RefObject } from 'react'

export const ProjectZookeeperContext = createContext<
  | {
      opening: OpenProjectSession
      files: ProjectConversationInputs['files']
      auth: ProjectConversationInputs['auth']
      settings: ProjectConversationInputs['settings']
      editableCopy: ProjectConversationInputs['editableCopy']
      editor: ReadonlySignal<Editor | undefined>
      controller: ReadonlySignal<ZookeeperSessionController | undefined>
      composerOrigin: RefObject<number | undefined>
      document: ReadonlySignal<ModelingDocument | undefined>
    }
  | undefined
>(undefined)
