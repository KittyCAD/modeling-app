import type { Conversation } from '@src/lib/zookeeper/zookeeperManagerMachine'

export type ConversationStatus =
  | 'idle'
  | 'working'
  | 'complete'
  | 'question'
  | 'interrupted'
  | 'error'

export interface SavedConversationState {
  status: ConversationStatus
  question?: string
  updatedAt: number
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
  return prompt
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean)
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

export function getLatestConversationQuestion(
  conversation: Conversation
): string | undefined {
  const lastMessage = conversation.exchanges.at(-1)?.responses.at(-1)
  if (!lastMessage || !('end_of_stream' in lastMessage)) {
    return undefined
  }
  const response = lastMessage.end_of_stream.whole_response?.trim()
  return response?.split('\n').some((line) => line.trimEnd().endsWith('?'))
    ? response
    : undefined
}

export function getConversationStatus(
  conversation: Conversation
): ConversationStatus {
  const lastExchange = conversation.exchanges.at(-1)
  if (!lastExchange) {
    return 'idle'
  }

  const lastMessage = lastExchange.responses.at(-1)
  if (!lastMessage) {
    return 'working'
  }
  if ('error' in lastMessage) {
    return 'error'
  }
  if ('end_of_stream' in lastMessage) {
    return getLatestConversationQuestion(conversation) ? 'question' : 'complete'
  }
  return 'working'
}
