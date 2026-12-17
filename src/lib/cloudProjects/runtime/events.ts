import { createParser } from 'eventsource-parser'
import { createKCClient } from '@src/lib/kcClient'
import { isRecord } from '@src/lib/utils'

const projectEvents = new Set([
  'project_changed',
  'project_metadata_changed',
  'project_access_changed',
  'project_deleted',
])

/** Events are hints. Recheck current state on ready and never install a revision from the wire. */
export function watchProjectEvents(
  token: string,
  notify: (projectId?: string) => void
) {
  const controller = new AbortController()
  const { signal } = controller
  const client = createKCClient(token, undefined, { signal, cache: 'no-store' })
  let reconnect: ReturnType<typeof setTimeout> | undefined
  let delay = 1_000

  const connect = async () => {
    if (!client.fetch || signal.aborted) return
    let retryAfter = 0
    try {
      const headers = new Headers({ Accept: 'text/event-stream' })
      if (token) headers.set('Authorization', `Bearer ${token}`)
      const response = await client.fetch(`${client.baseUrl}/user/events`, {
        headers,
      })
      if (
        !response.ok ||
        !response.body ||
        !response.headers.get('content-type')?.startsWith('text/event-stream')
      ) {
        await response.body?.cancel()
        if ([401, 403, 404, 204].includes(response.status)) return
        retryAfter = Number(response.headers.get('Retry-After')) * 1000 || 0
      } else {
        const parser = createParser({
          maxBufferSize: 1024 * 1024,
          onEvent({ event, data }) {
            if (signal.aborted) return
            if (event === 'ready') {
              delay = 1_000
              notify()
              return
            }
            if (!event || !projectEvents.has(event)) return
            let payload: unknown
            try {
              payload = JSON.parse(data)
            } catch {
              return
            }
            if (isRecord(payload) && typeof payload.project_id === 'string')
              notify(payload.project_id)
          },
        })
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        try {
          while (!signal.aborted) {
            const { done, value } = await reader.read()
            if (done) break
            parser.feed(decoder.decode(value, { stream: true }))
          }
        } finally {
          await reader.cancel()
        }
      }
    } catch {
      // Polling remains active during a network outage.
    }
    if (signal.aborted) return
    reconnect = setTimeout(() => void connect(), Math.max(retryAfter, delay))
    delay = Math.min(delay * 2, 30_000)
  }
  void connect()
  return () => {
    controller.abort()
    clearTimeout(reconnect)
  }
}
