import type { ReadonlySignal } from '@preact/signals-core'

export interface ChatActivity {
  projectPath: string
  readonly originTabId?: string
  currentConversationId: ReadonlySignal<string | undefined>
  readonly awaitingHistorySelection: boolean
  readonly isClearingChat: ReadonlySignal<boolean>
  queue: ReadonlySignal<readonly unknown[]>
  hasPendingWork: ReadonlySignal<boolean>
  savingResults?: ReadonlySignal<boolean>
  pendingConsent?: ReadonlySignal<boolean>
}

export function chatBlocker(
  controller?: ChatActivity,
  savedChatProjectPath?: string
) {
  if (controller?.queue.value.length)
    return 'Finish or remove queued messages before starting a new chat.'
  if (controller?.pendingConsent?.value)
    return 'Finish the simulation permission request before switching chats.'
  if (controller?.savingResults?.value)
    return 'Finish or cancel the simulation before switching chats.'
  if (savedChatProjectPath && savedChatProjectPath !== controller?.projectPath)
    return
  if (controller?.isClearingChat.value)
    return 'The conversation is changing. Try again shortly.'
  if (controller?.hasPendingWork.value)
    return 'Wait for Zookeeper to finish or stop the current response first.'
}
