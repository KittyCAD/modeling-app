import { CloudApiError } from '@src/lib/cloudProjects/runtime/api'
import type { CloudApiConfig } from '@src/lib/cloudProjects/runtime/types'
import { isDesktop } from '@src/lib/isDesktop'
import { notifySessionExpiredFromResponse } from '@src/lib/sessionExpired'
import { withAPIBaseURL } from '@src/lib/withBaseURL'

export type ProjectEvent =
  | { type: 'ready' }
  | {
      type: 'project_changed' | 'project_metadata_changed'
      projectId: string
    }

// The API caps file diffs at 64 KiB. Allow room for the event envelope.
const MAX_FRAME_LENGTH = 128 * 1024
// The API sends a keep-alive every 15 seconds while the stream is idle.
const INACTIVITY_TIMEOUT_MS = 45_000

function parseProjectEvent(frame: string): ProjectEvent | undefined {
  let type = ''
  const data: string[] = []
  for (const line of frame.split(/\r?\n/)) {
    if (line.startsWith('event:')) type = line.slice(6).replace(/^ /, '')
    if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
  }
  if (!data.length) return
  if (type === 'ready') return { type }
  if (type !== 'project_changed' && type !== 'project_metadata_changed') return

  try {
    const payload: unknown = JSON.parse(data.join('\n'))
    if (
      payload &&
      typeof payload === 'object' &&
      'project_id' in payload &&
      typeof payload.project_id === 'string' &&
      payload.project_id.trim()
    ) {
      return { type, projectId: payload.project_id }
    }
  } catch {
    // A malformed notification doesn't invalidate the rest of the stream.
  }
}

export async function listenForProjectEvents(
  config: CloudApiConfig,
  signal: AbortSignal,
  onEvent: (event: ProjectEvent) => void
): Promise<void> {
  const baseUrl = (config.baseUrl || withAPIBaseURL('')).replace(/\/+$/, '')
  const headers = new Headers({ Accept: 'text/event-stream' })
  if (config.token) headers.set('Authorization', `Bearer ${config.token}`)
  const inactivity = new AbortController()
  const requestSignal = AbortSignal.any([signal, inactivity.signal])
  const expireStream = () =>
    inactivity.abort(new Error('Cloud project event stream timed out.'))
  let deadline = setTimeout(expireStream, INACTIVITY_TIMEOUT_MS)
  const resetDeadline = () => {
    clearTimeout(deadline)
    deadline = setTimeout(expireStream, INACTIVITY_TIMEOUT_MS)
  }

  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  try {
    const response = await fetch(`${baseUrl}/user/events`, {
      headers,
      signal: requestSignal,
      credentials: isDesktop() ? undefined : 'include',
    })
    requestSignal.throwIfAborted()
    notifySessionExpiredFromResponse(response)
    const contentType = response.headers
      .get('content-type')
      ?.split(';')[0]
      .trim()
      .toLowerCase()
    if (!response.ok || !response.body || contentType !== 'text/event-stream') {
      await response.body?.cancel().catch(() => {})
      if (!response.ok) {
        return Promise.reject(
          new CloudApiError(
            response.status,
            'Cloud project events unavailable.'
          )
        )
      }
      return Promise.reject(new Error('Invalid cloud project event stream.'))
    }

    reader = response.body.getReader()
    const decoder = new TextDecoder()
    let pending = ''
    resetDeadline()
    while (true) {
      const { value, done } = await reader.read()
      requestSignal.throwIfAborted()
      if (done) return
      resetDeadline()
      const frames = (pending + decoder.decode(value, { stream: true })).split(
        /\r?\n\r?\n/
      )
      pending = frames.pop() ?? ''
      if (
        pending.length > MAX_FRAME_LENGTH ||
        frames.some((frame) => frame.length > MAX_FRAME_LENGTH)
      ) {
        return Promise.reject(new Error('Cloud project event is too large.'))
      }
      for (const frame of frames) {
        requestSignal.throwIfAborted()
        const event = parseProjectEvent(frame)
        if (event) onEvent(event)
      }
    }
  } catch (error) {
    requestSignal.throwIfAborted()
    return Promise.reject(error)
  } finally {
    clearTimeout(deadline)
    if (reader) {
      await reader.cancel().catch(() => {})
      reader.releaseLock()
    }
  }
}
