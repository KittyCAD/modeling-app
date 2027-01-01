import type { ProjectConversationInputs } from '@src/lib/zookeeper/registry/projectConversationInputs'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { ReadonlySignal } from '@preact/signals-core'
import type { ModelingDocument } from '@src/lib/kcl/modeling/document'
import type { ZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import type { ChatActivity } from '@src/lib/zookeeper/chatActivity'
import { createContext, useContext } from 'react'

export const ProjectZookeeperContext = createContext<
  | {
      opening: OpenProjectSession
      files: ProjectConversationInputs['files']
      auth: ProjectConversationInputs['auth']
      settings: ProjectConversationInputs['settings']
      editableCopy: ProjectConversationInputs['editableCopy']
      editor: ReadonlySignal<Editor | undefined>
      controller: ReadonlySignal<ZookeeperSessionController | undefined>
      document: ReadonlySignal<ModelingDocument | undefined>
    }
  | undefined
>(undefined)

/** Chat navigation needs the bound project and outstanding work, even while
 * the full conversation UI is hidden or a read-only project has no controller. */
export function useChatProject():
  | {
      project: ReadonlySignal<{
        contents: { path: string }
        metadata: { title: string; readWriteAccess?: boolean }
        storage?: { projectId: string }
      }>
      controller: ReadonlySignal<ChatActivity | undefined>
    }
  | undefined {
  const chat = useContext(ProjectZookeeperContext)
  return chat && { project: chat.opening.project, controller: chat.controller }
}
