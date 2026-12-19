import { connectProjectEvents } from '@src/lib/cloudProjects/userEvents'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('reconnects a stalled event stream and treats heartbeat comments as activity', async () => {
  vi.useFakeTimers()
  const streams: ReadableStreamDefaultController<Uint8Array>[] = []
  const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        streams.push(controller)
        init?.signal?.addEventListener('abort', () => controller.error(), {
          once: true,
        })
      },
    })
    return new Response(body, {
      headers: { 'Content-Type': 'text/event-stream' },
    })
  })
  vi.stubGlobal('fetch', fetch)
  const onInvalidate = vi.fn()
  const disconnect = connectProjectEvents({
    baseUrl: 'https://api-review.dev.zoo.dev',
    token: '',
    onInvalidate,
  })
  try {
    expect(fetch).toHaveBeenCalledWith(
      new URL('https://api-review.dev.zoo.dev/user/events'),
      expect.objectContaining({
        credentials: 'include',
        headers: { Accept: 'text/event-stream' },
      })
    )
    const encode = (text: string) => new TextEncoder().encode(text)
    streams[0].enqueue(encode('event: ready\ndata: {}\n\n'))
    await vi.advanceTimersByTimeAsync(0)

    await vi.advanceTimersByTimeAsync(30_000)
    streams[0].enqueue(encode(': keep-alive\n\n'))
    await vi.advanceTimersByTimeAsync(44_999)
    expect(fetch).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1)
    expect(onInvalidate).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(fetch).toHaveBeenCalledTimes(2)

    streams[1].enqueue(encode('event: ready\ndata: {}\n\n'))
    streams[1].enqueue(
      encode(
        'event: project_changed\ndata: {"type":"project_changed","project_id":"one"}\n\n'
      )
    )
    await vi.waitFor(() =>
      expect(onInvalidate).toHaveBeenCalledExactlyOnceWith('one')
    )
  } finally {
    disconnect()
  }
})
