import { visiblePrompt } from '@src/lib/zookeeper/applicationContext'
import type { Conversation } from '@src/lib/zookeeper/zookeeperManagerMachine'

export type ConversationStatus =
  | 'idle'
  | 'working'
  | 'complete'
  | 'question'
  | 'interrupted'
  | 'error'

interface ConversationState {
  status: ConversationStatus
  question?: string
}

/** Keep untouched starter chats out of listings while older metadata is loading. */
export function shouldListConversation({
  summary,
  firstPrompt,
  status,
}: {
  summary: string | undefined
  firstPrompt: string | undefined
  status: ConversationStatus | 'unknown'
}) {
  if (summary?.trim()) return true
  if (firstPrompt !== undefined) return Boolean(firstPrompt.trim())
  return status !== 'idle' && status !== 'unknown'
}

export function summarizePrompt(prompt: string): string | undefined {
  return visiblePrompt(prompt)
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean)
}

export function conversationPromptLabel(prompt: string): string | undefined {
  return summarizePrompt(prompt)?.match(/^.{1,140}/su)?.[0]
}

export function getConversationPromptSummary(
  conversation: Conversation
): string | undefined {
  for (let index = conversation.exchanges.length - 1; index >= 0; index--) {
    const request = conversation.exchanges[index].request
    if (request?.type !== 'user') continue
    const firstLine = summarizePrompt(request.content)
    if (firstLine) return firstLine
  }
  return undefined
}

export function completedConversationState(
  wholeResponse: string | undefined
): ConversationState {
  const response = wholeResponse?.trim()
  const question = response
    ?.split('\n')
    .some((line) => line.trimEnd().endsWith('?'))
    ? response
    : undefined
  return { status: question ? 'question' : 'complete', question }
}

export function getConversationState(
  conversation: Conversation
): ConversationState {
  const lastExchange = conversation.exchanges.at(-1)
  if (!lastExchange) return { status: 'idle' }
  const lastMessage = lastExchange.responses.at(-1)
  const completed =
    lastMessage && 'end_of_stream' in lastMessage
      ? completedConversationState(lastMessage.end_of_stream.whole_response)
      : undefined
  const failedMigration =
    completed &&
    lastExchange.migrationRequestId &&
    lastExchange.responses.some((response) => 'error' in response)
  if (failedMigration || (lastMessage && 'error' in lastMessage))
    return { status: 'error' }
  return completed ?? { status: 'working' }
}
