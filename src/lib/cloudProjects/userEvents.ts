import { notifySessionExpiredFromResponse } from '@src/lib/sessionExpired'
import { createParser } from 'eventsource-parser'

const INITIAL_RETRY_MS = 1_000
const MAX_RETRY_MS = 30_000
const STREAM_IDLE_TIMEOUT_MS = 45_000
const PROJECT_INVALIDATIONS = new Set([
  'project_changed',
  'project_metadata_changed',
  'project_access_changed',
  'project_deleted',
])

export function connectProjectEvents({
  baseUrl,
  token,
  onReady,
  onInvalidate,
}: {
  baseUrl: string
  token: string
  onReady: (ready: boolean) => void
  onInvalidate: (projectId: string) => void
}) {
  const url = new URL('/user/events', baseUrl)
  const controller = new AbortController()
  const { signal } = controller
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let retryMs = INITIAL_RETRY_MS

  const connect = async () => {
    let ready = false
    try {
      const response = await fetch(url, {
        headers: {
          Accept: 'text/event-stream',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        credentials: token ? 'omit' : 'include',
        cache: 'no-store',
        signal,
      })
      const body = response.body
      if (signal.aborted) {
        await body?.cancel().catch(() => {})
        return
      }
      notifySessionExpiredFromResponse(response)
      const contentType = response.headers.get('content-type')
      if (
        !response.ok ||
        !body ||
        !/^text\/event-stream(?:\s*;|$)/i.test(contentType ?? '')
      ) {
        await body?.cancel().catch(() => {})
        // A review lab without this endpoint, or a refused session, can poll.
        if (response.status < 500 && response.status !== 429) return
      } else {
        const reader = body.pipeThrough(new TextDecoderStream()).getReader()
        let idleTimer: ReturnType<typeof setTimeout> | undefined
        const watchForHeartbeat = () => {
          clearTimeout(idleTimer)
          // zds-performance-exception: network-deadline -- Cancel a stalled event stream when heartbeats stop.
          idleTimer = setTimeout(() => {
            void reader.cancel().catch(() => {})
          }, STREAM_IDLE_TIMEOUT_MS)
        }
        const parser = createParser({
          maxBufferSize: 1024 * 1024,
          onComment: watchForHeartbeat,
          onEvent(frame) {
            if (signal.aborted) return
            watchForHeartbeat()
            if (frame.event === 'ready') {
              if (!ready) {
                ready = true
                retryMs = INITIAL_RETRY_MS
                onReady(true)
              }
            } else if (ready) {
              const projectId = invalidatedProject(frame.data)
              if (projectId) onInvalidate(projectId)
            }
          },
        })
        watchForHeartbeat()
        try {
          while (!signal.aborted) {
            const frame = await reader.read()
            if (frame.done || signal.aborted) break
            parser.feed(frame.value)
          }
        } finally {
          clearTimeout(idleTimer)
          await reader.cancel().catch(() => {})
        }
      }
    } catch {
      // EOF and transport errors both require a fresh subscription.
    } finally {
      if (ready && !signal.aborted) onReady(false)
    }
    if (!signal.aborted) {
      // zds-performance-exception: connection-retry -- Back off after the cloud event stream disconnects.
      retryTimer = setTimeout(() => void connect(), retryMs)
      retryMs = Math.min(retryMs * 2, MAX_RETRY_MS)
    }
  }

  void connect()
  return () => {
    controller.abort()
    clearTimeout(retryTimer)
    onReady(false)
  }
}

function invalidatedProject(data: string): string | undefined {
  try {
    const event: unknown = JSON.parse(data)
    if (
      event &&
      typeof event === 'object' &&
      'type' in event &&
      typeof event.type === 'string' &&
      PROJECT_INVALIDATIONS.has(event.type) &&
      'project_id' in event &&
      typeof event.project_id === 'string'
    ) {
      return event.project_id
    }
  } catch {
    // Ignore malformed messages and continue reading the stream.
  }
}
