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
      'event: project_changed\ndata: not JSON\n\n' +
      'event: project_changed\ndata: {"project_id":" "}\n\n' +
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
