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
  const onReady = vi.fn()
  const disconnect = connectProjectEvents({
    baseUrl: 'https://api-review.dev.zoo.dev',
    token: '',
    onReady,
    onInvalidate: vi.fn(),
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
    await vi.waitFor(() => expect(onReady).toHaveBeenCalledWith(true))

    await vi.advanceTimersByTimeAsync(30_000)
    streams[0].enqueue(encode(': keep-alive\n\n'))
    await vi.advanceTimersByTimeAsync(44_999)
    expect(onReady).toHaveBeenCalledExactlyOnceWith(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(onReady).toHaveBeenLastCalledWith(false)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(fetch).toHaveBeenCalledTimes(2)

    streams[1].enqueue(encode('event: ready\ndata: {}\n\n'))
    await vi.waitFor(() => expect(onReady).toHaveBeenLastCalledWith(true))
  } finally {
    disconnect()
  }
})
