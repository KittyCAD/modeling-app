import type { ReadonlySignal } from '@preact/signals-core'

export interface ChatActivity {
  projectPath: string
  currentConversationId: ReadonlySignal<string | undefined>
  readonly awaitingHistorySelection: boolean
  readonly isClearingChat: ReadonlySignal<boolean>
  queue: ReadonlySignal<readonly unknown[]>
  hasPendingWork: ReadonlySignal<boolean>
  savingResults?: ReadonlySignal<boolean>
}

export function chatBlocker(
  controller?: ChatActivity,
  savedChatProjectPath?: string
) {
  if (controller?.queue.peek().length)
    return 'Finish or remove queued messages before starting a new chat.'
  if (controller?.savingResults?.peek())
    return 'Wait for Zookeeper to finish saving simulation results before switching chats.'
  if (savedChatProjectPath && savedChatProjectPath !== controller?.projectPath)
    return
  if (controller?.isClearingChat.peek())
    return 'The conversation is changing. Try again shortly.'
  if (controller?.hasPendingWork.peek())
    return 'Wait for Zookeeper to finish or stop the current response first.'
}
