import { afterEach, expect, it, vi } from 'vitest'
import { createSceneConnectionHandoff } from '@src/lib/kcl/scene/connectionHandoff'
import type { SceneTransport } from '@src/lib/kcl/scene/connectionHandoff'
import type { KclVersion } from '@rust/kcl-lib/bindings/KclVersion'

afterEach(() => vi.useRealTimers())

function fixture() {
  const project = new AbortController()
  const handoff = createSceneConnectionHandoff(project.signal)
  const open = vi.fn(async (_signal: AbortSignal) => {
    const send = vi.fn(async () => ({ success: true }))
    const dispose = vi.fn()
    const id = String(open.mock.calls.length)
    const url = 'wss://engine.test/?geometry_only=true&video_res_width=500'
    const manager = {
      connection: { id, url },
      generateWebsocketURL: (_local: boolean, version?: KclVersion) =>
        version
          ? 'wss://engine.test/?geometry_only=true&kcl_version=' + version
          : 'wss://engine.test/?geometry_only=true&video_res_width=600',
      isReady: true,
      pendingCommands: {},
      clearCommandLogs: vi.fn(),
    } as unknown as SceneTransport['manager']
    const connection = {
      id,
      presentation: 'local',
      dispose,
      send,
    } as unknown as SceneTransport['connection']
    return { manager, connection }
  })
  return {
    project,
    open,
    acquire: (token = 'token', signal = new AbortController().signal) =>
      handoff.acquire({ signal, token, presentation: 'local', open }),
  }
}

it('waits for outgoing work and clears the scene before reusing its transport', async () => {
  const { acquire, open, project } = fixture()
  const firstView = new AbortController()
  try {
    const first = await acquire('token', firstView.signal)
    if (first instanceof Error) throw first
    firstView.abort()
    const cleanup = Promise.withResolvers<undefined>()
    const released = first.release(cleanup.promise, true)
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
})

it('skips a cancelled waiter and opens a fresh connection if cleanup stalls', async () => {
  vi.useFakeTimers()
  const { acquire, open, project } = fixture()
  try {
    const first = await acquire()
    if (first instanceof Error) throw first
    const skipped = new AbortController()
    const waiting = acquire('token', skipped.signal)
    const next = acquire()
    skipped.abort()
    expect(await waiting).toBeInstanceOf(Error)
    const cleanup = Promise.withResolvers<undefined>()
    const released = first.release(cleanup.promise, true)
    await vi.advanceTimersByTimeAsync(3_000)
    await released
    const second = await next
    if (second instanceof Error) throw second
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
    const first = await acquire()
    if (first instanceof Error) throw first
    await first.release(Promise.resolve(), true)
    const second = await acquire('other-token')
    if (second instanceof Error) throw second
    expect(first.connection.dispose).toHaveBeenCalledOnce()
    expect(second.connection).not.toBe(first.connection)
  } finally {
    project.abort()
  }
})
