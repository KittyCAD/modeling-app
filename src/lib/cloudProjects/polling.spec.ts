import { signal } from '@preact/signals-core'
import { watchCloudProject } from '@src/lib/cloudProjects/polling'
import type { CloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import type { ZDSProject } from '@src/lib/projectSession'
import {
  authService,
  type AuthRegistryService,
} from '@src/registry/contracts/auth'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { ProjectSessionService } from '@src/registry/contracts/projectSession'
import type { RouterRegistryService } from '@src/registry/contracts/router'
import {
  runtimeService,
  type RuntimeInfo,
} from '@src/registry/contracts/runtime'
import { userEventsService } from '@src/registry/contracts/userEvents'
import userEventsExtension from '@src/registry/extensions/userEvents'
import { provide, Registry } from 'plankton'
import { afterEach, expect, it, vi } from 'vitest'

const API_URL = 'https://api-review.dev.zoo.dev'
const READY = 'event: ready\ndata: {}\n\n'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('refreshes the matching open project on two preview clients and catches up after reconnect', async () => {
  vi.useFakeTimers()
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  const streams: ReadableStreamDefaultController<Uint8Array>[] = []
  const fetch = vi.fn<typeof globalThis.fetch>(async (_input, init) => {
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

  const clients = [new Registry(), new Registry()]
  const stops: Array<() => void> = []
  try {
    const checks = await Promise.all(
      clients.map(async (registry, index) => {
        const info: RuntimeInfo = {
          apiBaseUrl: API_URL,
          baseDomain: 'dev.zoo.dev',
          target: index === 0 ? 'desktop' : 'web',
          hasWindow: true,
          isDesktop: index === 0,
          isWeb: index === 1,
          isServer: false,
          isPlaywright: false,
        }
        await registry.configure([
          userEventsExtension,
          provide(authService, {
            isLoggedIn: signal(true),
            token: signal(index === 0 ? 'desktop-token' : ''),
          } as AuthRegistryService),
          provide(runtimeService, {
            current: signal(info),
            get: () => info,
            refresh: () => info,
          }),
        ])
        const project = {
          path: '/project',
          editors: new Map(),
          files: [],
        } as unknown as ZDSProject
        const checkForUpdates = vi.fn(async () => ({
          changed: false,
          refreshed: false,
        }))
        stops.push(
          watchCloudProject({
            cloud: {
              checkForUpdates,
              subscribeProjectChanges: () => () => {},
            } as unknown as CloudStorageService,
            session: {
              project: signal(project),
            } as unknown as ProjectSessionService,
            project,
            id: 'opened-project',
            fileOperations: {} as FileOperationsRegistryService,
            router: {} as RouterRegistryService,
            userEvents: registry.required(userEventsService),
          })
        )
        return checkForUpdates
      })
    )

    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
      `${API_URL}/user/events`,
      `${API_URL}/user/events`,
    ])
    expect(
      fetch.mock.calls.map(([, init]) => [
        new Headers(init?.headers).get('Authorization'),
        init?.credentials,
      ])
    ).toEqual(
      expect.arrayContaining([
        ['Bearer desktop-token', 'omit'],
        [null, 'include'],
      ])
    )

    const encoder = new TextEncoder()
    for (const stream of streams) stream.enqueue(encoder.encode(READY))
    await vi.waitFor(() => {
      expect(
        clients.every(
          (client) => client.required(userEventsService).ready.value
        )
      ).toBe(true)
      for (const check of checks) expect(check).toHaveBeenCalled()
    })
    for (const check of checks) check.mockClear()

    for (const stream of streams) {
      stream.enqueue(
        encoder.encode(
          'event: project_changed\ndata: {"type":"project_changed","project_id":"different-project"}\n\n'
        )
      )
    }
    await vi.advanceTimersByTimeAsync(10)
    for (const check of checks) expect(check).not.toHaveBeenCalled()

    for (const stream of streams) {
      stream.enqueue(
        encoder.encode(
          ': keep-alive\r\n\r\nevent: project_changed\r\ndata: {"type":"project_changed",'
        )
      )
      stream.enqueue(encoder.encode('"project_id":"opened-project"}\r\n\r\n'))
    }
    await vi.waitFor(() => {
      for (const check of checks)
        expect(check).toHaveBeenCalledExactlyOnceWith(
          'opened-project',
          expect.any(Function)
        )
    })

    const desktopStream = fetch.mock.calls.findIndex(([, init]) =>
      Boolean(new Headers(init?.headers).get('Authorization'))
    )
    streams[desktopStream].close()
    await vi.waitFor(() =>
      expect(clients[0].required(userEventsService).ready.value).toBe(false)
    )
    await vi.advanceTimersByTimeAsync(1_000)
    expect(fetch).toHaveBeenCalledTimes(3)
    checks[0].mockClear()
    streams[2].enqueue(encoder.encode(READY))
    await vi.waitFor(() => expect(checks[0]).toHaveBeenCalledOnce())
  } finally {
    for (const stop of stops) stop()
    await Promise.all(clients.map((registry) => registry.dispose()))
  }
})
