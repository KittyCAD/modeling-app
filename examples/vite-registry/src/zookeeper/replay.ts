import { decode } from '@msgpack/msgpack'
import type { AuthService } from '../auth/contract.ts'
import { object } from './conversations.ts'

export interface Turn { readonly speaker: 'You' | 'Zookeeper'; readonly text: string }

function frame(value: unknown): unknown {
  if (value instanceof Uint8Array) return JSON.parse(new TextDecoder().decode(value))
  if (Array.isArray(value)) return frame(Uint8Array.from(value))
  const record = object(value)
  if (record && Object.keys(record).every((key) => /^\d+$/.test(key))) {
    return frame(Uint8Array.from(Object.values(record), Number))
  }
  return value
}

function uuid(value: unknown) {
  if (typeof value === 'string') return value
  if (value instanceof Uint8Array && value.length === 16) {
    const hex = Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('')
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
  }
}

export function replayTurns(messages: readonly unknown[]): readonly Turn[] {
  return messages.flatMap((message): Turn[] => {
    let payload: Record<string, unknown> | undefined
    try { payload = object(frame(message)) } catch { return [] }
    if (payload?.type === 'user' && typeof payload.content === 'string') {
      return [{ speaker: 'You', text: payload.content }]
    }
    const answer = object(payload?.end_of_stream)?.whole_response
    return typeof answer === 'string' && answer.trim() ? [{ speaker: 'Zookeeper', text: answer }] : []
  })
}

export function openReplay(
  auth: AuthService, id: string, signal: AbortSignal,
  receive: (turns: readonly Turn[], hasOlder: boolean) => void,
  fail: (error: unknown) => void,
) {
  const connection = new AbortController()
  const lifetime = AbortSignal.any([signal, connection.signal])
  const socket = auth.openConversation(id, lifetime)
  let request: string | undefined
  let next: string | undefined
  const attempts = new Set<string>()
  let timer: ReturnType<typeof setTimeout>
  function stop(error?: Error) {
    clearTimeout(timer)
    connection.abort()
    if (error && !signal.aborted) fail(error)
  }
  function schedule() {
    clearTimeout(timer)
    timer = setTimeout(() => stop(new Error('Zookeeper history took too long to load.')), 12000)
  }
  schedule()
  lifetime.addEventListener('abort', () => clearTimeout(timer), { once: true })
  socket.addEventListener('error', () => stop(new Error('Could not connect to Zookeeper.')), { signal: lifetime })
  socket.addEventListener('close', () => {
    if (!lifetime.aborted) stop(new Error('The Zookeeper history connection closed.'))
  }, { signal: lifetime })
  socket.addEventListener('message', (event: MessageEvent) => {
    try {
      const response = object(typeof event.data === 'string' ? JSON.parse(event.data) : decode(event.data))
      if (!response) return
      const error = object(response.replay_page_error)
      if (error || 'access_denied' in response) throw new Error('Zoo could not replay this conversation.')
      const page = object(response.replay_page)
      const legacy = object(response.replay)
      if (!page && !legacy) return
      if (page && (uuid(page.conversation_id) !== id || (page.request_id ?? undefined) !== request)) return
      const frames = page?.messages ?? legacy?.messages
      if (!Array.isArray(frames)) throw new Error('Zoo returned invalid conversation history.')
      const older = uuid(page?.next_cursor)
      next = older && !attempts.has(older) ? older : undefined
      clearTimeout(timer)
      receive(replayTurns(frames), !!next)
      if (!next) stop()
    } catch (error) {
      stop(error instanceof Error ? error : new Error('Could not read Zookeeper history.'))
    }
  }, { signal: lifetime })
  return () => {
    if (!next || lifetime.aborted) return
    attempts.add(next)
    request = crypto.randomUUID()
    try {
      socket.send(JSON.stringify({ type: 'fetch_replay_page', cursor: next, request_id: request }))
      next = undefined
      schedule()
    } catch {
      stop(new Error('Could not load older messages.'))
    }
  }
}
