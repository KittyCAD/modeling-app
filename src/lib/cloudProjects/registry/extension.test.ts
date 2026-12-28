import { provide, Registry } from 'plankton'
import { signal } from '@preact/signals-core'
import { cloudProjectsExtension } from '@src/lib/cloudProjects/registry/extension'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import userEventsExtension from '@src/lib/userEvents/registry'
import { userEventsService } from '@src/lib/userEvents/registry/contract'
import { runtimeExtension } from '@src/registry/extensions/runtime'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import { expect, it, vi } from 'vitest'

vi.mock('@src/lib/fs-zds', async () => ({
  default: {
    ...(await import('@src/lib/fs-zds/noopfs')).default.impl,
    ...(await import('@chainner/node-path')).posix,
  },
}))

it('constructs cloud storage without resolving auth while building the registry graph', async () => {
  const registry = new Registry()
  await registry.configure([
    cloudProjectsExtension,
    provide(authService, {
      token: signal('token'),
      user: signal({ id: 'account' }),
      isLoggedIn: signal(false),
    } as unknown as AuthRegistryService),
  ])
  try {
    const storage = registry.required(cloudStorageService)
    await Promise.resolve()
    expect(storage.projects.value).toEqual([])
  } finally {
    await registry.dispose()
  }
})

it('shares one authenticated stream, forwards project events and stops on logout', async () => {
  const registry = new Registry()
  const isLoggedIn = signal(false)
  const token = signal('first-token')
  const streams: ReadableStreamDefaultController<Uint8Array>[] = []
  const fetchMock = vi.fn<typeof fetch>(
    async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            streams.push(controller)
          },
        }),
        { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } }
      )
  )
  vi.useFakeTimers()
  const random = vi.spyOn(Math, 'random').mockReturnValue(0)
  vi.stubGlobal('fetch', fetchMock)
  try {
    await registry.configure([
      userEventsExtension,
      cloudProjectsExtension,
      runtimeExtension,
      provide(authService, {
        token,
        isLoggedIn,
        user: signal({ id: 'account' }),
      } as unknown as AuthRegistryService),
    ])
    const storage = registry.required(cloudStorageService)
    const notify = vi.fn()
    const stop = storage.subscribeRemoteChanges(notify)
    const notifyOther = vi.fn()
    const stopOther = storage.subscribeRemoteChanges(notifyOther)
    const onUserEvent = vi.fn()
    const stopUserEvents = registry
      .required(userEventsService)
      .subscribe(onUserEvent)
    expect(fetchMock).not.toHaveBeenCalled()
    isLoggedIn.value = true
    await vi.advanceTimersByTimeAsync(1)
    expect(fetchMock).toHaveBeenCalledOnce()
    const [url, options] = fetchMock.mock.calls[0]
    expect(String(url)).toMatch(/\/user\/events$/)
    expect(String(url)).not.toContain(token.value)
    expect(new Headers(options?.headers).get('Authorization')).toBe(
      'Bearer first-token'
    )
    const send = (text: string) =>
      streams.at(-1)?.enqueue(new TextEncoder().encode(text))
    send('retry: 1000\nevent: ready\ndata: {}\n\n: ping\n\nevent: project_')
    send(
      'changed\r\ndata: invalid\r\n\r\nevent: project_changed\r\ndata: {"project_id":"one",'
    )
    send(
      '"type":"project_changed","id":"event-id","created_at":"2026-12-18T00:00:00Z","revision":"2"}\r\n\r\n'
    )
    await vi.advanceTimersByTimeAsync(1)
    expect(notify.mock.calls).toEqual([['one']])
    expect(notifyOther.mock.calls).toEqual([['one']])
    expect(onUserEvent).toHaveBeenCalledExactlyOnceWith({
      type: 'project_changed',
      project_id: 'one',
      id: 'event-id',
      created_at: '2026-12-18T00:00:00Z',
      revision: '2',
    })
    streams[0].close()
    await vi.advanceTimersByTimeAsync(10)
    expect(fetchMock).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    send(
      'event: project_changed\ndata: {"type":"project_changed","project_id":"early","id":"event-id","created_at":"2026-12-18T00:00:00Z","revision":"2"}\n\n'
    )
    send('event: ready\ndata: {}\n\n')
    await vi.advanceTimersByTimeAsync(1)
    expect(notify.mock.calls).toEqual([['one']])
    for (const type of [
      'project_metadata_changed',
      'project_access_changed',
      'project_deleted',
    ]) {
      const data = JSON.stringify({
        type,
        project_id: 'one',
        id: type,
        created_at: '2026-12-18T00:00:00Z',
      })
      send(`event: ${type}\ndata: ${data}\n\n`)
    }
    await vi.advanceTimersByTimeAsync(1)
    expect(notify.mock.calls).toEqual([['one'], ['one'], ['one'], ['one']])
    token.value = 'second-token'
    expect(fetchMock.mock.calls[1][1]?.signal?.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(
      new Headers(fetchMock.mock.calls[2][1]?.headers).get('Authorization')
    ).toBe('Bearer second-token')
    isLoggedIn.value = false
    expect(fetchMock.mock.calls[2][1]?.signal?.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    stop()
    stopOther()
    stopUserEvents()
  } finally {
    await registry.dispose()
    random.mockRestore()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})
