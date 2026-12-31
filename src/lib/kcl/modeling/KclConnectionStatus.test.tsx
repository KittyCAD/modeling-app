import { signal } from '@preact/signals-core'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { KclConnectionStatus } from '@src/lib/kcl/modeling/KclConnectionStatus'
import { createTestKclExecutionSettings } from '@src/lib/kcl/scene/executionSettingsTestUtils'
import {
  type KclSceneResource,
  type OpenKclScene,
  openKclScene,
} from '@src/lib/kcl/scene/open'
import { createScenePresentationPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import {
  createKclSession,
  type KclSession,
} from '@src/lib/kcl/modeling/session'
import { createSceneConnectionHandoff } from '@src/lib/kcl/scene/connectionHandoff'
import { isErr } from '@src/lib/trap'
import {
  createTestKclScene,
  createTestSettings,
} from '@src/lib/kcl/testFixtures'

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  )
})
afterEach(() => vi.unstubAllGlobals())

function viewport() {
  const container = document.createElement('div')
  Object.defineProperties(container, {
    clientWidth: { value: 200 },
    clientHeight: { value: 150 },
  })
  return container
}

it('shows how to switch to local rendering when H.264 is unavailable', async () => {
  vi.stubGlobal(
    'RTCPeerConnection',
    class {
      addTransceiver = vi.fn()
      close = vi.fn()
      createOffer = vi.fn().mockResolvedValue({
        sdp: 'm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=rtpmap:96 VP8/90000',
      })
    }
  )
  const settings = createTestSettings()
  const current = () => settings.current.value
  const preferences = createScenePresentationPreferences(current)
  const session = createKclSession(
    (size, signal, onDisconnect) =>
      openKclScene({
        wasm: new Promise(() => {}),
        settings,
        preferences,
        nativeSettings: createTestKclExecutionSettings(current),
        token: 'token',
        presentation: 'streamed',
        size,
        signal,
        onDisconnect,
      }),
    vi.fn()
  )
  const mounted = render(<KclConnectionStatus session={session} />)
  try {
    await act(async () => {
      session.attach(viewport())
    })
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('H.264')
    expect(alert).toHaveTextContent(
      /User settings.*Modeling.*Use Local Renderer/
    )
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(session.state.peek()).toMatchObject({
      type: 'error',
      error: { retryable: false },
    })
  } finally {
    mounted.unmount()
    session.dispose()
    preferences.dispose()
  }
})

it('shows an idle pause without an outage warning', () => {
  const state = signal<KclSession['state']['value']>({ type: 'idle' })
  const reconnect = vi.fn()
  render(<KclConnectionStatus session={{ state, reconnect }} />)

  const status = screen.getByRole('status')
  expect(status).toHaveTextContent('Scene paused')
  expect(status.querySelector('svg[aria-label="pause"]')).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(screen.queryByRole('link')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /Reconnect$/ }))
  expect(reconnect).toHaveBeenCalledOnce()
})

it.each(['streamed', 'local'] as const)(
  'retries a failed %s scene through its owner and removes connection UI when ready',
  async (presentation) => {
    const first = Promise.withResolvers<KclSceneResource | Error>()
    const retry = Promise.withResolvers<KclSceneResource | Error>()
    const open = vi
      .fn<OpenKclScene>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(retry.promise)
    const refresh = vi.fn()
    const session = createKclSession(open, refresh)
    const container = viewport()
    session.attach(container)
    const resource = createTestKclScene(presentation)
    const mounted = render(<KclConnectionStatus session={session} />)
    try {
      expect(
        screen.getByText('Connecting and setting up scene...')
      ).toBeInTheDocument()
      await act(async () => {
        first.resolve(new Error('The scene connection was refused'))
      })
      expect(screen.getByRole('alert')).toHaveTextContent(
        'The scene connection was refused'
      )
      expect(screen.getByRole('link')).toHaveAttribute(
        'href',
        'https://status.zoo.dev'
      )
      fireEvent.click(screen.getByRole('button', { name: /Reconnect$/ }))
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(
        screen.getByText('Connecting and setting up scene...')
      ).toBeInTheDocument()
      session.reconnect()
      await act(async () => {
        retry.resolve(resource)
      })
      expect(screen.queryByTestId('loading-engine')).not.toBeInTheDocument()
      expect(session.resource.peek()).toBe(resource)
      expect(open).toHaveBeenCalledTimes(2)
      expect(refresh).toHaveBeenCalledOnce()
      session.reconnect()
      expect(session.resource.peek()).toBe(resource)
      expect(open).toHaveBeenCalledTimes(2)
    } finally {
      mounted.unmount()
      session.dispose()
    }
  }
)

it('skips the connection spinner when switching to a file on a shared transport', async () => {
  const scene = Promise.withResolvers<KclSceneResource>()
  const session = createKclSession(() => scene.promise, vi.fn())
  const container = viewport()
  const mounted = render(<KclConnectionStatus session={session} />)
  try {
    expect(screen.queryByTestId('loading-engine')).not.toBeInTheDocument()
    session.attach(container, { acquire: vi.fn() })
    expect(screen.queryByTestId('loading-engine')).not.toBeInTheDocument()
    await act(async () => scene.resolve(createTestKclScene('local')))
    expect(session.state.peek().type).toBe('ready')
    expect(screen.queryByTestId('loading-engine')).not.toBeInTheDocument()
  } finally {
    mounted.unmount()
    session.dispose()
  }
})

it('keeps a file handoff quiet until the policy needs a new connection', async () => {
  const project = new AbortController()
  const connection = Promise.withResolvers<Error>()
  const session = createKclSession(async (_, signal, _disconnect, policy) => {
    if (!policy) throw new Error('Missing handoff policy')
    const lease = await policy.acquire({
      signal,
      token: undefined,
      presentation: 'local',
      open: () => connection.promise,
    })
    if (isErr(lease)) return lease
    return createTestKclScene('local')
  }, vi.fn())
  const container = viewport()
  const mounted = render(<KclConnectionStatus session={session} />)
  try {
    expect(screen.queryByTestId('loading-engine')).not.toBeInTheDocument()
    await act(async () => {
      session.attach(container, createSceneConnectionHandoff(project.signal))
    })
    expect(screen.getByTestId('loading-engine')).toBeInTheDocument()
    await act(async () => connection.resolve(new Error('Connection refused')))
    expect(screen.getByRole('alert')).toHaveTextContent('Connection refused')
  } finally {
    mounted.unmount()
    session.dispose()
    project.abort()
  }
})
