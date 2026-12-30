import { signal } from '@preact/signals-core'
import { Socket } from '@src/lib/socket'
import { isRecord } from '@src/lib/utils'
import { withZookeeperWebSocketURL } from '@src/lib/withBaseURL'
import {
  completedConversationState,
  summarizePrompt,
  type ConversationStatus,
} from '@src/lib/zookeeper/conversationStatus'
import {
  decodeReplayFrame,
  decodeZookeeperSocketMessage,
  makeReplayPageRequest,
  parseReplayResponse,
} from '@src/lib/zookeeper/replayProtocol'

export interface ConversationReplay {
  status: ConversationStatus
  question?: string
  summary?: string
}

export interface ConversationReplayEntry extends ConversationReplay {
  updatedAt: number
}

export function createConversationReplays(read = readConversationReplay) {
  const entries = signal<ReadonlyMap<string, ConversationReplayEntry>>(
    new Map()
  )
  const pending = signal<ReadonlyMap<string, number>>(new Map())
  const attempted = new Map<string, number>()
  const active = new Map<string, AbortController>()
  let wanted: ReadonlyMap<string, number> = new Map()
  let token = ''
  let scope = ''

  function updatePending() {
    const next = new Map<string, number>()
    for (const [id, updatedAt] of wanted) {
      if (active.has(id) || attempted.get(id) !== updatedAt)
        next.set(id, updatedAt)
    }
    pending.value = next
  }

  function drain() {
    for (const [id, updatedAt] of wanted) {
      if (active.size >= 4) break
      if (active.has(id) || attempted.get(id) === updatedAt) continue
      const abort = new AbortController()
      active.set(id, abort)
      attempted.set(id, updatedAt)
      void read(token, id, abort.signal)
        .then((result) => {
          if (!result || abort.signal.aborted || wanted.get(id) !== updatedAt)
            return
          entries.value = new Map(entries.peek()).set(id, {
            ...result,
            updatedAt,
          })
        })
        .catch(() => {
          // Background replay is best effort. Keep the saved project state.
        })
        .finally(() => {
          if (active.get(id) !== abort) return
          active.delete(id)
          if (abort.signal.aborted) attempted.delete(id)
          drain()
          updatePending()
        })
    }
  }

  function clear() {
    wanted = new Map()
    for (const abort of active.values()) abort.abort()
    active.clear()
    attempted.clear()
    entries.value = new Map()
    pending.value = new Map()
  }

  return {
    entries,
    pending,
    clear,
    refresh(
      nextScope: string,
      nextToken: string,
      candidates: ReadonlyMap<string, number>
    ) {
      if (scope !== nextScope) clear()
      scope = nextScope
      token = nextToken
      wanted = candidates
      for (const [id, abort] of active) {
        if (wanted.get(id) !== attempted.get(id)) abort.abort()
      }
      drain()
      updatePending()
    },
  }
}

function summarizeReplay(
  messages: readonly unknown[]
): ConversationReplay | undefined {
  let latest: ConversationReplay | undefined
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = decodeReplayFrame(messages[index])
    if (!isRecord(message)) continue
    if (message.type === 'user' && typeof message.content === 'string') {
      return {
        ...latest,
        status: latest?.status ?? 'working',
        summary: summarizePrompt(message.content)?.slice(0, 140),
      }
    }
    if (latest) continue
    if (isRecord(message.end_of_stream)) {
      const response = message.end_of_stream.whole_response
      latest = completedConversationState(
        typeof response === 'string' ? response : undefined
      )
    } else if (isRecord(message.error)) {
      latest = { status: 'error' }
    }
  }
  return latest
}

export async function readConversationReplay(
  token: string,
  id: string,
  canceled: AbortSignal
): Promise<ConversationReplay | undefined> {
  return readReplayPages(token, id, canceled, summarizeReplay, {
    status: 'idle',
  })
}

/** Read only the newest, conversation-scoped page. Never send a prompt or Continue. */
export function readLatestReplayPage(
  token: string,
  id: string,
  canceled: AbortSignal
) {
  return readReplayPages(token, id, canceled, (messages) => messages)
}

async function readReplayPages<T>(
  token: string,
  id: string,
  canceled: AbortSignal,
  read: (messages: readonly unknown[]) => T | undefined,
  legacyFallback?: T
): Promise<T | undefined> {
  const lifetime = new AbortController()
  const signal = AbortSignal.any([
    canceled,
    lifetime.signal,
    AbortSignal.timeout(10_000),
  ])
  const socket = await Socket(
    WebSocket,
    withZookeeperWebSocketURL(id),
    token,
    signal
  )
  socket.binaryType = 'arraybuffer'
  try {
    return await new Promise<T | undefined>((resolve) => {
      let requestId: string | undefined
      const requestedCursors = new Set<string>()
      const finish = () => resolve(undefined)
      socket.addEventListener('close', finish, { once: true, signal })
      socket.addEventListener('error', finish, { once: true, signal })
      signal.addEventListener('abort', finish, { once: true })
      if (signal.aborted) finish()
      socket.addEventListener(
        'message',
        (event: MessageEvent<unknown>) => {
          try {
            const { data } = event
            if (typeof data !== 'string' && !(data instanceof ArrayBuffer))
              return
            const response = decodeZookeeperSocketMessage(data)
            if (!isRecord(response)) return
            const replay = parseReplayResponse(response)
            if (replay?.type === 'error' || 'access_denied' in response) {
              finish()
              return
            }
            if (replay?.type === 'legacy') {
              if (requestId === undefined)
                resolve(
                  legacyFallback === undefined
                    ? undefined
                    : (read(replay.messages) ?? legacyFallback)
                )
              return
            }
            if (replay?.type !== 'page') return
            const { page } = replay
            if (page.conversation_id !== id || page.request_id !== requestId)
              return

            const result = read(page.messages)
            const nextCursor = page.next_cursor
            if (result !== undefined || nextCursor === undefined) {
              resolve(result ?? legacyFallback)
              return
            }
            if (!nextCursor || requestedCursors.has(nextCursor)) {
              finish()
              return
            }
            requestedCursors.add(nextCursor)
            const request = makeReplayPageRequest(nextCursor)
            requestId = request.request_id
            socket.send(JSON.stringify(request))
          } catch {
            finish()
          }
        },
        { signal }
      )
    })
  } finally {
    lifetime.abort()
    socket.close()
  }
}
