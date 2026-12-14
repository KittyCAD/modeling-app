import { batch, signal, type ReadonlySignal } from '@preact/signals-core'
import { ml } from '@kittycad/lib'
import { createKCClient, kcCall } from '@src/lib/kcClient'
import { isErr } from '@src/lib/trap'
import { summarizePrompt } from '@src/lib/zookeeper/conversationStatus'

export interface ConversationSummary {
  summary: string
  updatedAt: number
}

export function createConversationCatalog() {
  const entries = signal<ReadonlyMap<string, ConversationSummary>>(new Map())
  const initialPageSettled = signal(false)
  const hasMore = signal(false)
  const loading = signal(false)
  let request:
    | {
        abort: AbortController
        pager: ReturnType<typeof ml.list_conversations_for_user_pager>
      }
    | undefined

  function clear() {
    request?.abort.abort()
    request = undefined
    batch(() => {
      initialPageSettled.value = false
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
      initialPageSettled.value = true
      loading.value = false
    })
    if (isErr(page)) return page
  }

  const readonlyEntries: ReadonlySignal<
    ReadonlyMap<string, ConversationSummary>
  > = entries
  return {
    entries: readonlyEntries,
    initialPageSettled,
    hasMore,
    loading,
    clear,
    loadMore,
    async loadMoreFor(ids: Iterable<string>) {
      if (!hasMore.value) return
      const loaded = entries.value
      for (const id of ids) {
        if (!loaded.has(id)) return loadMore()
      }
    },
    load(token: string) {
      clear()
      const abort = new AbortController()
      request = {
        abort,
        pager: ml.list_conversations_for_user_pager({
          client: createKCClient(token, undefined, { signal: abort.signal }),
          limit: 100,
          sort_by: 'created_at_descending',
        }),
      }
      return loadMore()
    },
  }
}
