import type { ReadonlySignal } from '@preact/signals-core'

export interface ChatActivity {
  projectPath: string
  currentConversationId: ReadonlySignal<string | undefined>
  readonly awaitingHistorySelection: boolean
  queue: ReadonlySignal<readonly unknown[]>
  hasPendingWork: ReadonlySignal<boolean>
}

export function chatBlocker(
  controller?: ChatActivity,
  savedChatProjectPath?: string
) {
  if (controller?.queue.peek().length)
    return 'Finish or remove queued messages before starting a new chat.'
  if (savedChatProjectPath && savedChatProjectPath !== controller?.projectPath)
    return
  if (controller?.hasPendingWork.peek())
    return 'Wait for Zookeeper to finish or stop the current response first.'
}
