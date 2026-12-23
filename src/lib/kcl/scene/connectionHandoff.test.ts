import { afterEach, expect, it, vi } from 'vitest'
import {
  createSceneConnectionHandoff,
  createSceneHandoffs,
} from '@src/lib/kcl/scene/connectionHandoff'
import type { SceneTransport } from '@src/lib/kcl/scene/connectionHandoff'
import { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import { Connection } from '@src/lib/engineConnection/connection'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { requireSuccess } from '@src/lib/editors/testViews'

afterEach(() => vi.useRealTimers())

function fixture(presentation: 'local' | 'streamed' = 'local') {
  const project = new AbortController()
  const handoff = createSceneConnectionHandoff(project.signal)
  const settingsActor = createTestSettings().actor
  const open = vi.fn(async (_signal: AbortSignal): Promise<SceneTransport> => {
    const manager = new ConnectionManager({ settingsActor })
    const current = new Connection({
      url: manager.generateWebsocketURL(presentation === 'local'),
      token: 'token',
      geometryOnly: presentation === 'local',
      handleOnDataChannelMessage: vi.fn(),
      recordShutdownTrigger: vi.fn(),
      tearDownManager: vi.fn(),
      rejectPendingCommand: vi.fn(),
      handleMessage: vi.fn(),
      getCloudProjectId: () => undefined,
    })
    current.connected = true
    manager.connection = current
    vi.spyOn(manager, 'isReady', 'get').mockReturnValue(true)
    const connection: SceneTransport['connection'] = {
      id: current.id,
      presentation,
      mediaStream: undefined,
      resize: vi.fn(),
      attachVideo: vi.fn(),
      dispose: vi.fn(),
      send: vi.fn<SceneTransport['connection']['send']>().mockResolvedValue({
        success: true,
        resp: {
          type: 'modeling',
          data: { modeling_response: { type: 'scene_clear_all', data: {} } },
        },
      }),
    }
    return { manager, connection }
  })
  return {
    project,
    open,
    acquireForExecutor: () =>
      handoff.acquire({
        signal: new AbortController().signal,
        owner: 'executor',
        token: 'token',
        presentation,
        open,
      }),
    acquire: (token = 'token', signal = new AbortController().signal) =>
      handoff.acquire({ signal, token, presentation, open }),
  }
}

it.each(['local', 'streamed'] as const)(
  'waits for outgoing work and clears the %s scene before reusing its transport',
  async (presentation) => {
    const { acquire, open, project } = fixture(presentation)
    const firstView = new AbortController()
    try {
      const first = requireSuccess(await acquire('token', firstView.signal))
      firstView.abort()
      const cleanup = Promise.withResolvers<undefined>()
      const released = first.release(cleanup.promise, 'handoff')
      const entered = vi.fn()
      const entering = acquire().then(entered)
      await Promise.resolve()
      expect(entered).not.toHaveBeenCalled()
      expect(first.connection.dispose).not.toHaveBeenCalled()
      cleanup.resolve(undefined)
      await released
      await entering
      expect(first.connection.send).toHaveBeenCalledWith(
        expect.objectContaining({ cmd: { type: 'scene_clear_all' } }),
        true
      )
      expect(entered).toHaveBeenCalledWith(
        expect.objectContaining({ connection: first.connection })
      )
      expect(open).toHaveBeenCalledOnce()
      project.abort()
      expect(first.connection.dispose).toHaveBeenCalledOnce()
    } finally {
      project.abort()
    }
  }
)

it('keeps the executor alive if its first presentation closes during startup', async () => {
  const { acquireForExecutor, project } = fixture()
  const opening = acquireForExecutor()
  project.abort()
  const shared = requireSuccess(await opening)
  expect(shared.connection.dispose).not.toHaveBeenCalled()
  await shared.release(Promise.resolve(), 'handoff')
  expect(shared.connection.dispose).toHaveBeenCalledOnce()
})

it('lets the first presentation switch files and close while a linked viewport keeps its model', async () => {
  const { acquire, acquireForExecutor, project } = fixture()
  const shared = requireSuccess(await acquireForExecutor())
  shared.detachFromPresentation?.()
  const next = requireSuccess(await acquire())
  expect(next.connection).not.toBe(shared.connection)
  await next.release(Promise.resolve(), 'handoff')
  project.abort()
  expect(next.connection.dispose).toHaveBeenCalledOnce()
  expect(shared.connection.dispose).not.toHaveBeenCalled()
  const cleanup = Promise.withResolvers<undefined>()
  const released = shared.release(cleanup.promise, 'handoff')
  expect(shared.connection.dispose).not.toHaveBeenCalled()
  cleanup.resolve(undefined)
  await released
  expect(shared.connection.send).not.toHaveBeenCalled()
  expect(shared.connection.dispose).toHaveBeenCalledOnce()
})

it('skips a cancelled waiter and opens a fresh connection if cleanup stalls', async () => {
  vi.useFakeTimers()
  const { acquire, open, project } = fixture()
  try {
    const first = requireSuccess(await acquire())
    const skipped = new AbortController()
    const waiting = acquire('token', skipped.signal)
    const next = acquire()
    skipped.abort()
    expect(await waiting).toBeInstanceOf(Error)
    const cleanup = Promise.withResolvers<undefined>()
    const released = first.release(cleanup.promise, 'handoff')
    await vi.advanceTimersByTimeAsync(3_000)
    await released
    const second = requireSuccess(await next)
    cleanup.resolve(undefined)
    expect(first.connection.dispose).toHaveBeenCalledOnce()
    expect(first.connection.send).not.toHaveBeenCalled()
    expect(second.connection).not.toBe(first.connection)
    expect(open).toHaveBeenCalledTimes(2)
  } finally {
    project.abort()
  }
})

it('closes the cached connection before acquiring under different credentials', async () => {
  const { acquire, project } = fixture()
  try {
    const first = requireSuccess(await acquire())
    await first.release(Promise.resolve(), 'handoff')
    const second = requireSuccess(await acquire('other-token'))
    expect(first.connection.dispose).toHaveBeenCalledOnce()
    expect(second.connection).not.toBe(first.connection)
  } finally {
    project.abort()
  }
})

it('opens a fresh connection if the engine declines to clear the outgoing scene', async () => {
  const { acquire, project } = fixture()
  try {
    const first = requireSuccess(await acquire())
    vi.mocked(first.connection.send).mockResolvedValueOnce([
      { success: false, errors: [] },
    ])
    await first.release(Promise.resolve(), 'handoff')
    const second = requireSuccess(await acquire())
    expect(second.connection).not.toBe(first.connection)
    expect(first.connection.dispose).toHaveBeenCalledOnce()
  } finally {
    project.abort()
  }
})

it('allows the next file to connect while a discarded scene is still retiring', async () => {
  const { acquire, project, open } = fixture()
  const cleanup = Promise.withResolvers<undefined>()
  try {
    const first = requireSuccess(await acquire())
    const released = first.release(cleanup.promise, 'drop')
    const next = acquire()
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(2))
    expect(requireSuccess(await next).connection).not.toBe(first.connection)
    cleanup.resolve(undefined)
    await released
  } finally {
    cleanup.resolve(undefined)
    project.abort()
  }
})

