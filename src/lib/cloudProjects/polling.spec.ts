import { signal } from '@preact/signals-core'
import { zookeeperPromptRunningSignal } from '@src/lib/zookeeper/zookeeperPromptState'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import * as cloudProjects from '@src/lib/cloudProjects/service'
import { cloudProjectsExtension } from '@src/lib/cloudProjects/registry/extension'
import { cloudProjectPollingExtension } from '@src/lib/cloudProjects/registry/polling'
import type { ZDSProject } from '@src/lib/projectSession'
import userEventsExtension from '@src/lib/userEvents/registry'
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
} from '@src/lib/navigation/registry/contract'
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

it('shares one stream with the open project and stays idle across reconnects', async () => {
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

  const runtime = signal<RuntimeInfo>({
    apiBaseUrl: API_URL,
    baseDomain: 'dev.zoo.dev',
    target: 'desktop',
    hasWindow: true,
    isDesktop: true,
    isWeb: false,
    isServer: false,
    isPlaywright: false,
  })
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
  const { createCloudProjectsServices } = cloudProjects
  vi.spyOn(cloudProjects, 'createCloudProjectsServices').mockImplementation(
    (...args) => {
      const services = createCloudProjectsServices(...args)
      services.cloud.checkForUpdates = checkForUpdates
      return services
    }
  )
  const registry = new Registry()
  try {
    await registry.configure([
      userEventsExtension,
      cloudProjectsExtension,
      cloudProjectPollingExtension,
      provide(authService, {
        isLoggedIn: signal(true),
        token: signal('desktop-token'),
        user: signal(undefined),
      } as AuthRegistryService),
      provide(runtimeService, {
        current: runtime,
        get: () => runtime.value,
        refresh: () => runtime.value,
      }),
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
    expect(checkForUpdates).toHaveBeenCalledOnce()
    checkForUpdates.mockClear()

    const encoder = new TextEncoder()
    streams[0].enqueue(encoder.encode(READY))
    await vi.advanceTimersByTimeAsync(10)
    expect(checkForUpdates).not.toHaveBeenCalled()

    const sendChange = (projectId: string) => {
      const data = JSON.stringify({
        type: 'project_changed',
        project_id: projectId,
        id: 'event-id',
        created_at: '2026-12-18T00:00:00Z',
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
        expect.any(Function),
        expect.any(AbortSignal)
      )
    })

    checkForUpdates.mockClear()
    streams[0].close()
    await vi.advanceTimersByTimeAsync(1_010)
    expect(checkForUpdates).not.toHaveBeenCalled()
    expect(fetch).toHaveBeenCalledTimes(2)
    streams[1].enqueue(encoder.encode(READY))
    zookeeperPromptRunningSignal.value = true
    zookeeperPromptRunningSignal.value = false
    await vi.advanceTimersByTimeAsync(30_000)
    expect(checkForUpdates).not.toHaveBeenCalled()

    runtime.value = { ...runtime.value, apiBaseUrl: 'https://api.dev.zoo.dev' }
    expect(fetch.mock.calls[1][1]?.signal?.aborted).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(fetch.mock.calls[2][0]).toEqual(
      'https://api.dev.zoo.dev/user/events'
    )
    await vi.advanceTimersByTimeAsync(1)
    expect(checkForUpdates).not.toHaveBeenCalled()

    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(1)
    expect(checkForUpdates).toHaveBeenCalledOnce()
  } finally {
    await registry.dispose()
  }
})
