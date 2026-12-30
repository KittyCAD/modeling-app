import { batch, signal, type ReadonlySignal } from '@preact/signals-core'
import { ml } from '@kittycad/lib'
import { createKCClient, kcCall } from '@src/lib/kcClient'
import { isErr } from '@src/lib/trap'
import { summarizePrompt } from '@src/lib/zookeeper/conversationStatus'

export interface ConversationSummary {
  summary: string
  updatedAt: number
}

function conversationPager(token: string, signal: AbortSignal) {
  return ml.list_conversations_for_user_pager({
    client: createKCClient(token, undefined, { signal }),
    limit: 100,
    sort_by: 'created_at_descending',
  })
}

export function createConversationCatalog() {
  const entries = signal<ReadonlyMap<string, ConversationSummary>>(new Map())
  const hasMore = signal(false)
  const loading = signal(false)
  let request:
    | {
        token: string
        abort: AbortController
        pager: ReturnType<typeof conversationPager>
        firstPage?: Promise<Error | undefined>
      }
    | undefined

  function clear() {
    request?.abort.abort()
    request = undefined
    batch(() => {
      hasMore.value = false
      loading.value = false
      entries.value = new Map()
    })
  }

  async function loadMore(): Promise<Error | undefined> {
    const current = request
    if (!current || loading.peek() || !current.pager.hasNext()) return

    loading.value = true
    const page = await kcCall(() => current.pager.next())
    if (request !== current) return

    batch(() => {
      if (!isErr(page)) {
        const next = new Map(entries.peek())
        for (const conversation of page) {
          next.set(conversation.id, {
            summary:
              summarizePrompt(conversation.first_prompt)?.slice(0, 140) ?? '',
            updatedAt: Date.parse(conversation.updated_at) || 0,
          })
        }
        entries.value = next
        hasMore.value = current.pager.hasNext()
      }
      loading.value = false
    })
    if (isErr(page)) return page
  }

  const readonlyEntries: ReadonlySignal<
    ReadonlyMap<string, ConversationSummary>
  > = entries
  return {
    entries: readonlyEntries,
    canResume: async (id: string, token: string, signal: AbortSignal) => {
      const current = request
      const interrupted = () => signal.aborted || !token || current !== request
      const unavailable = () =>
        Promise.reject(
          new Error('Conversation catalog session unavailable or changed')
        )
      if (interrupted()) return unavailable()
      if (current?.token === token) {
        const awaitingFirstPage = loading.peek() && !entries.peek().size
        if (awaitingFirstPage) {
          const error = await current.firstPage
          if (error) {
            return Promise.reject(error)
          }
        }
        if (interrupted()) return unavailable()
        if (entries.peek().has(id)) {
          return true
        }
        if (awaitingFirstPage && !hasMore.peek()) {
          return false
        }
      }

      // Project files can come from another account. A missing summary may
      // also mean the chat is older than the pages loaded by Recent Chats.
      const pager = conversationPager(token, signal)
      while (pager.hasNext()) {
        const page = await kcCall(() => pager.next())
        if (interrupted()) return unavailable()
        if (isErr(page)) {
          return Promise.reject(page)
        }
        if (page.some((chat) => chat.id === id)) {
          return true
        }
      }
      return false
    },
    hasMore,
    loading,
    clear,
    loadMore,
    load(token: string) {
      clear()
      const abort = new AbortController()
      request = {
        token,
        abort,
        pager: conversationPager(token, abort.signal),
      }
      request.firstPage = loadMore()
      return request.firstPage
    },
  }
}
