import { decode, encode } from '@msgpack/msgpack'
import { decompress } from 'fzstd'
import type { AuthService } from '../auth/contract.ts'

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function uuid(value: unknown) {
  if (typeof value === 'string') return value
  if (value instanceof Uint8Array && value.length === 16) {
    const hex = Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('')
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
  }
}

export function openGeometryEngine(auth: AuthService, version: string | undefined, signal: AbortSignal) {
  signal.throwIfAborted()
  const lifetime = new AbortController()
  const session = AbortSignal.any([signal, lifetime.signal])
  const socket = auth.openModeling(version, session)
  const waiting = new Map<string, { resolve(bytes: Uint8Array): void; reject(error: Error): void }>()
  let sessionId: string | undefined
  let ready = false
  let ping: ReturnType<typeof setInterval> | undefined
  let finishReady: () => void
  let rejectReady: (error: Error) => void
  const connected = new Promise<void>((resolve, reject) => { finishReady = resolve; rejectReady = reject })
  function stop(error = new Error('The modeling session closed.')) {
    clearInterval(ping)
    lifetime.abort()
    if (!ready) rejectReady(error)
    for (const command of waiting.values()) command.reject(error)
    waiting.clear()
  }
  const pingEngine = () => { if (!session.aborted && socket.readyState === WebSocket.OPEN) socket.send('{"type":"ping"}') }
  socket.addEventListener('open', () => {
    pingEngine()
    ping = setInterval(pingEngine, 5000)
  }, { once: true, signal: session })
  socket.addEventListener('close', () => stop(), { once: true, signal: session })
  socket.addEventListener('error', () => stop(new Error('Could not connect to the Zoo modeling engine.')), { once: true, signal: session })
  socket.addEventListener('message', (event: MessageEvent<unknown>) => {
    try {
      const data = event.data
      const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : undefined
      const compressed = bytes && bytes.length >= 4 && new DataView(bytes.buffer).getUint32(0, true) === 0xfd2fb528
      const response = object(typeof data === 'string' ? JSON.parse(data) : bytes ? decode(compressed ? decompress(bytes) : bytes) : undefined)
      if (!response) return
      const body = object(response.resp)
      if (body?.type === 'modeling_session_data') sessionId = uuid(object(object(body.data)?.session)?.api_call_id)
      if (body?.type === 'pong' && !ready) {
        ready = true
        finishReady()
      }
      const id = uuid(response.request_id)
      const command = id && waiting.get(id)
      if (command && id) {
        waiting.delete(id)
        command.resolve(encode({ ...response, request_id: id }))
      } else if (response.success === false && !id) {
        const error = Array.isArray(response.errors) ? object(response.errors[0]) : undefined
        if (error?.error_code === 'auth_token_missing') return
        if (error && typeof error.message === 'string') stop(new Error(error.message))
      }
    } catch (error) {
      stop(error instanceof Error ? error : new Error('The modeling engine returned an invalid response.'))
    }
  }, { signal: session })
  signal.addEventListener('abort', () => stop(), { signal: lifetime.signal, once: true })

  function send(id: string, _range: string, command: string) {
    session.throwIfAborted()
    return new Promise<Uint8Array>((resolve, reject) => {
      waiting.set(id, { resolve, reject })
      try { socket.send(command) }
      catch (error) { waiting.delete(id); reject(error) }
    })
  }
  return {
    connected,
    geometryOnly: true,
    get engineSessionId() { return sessionId },
    async startNewSession() {},
    sendModelingCommandFromWasm: send,
    fireModelingCommandFromWasm(id: string, range: string, command: string) {
      void send(id, range, command).catch(() => {})
    },
    dispose: stop,
  }
}
