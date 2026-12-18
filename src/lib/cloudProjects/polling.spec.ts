import { signal } from '@preact/signals-core'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import {
  cloudStorageService,
  type CloudStorageService,
} from '@src/lib/cloudProjects/registry/contract'
import userEventsExtension from '@src/lib/userEvents/registry'
import { cloudProjectPollingExtension } from '@src/lib/cloudProjects/registry/polling'
import type { ZDSProject } from '@src/lib/projectSession'
import {
  fileOperationsService,
  type FileOperationsRegistryService,
} from '@src/registry/contracts/fileOperations'
import {
  projectSession,
  type ProjectSessionService,
} from '@src/registry/contracts/projectSession'
import {
  routerService,
  type RouterRegistryService,
} from '@src/registry/contracts/router'
import {
  runtimeService,
  type RuntimeInfo,
} from '@src/registry/contracts/runtime'
import { provide, Registry } from 'plankton'
import { afterEach, expect, it, vi } from 'vitest'

const API_URL = 'https://api-review.dev.zoo.dev'
const READY = 'event: ready\ndata: {}\n\n'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('refreshes the matching open project on preview events and catches up after reconnect', async () => {
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(0)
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

  const info: RuntimeInfo = {
    apiBaseUrl: API_URL,
    baseDomain: 'dev.zoo.dev',
    target: 'desktop',
    hasWindow: true,
    isDesktop: true,
    isWeb: false,
    isServer: false,
    isPlaywright: false,
  }
  const project = {
    path: '/project',
    editors: new Map(),
    files: [],
    projectIORefSignal: signal({ cloudProjectId: 'opened-project' }),
  } as unknown as ZDSProject
  const checkForUpdates = vi.fn(async () => ({
    changed: false,
    refreshed: false,
  }))
  const registry = new Registry()
  try {
    await registry.configure([
      userEventsExtension,
      cloudProjectPollingExtension,
      provide(authService, {
        isLoggedIn: signal(true),
        token: signal('desktop-token'),
      } as AuthRegistryService),
      provide(runtimeService, {
        current: signal(info),
        get: () => info,
        refresh: () => info,
      }),
      provide(cloudStorageService, {
        checkForUpdates,
        subscribeProjectChanges: () => () => {},
      } as unknown as CloudStorageService),
      provide(projectSession, {
        project: signal(project),
      } as unknown as ProjectSessionService),
      provide(fileOperationsService, {} as FileOperationsRegistryService),
      provide(routerService, {} as RouterRegistryService),
    ])

    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      API_URL + '/user/events',
      expect.objectContaining({
        credentials: 'omit',
        headers: {
          Accept: 'text/event-stream',
          Authorization: 'Bearer desktop-token',
        },
      })
    )
    await vi.advanceTimersByTimeAsync(0)
    checkForUpdates.mockClear()

    const encoder = new TextEncoder()
    streams[0].enqueue(encoder.encode(READY))
    await vi.waitFor(() => expect(checkForUpdates).toHaveBeenCalledOnce())
    checkForUpdates.mockClear()

    const sendChange = (projectId: string) => {
      const data = JSON.stringify({
        type: 'project_changed',
        id: 'event-id',
        created_at: '2026-12-18T00:00:00Z',
        project_id: projectId,
        revision: '2',
      })
      streams[0].enqueue(
        encoder.encode('event: project_changed\ndata: ' + data + '\n\n')
      )
    }
    sendChange('different-project')
    await vi.advanceTimersByTimeAsync(10)
    expect(checkForUpdates).not.toHaveBeenCalled()

    sendChange('opened-project')
    await vi.waitFor(() => {
      expect(checkForUpdates).toHaveBeenCalledExactlyOnceWith(
        'opened-project',
        expect.any(Function)
      )
    })

    checkForUpdates.mockClear()
    streams[0].close()
    await vi.waitFor(() => expect(checkForUpdates).toHaveBeenCalledOnce())
    await vi.advanceTimersByTimeAsync(1_000)
    expect(fetch).toHaveBeenCalledTimes(2)
    checkForUpdates.mockClear()
    streams[1].enqueue(encoder.encode(READY))
    await vi.waitFor(() => expect(checkForUpdates).toHaveBeenCalledOnce())
  } finally {
    await registry.dispose()
  }
})