it('reports native cleanup failure even when the project closes before release', async () => {
  const { acquire, project } = fixture()
  const first = requireSuccess(await acquire())
  project.abort()
  const failure = new Error('Native cleanup failed')
  await expect(first.release(Promise.reject(failure), 'handoff')).rejects.toBe(
    failure
  )
})

it('reuses a presentation across mounts and releases only its own connection on close', async () => {
  const handoffs = createSceneHandoffs()
  const a = new AbortController()
  const b = new AbortController()
  const { open } = fixture()
  const acquire = (lifetime: AbortSignal) =>
    handoffs.forPresentation(lifetime).acquire({
      signal: new AbortController().signal,
      token: 'token',
      presentation: 'local',
      open,
    })
  try {
    const first = requireSuccess(await acquire(a.signal))
    await first.release(Promise.resolve(), 'handoff')
    const second = requireSuccess(await acquire(b.signal))
    const returning = requireSuccess(await acquire(a.signal))
    expect(returning.connection).toBe(first.connection)
    expect(second.connection).not.toBe(first.connection)
    await returning.release(Promise.resolve(), 'handoff')
    await second.release(Promise.resolve(), 'handoff')
    a.abort()
    expect(first.connection.dispose).toHaveBeenCalledOnce()
    expect(second.connection.dispose).not.toHaveBeenCalled()
    handoffs.dispose()
    expect(second.connection.dispose).toHaveBeenCalledOnce()
    expect(await acquire(b.signal)).toBeInstanceOf(Error)
    expect(open).toHaveBeenCalledTimes(2)
  } finally {
    handoffs.dispose()
  }
})

it('expires an unused connection but leaves a reclaimed connection alone', async () => {
  vi.useFakeTimers()
  const { acquire, project } = fixture()
  try {
    const first = requireSuccess(await acquire())
    await first.release(Promise.resolve(), 'handoff')
    const next = requireSuccess(await acquire())
    await vi.advanceTimersByTimeAsync(30_000)
    expect(next.connection).toBe(first.connection)
    expect(next.connection.dispose).not.toHaveBeenCalled()
    await next.release(Promise.resolve(), 'handoff')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(next.connection.dispose).toHaveBeenCalledOnce()
  } finally {
    project.abort()
  }
})

it.each([
  ['video_res_width', '1234', true],
  ['video_res_height', '567', true],
  ['kcl_version', '3.0', true],
  ['post_effect', 'phosphor', false],
  ['deployment_option', 'other', false],
] as const)(
  'checks %s when deciding whether to reuse a streamed connection',
  async (name, value, reuse) => {
    const { acquire, project } = fixture('streamed')
    try {
      const first = requireSuccess(await acquire())
      await first.release(Promise.resolve(), 'handoff')
      const requested = new URL(first.manager.generateWebsocketURL())
      requested.searchParams.set(name, value)
      vi.spyOn(first.manager, 'generateWebsocketURL').mockReturnValue(
        requested.href
      )
      const next = requireSuccess(await acquire())
      expect(next.connection === first.connection).toBe(reuse)
    } finally {
      project.abort()
    }
  }
)
