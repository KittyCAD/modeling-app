import { listenForProjectEvents } from '@src/lib/cloudProjects/runtime/projectEvents'
import { isDesktop } from '@src/lib/isDesktop'
import {
  clearSessionExpiredNotice,
  sessionExpiredNotice,
} from '@src/lib/sessionExpired'
import { afterEach, expect, test, vi } from 'vitest'

vi.mock('@src/lib/isDesktop', () => ({ isDesktop: vi.fn(() => false) }))

const config = { enabled: true, baseUrl: 'https://api.test/' }
const encoder = new TextEncoder()
const streamHeaders = { 'content-type': 'text/event-stream' }

afterEach(() => {
  clearSessionExpiredNotice()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

test('reads named notifications across chunk boundaries and ignores incomplete or unsupported frames', async () => {
  vi.mocked(isDesktop).mockReturnValue(false)
  const bytes = encoder.encode(
    'retry: 1000\r\nevent: ready\r\ndata: {}\r\n\r\n' +
      ': keep-alive\n\n' +
      'event: project_metadata_changed\ndata: not JSON\n\n' +
      'event: project_metadata_changed\ndata: {"project_id":" "}\n\n' +
      'event: project_deleted\ndata: {"project_id":"gone"}\n\n' +
      'event: project_metadata_changed\ndata: {"project_id":"project-one"}\n\n' +
      'event: project_changed\ndata: {"project_id":\ndata: "project-two"}\n\n' +
      'event: project_changed\ndata: {"project_id":"incomplete"}'
  )
  const body = new ReadableStream({
    start(controller) {
      for (let offset = 0; offset < bytes.length; offset += 7) {
        controller.enqueue(bytes.slice(offset, offset + 7))
      }
      controller.close()
    },
  })
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValue(new Response(body, { headers: streamHeaders }))
  vi.stubGlobal('fetch', fetchMock)
  const onEvent = vi.fn()

  await listenForProjectEvents(config, new AbortController().signal, onEvent)

  expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
    'https://api.test/user/events',
    expect.objectContaining({ credentials: 'include' })
  )
  const headers = new Headers(fetchMock.mock.calls[0][1]?.headers)
  expect(headers.get('Accept')).toBe('text/event-stream')
  expect(headers.has('Authorization')).toBe(false)
  expect(onEvent.mock.calls).toEqual([
    [{ type: 'ready' }],
    [{ type: 'project_metadata_changed', projectId: 'project-one' }],
    [{ type: 'project_changed', projectId: 'project-two' }],
  ])
})

test('sends the desktop bearer token and reports an expired session', async () => {
  vi.mocked(isDesktop).mockReturnValue(true)
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValue(new Response(null, { status: 401 }))
  vi.stubGlobal('fetch', fetchMock)

  await expect(
    listenForProjectEvents(
      { ...config, token: 'desktop-token' },
      new AbortController().signal,
      vi.fn()
    )
  ).rejects.toMatchObject({ status: 401 })

  const request = fetchMock.mock.calls[0][1]
  expect(request?.credentials).toBeUndefined()
  expect(new Headers(request?.headers).get('Authorization')).toBe(
    'Bearer desktop-token'
  )
  expect(sessionExpiredNotice.peek()).toMatchObject({ source: 'fetch' })
})

test('closes a stream with oversized frames', async () => {
  const cancel = vi.fn()
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('x'.repeat(129 * 1024)))
    },
    cancel,
  })
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response(body, { headers: streamHeaders }))
  )

  await expect(
    listenForProjectEvents(config, new AbortController().signal, vi.fn())
  ).rejects.toThrow('Cloud project event is too large.')
  expect(cancel).toHaveBeenCalledOnce()
})

test('bounds the wait for a connection response', async () => {
  vi.useFakeTimers()
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(
      (_, init) =>
        new Promise<Response>((_, reject) => {
          const signal = init?.signal
          signal?.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          })
        })
    )
  )
  const reading = listenForProjectEvents(
    config,
    new AbortController().signal,
    vi.fn()
  )
  const timedOut = expect(reading).rejects.toThrow('event stream timed out')
  await vi.advanceTimersByTimeAsync(45_000)
  await timedOut
})

test.each(['timeout', 'external abort'] as const)(
  'cancels an idle body on %s, with keep-alives extending the deadline',
  async (reason) => {
    vi.useFakeTimers()
    const scope = new AbortController()
    let body!: ReadableStreamDefaultController<Uint8Array>
    const fetchMock = vi.fn<typeof fetch>(async (_, init) => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          body = controller
          const signal = init?.signal
          signal?.addEventListener('abort', () => body.error(signal.reason), {
            once: true,
          })
        },
      })
      return new Response(stream, { headers: streamHeaders })
    })
    vi.stubGlobal('fetch', fetchMock)
    const onEvent = vi.fn()
    const reading = listenForProjectEvents(config, scope.signal, onEvent)
    const cancelled =
      reason === 'timeout'
        ? expect(reading).rejects.toThrow('event stream timed out')
        : expect(reading).rejects.toMatchObject({ name: 'AbortError' })

    await vi.advanceTimersByTimeAsync(44_000)
    body.enqueue(encoder.encode(': keep-alive\n\n'))
    await vi.advanceTimersByTimeAsync(44_999)
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(false)

    if (reason === 'timeout') await vi.advanceTimersByTimeAsync(1)
    else scope.abort()
    await cancelled
    expect(onEvent).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  }
)
