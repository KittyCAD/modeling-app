import { signal, type ReadonlySignal } from '@preact/signals-core'
import { ml } from '@kittycad/lib'
import { createKCClient } from '@src/lib/kcClient'
import { summarizePrompt } from '@src/lib/zookeeper/conversationStatus'

export interface ConversationSummary {
  summary: string
  updatedAt: number
}

export function createConversationCatalog() {
  const entries = signal<ReadonlyMap<string, ConversationSummary>>(new Map())
  const settled = signal(false)
  let request: AbortController | undefined
  const clear = () => {
    request?.abort()
    request = undefined
    settled.value = false
    entries.value = new Map()
  }
  const readonlyEntries: ReadonlySignal<
    ReadonlyMap<string, ConversationSummary>
  > = entries
  return {
    entries: readonlyEntries,
    settled,
    clear,
    async load(token: string) {
      clear()
      const current = new AbortController()
      request = current
      const pager = ml.list_conversations_for_user_pager({
        client: createKCClient(token, undefined, { signal: current.signal }),
        limit: 100,
        sort_by: 'created_at_descending',
      })
      try {
        while (pager.hasNext()) {
          const page = await pager.next()
          if (current.signal.aborted) return
          const next = new Map(entries.peek())
          for (const conversation of page) {
            next.set(conversation.id, {
              summary:
                summarizePrompt(conversation.first_prompt)?.slice(0, 140) ?? '',
              updatedAt: Date.parse(conversation.updated_at) || 0,
            })
          }
          entries.value = next
        }
      } catch (error) {
        if (!current.signal.aborted) return Promise.reject(error)
      } finally {
        if (request === current) settled.value = true
      }
    },
  }
}
