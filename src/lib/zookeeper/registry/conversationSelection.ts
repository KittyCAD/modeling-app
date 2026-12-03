import {
  batch,
  effect,
  signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import { reportRejection } from '@src/lib/trap'
import type { ZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'

export function conversationKey(projectPath: string, conversationId?: string) {
  return `${projectPath}:${conversationId ?? 'new'}`
}

export function createConversationSelection(
  session: ReadonlySignal<ZookeeperSessionController | undefined>
) {
  const open = signal(false)
  const selectedKey = signal<string>()
  const pending = signal<{ projectPath: string; conversationId?: string }>()

  function selectConversation(projectPath: string, conversationId?: string) {
    batch(() => {
      selectedKey.value = conversationKey(projectPath, conversationId)
      open.value = true
      pending.value = { projectPath, conversationId }
    })
  }

  function start() {
    let previousPath: string | undefined
    let previousId: string | undefined
    return effect(() => {
      const controller = session.value
      const path = controller?.projectPath
      const id = controller?.currentConversationId.value
      const selection = pending.value
      if (path && path !== previousPath) {
        open.value = true
        if (!selection) selectedKey.value = conversationKey(path, id)
      } else if (
        path &&
        id !== previousId &&
        selectedKey.peek() === conversationKey(path, previousId)
      ) {
        selectedKey.value = conversationKey(path, id)
      }
      previousPath = path
      previousId = id

      if (
        !controller ||
        !selection ||
        selection.projectPath !== path ||
        controller.isClearingChat.value
      )
        return
      if (selection.conversationId === undefined) {
        pending.value = undefined
        void controller.startConversation().catch(reportRejection)
      } else if (selection.conversationId === id) {
        pending.value = undefined
      } else if (
        controller.conversationIds.value.includes(selection.conversationId)
      ) {
        void controller
          .openConversation(selection.conversationId)
          .catch(reportRejection)
      }
    })
  }

  return { start, open, selectedKey, selectConversation }
}
