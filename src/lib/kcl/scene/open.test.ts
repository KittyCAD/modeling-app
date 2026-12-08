import { createTestKclExecutionSettings } from '@src/lib/kcl/scene/executionSettingsTestUtils'
import { SceneExecutionEvents } from '@src/lib/kcl/scene/execution'
import { signal } from '@preact/signals-core'
import { emptyExecState } from '@src/lang/wasm'
import { createKclRuntime } from '@src/lib/kcl/execution/runtime'
import { openKclScene } from '@src/lib/kcl/scene/open'
import { createScenePresentationPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import {
  connectScene,
  type SceneConnection,
} from '@src/lib/kcl/scene/connection'
import {
  EngineConnectionManagerEvents,
  EngineConnectionEvents,
} from '@src/lib/engineConnection/utils'
import { Themes } from '@src/lib/theme'
import { getLocalSceneMeasurementState } from '@src/registry/extensions/engineScene/localSceneMeasurements'
import type { EngineCommand } from '@src/lang/std/artifactGraph'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  createTestKclRuntime,
  createTestKclScene,
  createTestSettings,
} from '@src/lib/kcl/testFixtures'

const owned = vi.hoisted(() => {
  const managers: TestManager[] = []
  const cameras: TestInfra['camControls'][] = []
  const infra: TestInfra[] = []
  const disposeInfra = vi.fn()
  class TestManager extends EventTarget {
    connection: EventTarget | undefined = new EventTarget()
    isReady = true
    localSceneDisconnected = signal(false)
    private reconnect: ((forExecution: boolean) => Promise<boolean>) | undefined
    setLocalSceneReconnect = (
      reconnect: (forExecution: boolean) => Promise<boolean>
    ) => {
      this.reconnect = reconnect
      return () => {
        this.reconnect = undefined
        this.localSceneDisconnected.value = false
      }
    }
    ensureEngineModel = async (forExecution = false) => {
      const ready = await this.reconnect?.(forExecution)
      if (ready) this.localSceneDisconnected.value = false
      return ready === true
    }
    disconnectLocalSceneIfIdle = () => {
      this.localSceneDisconnected.value = true
      this.isReady = false
      this.connection = undefined
    }
    sendSceneCommand = vi.fn(async () => null)
    handleResize = vi.fn(async () => {})
    settings = { viewportRendering: {} }
    pendingCommands = {}
    constructor() {
      super()
      managers.push(this)
    }
    setTheme = vi.fn(async () => {})
    setDefaultSystemProperties = vi.fn(async () => {})
    setHighlightEdges = vi.fn(async () => {})
    setShowScaleGrid = vi.fn(async () => {})
    setViewportRendering = vi.fn()
  }
  class TestInfra {
    theme = 'system'
    resumeRendering = vi.fn()
    renderer = { domElement: document.createElement('canvas') }
    labelRenderer = { domElement: document.createElement('div') }
    camControls = {
      localCameraMode: false,
      resetLocalCameraToDefaultView: vi.fn(),
      onWindowResize: vi.fn(),
      initTouchControls: vi.fn(),
      setCameraProjection: vi.fn(async () => {}),
      setCameraView: vi.fn(async () => {}),
    }
    constructor() {
      cameras.push(this.camControls)
      infra.push(this)
    }
    localRenderer: {
      hasCompleteSketchFrames: () => boolean
      dispose: () => void
    } | null = null
    animate = vi.fn()
    onCanvasResized = vi.fn()
    dispose = disposeInfra
  }
  return { managers, cameras, infra, disposeInfra, TestManager, TestInfra }
})
vi.mock('@src/lib/engineConnection/connectionManager', () => ({
  ConnectionManager: owned.TestManager,
}))
vi.mock('@src/clientSideScene/sceneInfra', () => ({
  SceneInfra: owned.TestInfra,
}))
vi.mock('@src/lib/kcl/scene/connection', () => ({ connectScene: vi.fn() }))
vi.mock('@src/lib/kcl/execution/runtime', () => ({ createKclRuntime: vi.fn() }))
vi.mock('@src/lib/resetCameraPosition', () => ({
  resetCameraPosition: vi.fn(async () => {}),
}))
beforeEach(() => {
  vi.clearAllMocks()
  owned.managers.length = 0
  owned.cameras.length = 0
  owned.infra.length = 0
})
function setup() {
  const connection = {
    presentation: 'streamed',
    id: 'test-connection',
    mediaStream: undefined,
    attachVideo: vi.fn<SceneConnection['attachVideo']>(() =>
      vi.fn<() => void>()
    ),
    resize: vi.fn<SceneConnection['resize']>(async () => {}),
    send: vi.fn<SceneConnection['send']>(async () => null),
    dispose: vi.fn(),
  } satisfies SceneConnection
  const model = createTestKclRuntime()
  vi.mocked(connectScene).mockResolvedValue(connection)
  vi.mocked(createKclRuntime).mockResolvedValue(model)
  const settings = createTestSettings()
  const preferences = createScenePresentationPreferences(
    () => settings.current.value
  )
  return {
    connection,
    model,
    preferences,
    options: {
      wasm: new Promise<ModuleType>(() => {}),
      settings,
      preferences,
      nativeSettings: createTestKclExecutionSettings(
        () => settings.current.value
      ),
      token: 'token',
      size: { width: 640, height: 360 },
      signal: new AbortController().signal,
      onDisconnect: vi.fn(),
    },
  }
}
it.each(['local', 'streamed'] as const)(
  'supplies the native model to the %s presentation and releases owned resources',
  async (presentation) => {
    const { connection, model, preferences, options } = setup()
    const scene = await openKclScene({ ...options, presentation })
    if (scene instanceof Error) return expect.fail(scene.message)
    expect(connectScene).toHaveBeenCalledWith(
      expect.objectContaining({ presentation, manager: owned.managers[0] })
    )
    expect(scene.element.querySelectorAll('video')).toHaveLength(
      presentation === 'streamed' ? 1 : 0
    )
    expect(connection.attachVideo).toHaveBeenCalledTimes(
      presentation === 'streamed' ? 1 : 0
    )
    await scene.applySettings()
    expect(connection.send).not.toHaveBeenCalled()
    if (presentation === 'local') {
      expect(scene.localHost?.sceneInfra.camControls.localCameraMode).toBe(true)
      model.state.value = { ...emptyExecState(), engineSceneGeneration: 7 }
      expect(scene.localHost?.currentSceneGeneration()).toBe(7)
      expect(scene.localHost?.sceneGeneration.value).toBe(7)
      model.failed.value = true
      expect(scene.localHost?.hasErrors()).toBe(true)
      expect(scene.localHost?.exportModel).toBe(model.exportModel)
    } else expect(scene.localHost).toBeUndefined()
    await scene.dispose()
    await scene.dispose()
    expect(model.dispose).toHaveBeenCalledOnce()
    expect(connection.dispose).toHaveBeenCalledOnce()
    preferences.dispose()
  }
)
it.each(['local', 'streamed'] as const)(
  'keeps the %s scene and connection alive until native owner cleanup finishes',
  async (presentation) => {
    const { connection, model, preferences, options } = setup()
    const cleanup = Promise.withResolvers<undefined>()
    model.dispose.mockImplementation(() => cleanup.promise)
    const scene = await openKclScene({ ...options, presentation })
    if (scene instanceof Error) throw scene
    const detachVideo = connection.attachVideo.mock.results[0]?.value
    const closing = scene.dispose()
    try {
      expect(model.dispose).toHaveBeenCalledOnce()
      expect(owned.disposeInfra).not.toHaveBeenCalled()
      expect(connection.dispose).not.toHaveBeenCalled()
      if (detachVideo) expect(detachVideo).not.toHaveBeenCalled()
      expect(scene.dispose()).toBe(closing)
      cleanup.resolve(undefined)
      await closing
      expect(owned.disposeInfra).toHaveBeenCalledOnce()
      expect(connection.dispose).toHaveBeenCalledOnce()
      if (detachVideo) expect(detachVideo).toHaveBeenCalledOnce()
    } finally {
      cleanup.resolve(undefined)
      await closing
      preferences.dispose()
    }
  }
)

it('releases scene resources even if native owner cleanup rejects', async () => {
  const { connection, model, preferences, options } = setup()
  const failure = new Error('Sketch exit failed')
  model.dispose.mockRejectedValue(failure)
  const scene = await openKclScene({ ...options, presentation: 'streamed' })
  if (scene instanceof Error) throw scene
  try {
    await expect(scene.dispose()).rejects.toBe(failure)
    expect(owned.disposeInfra).toHaveBeenCalledOnce()
    expect(connection.dispose).toHaveBeenCalledOnce()
  } finally {
    preferences.dispose()
  }
})

it('frames a local camera only once across renderer attachments, and independently for another scene', async () => {
  const { options, preferences } = setup()
  const first = await openKclScene({ ...options, presentation: 'local' })
  const second = await openKclScene({ ...options, presentation: 'local' })
  if (first instanceof Error || second instanceof Error)
    return expect.fail('Unable to open scenes')
  try {
    expect(first.localHost?.claimInitialCameraFrame?.()).toBe(true)
    expect(first.localHost?.claimInitialCameraFrame?.()).toBe(false)
    expect(second.localHost?.claimInitialCameraFrame?.()).toBe(true)
  } finally {
    await first.dispose()
    await second.dispose()
    preferences.dispose()
  }
})

it('does not share a connection manager or camera between KCL scenes', async () => {
  const { options, preferences } = setup()
  const first = await openKclScene({ ...options, presentation: 'local' })
  const second = await openKclScene({ ...options, presentation: 'streamed' })
  expect(owned.managers[0]).not.toBe(owned.managers[1])
  expect(owned.cameras[0]).not.toBe(owned.cameras[1])
  if (!(first instanceof Error)) await first.dispose()
  if (!(second instanceof Error)) await second.dispose()
  preferences.dispose()
})
it('releases a connection if native startup completes after cancellation', async () => {
  const { options, preferences, model, connection } = setup()
  const pending =
    Promise.withResolvers<Awaited<ReturnType<typeof createKclRuntime>>>()
  vi.mocked(createKclRuntime).mockReturnValue(pending.promise)
  const controller = new AbortController()
  const opening = openKclScene({
    ...options,
    signal: controller.signal,
    presentation: 'local',
  })
  await vi.waitFor(() => expect(createKclRuntime).toHaveBeenCalledOnce())
  controller.abort()
  pending.resolve(model)
  expect(await opening).toBeInstanceOf(Error)
  expect(connection.dispose).toHaveBeenCalledOnce()
  expect(model.dispose).toHaveBeenCalledOnce()
  expect(owned.cameras).toHaveLength(0)
  preferences.dispose()
})

it('applies only changed camera and stream preferences, preserving the camera on renderer changes', async () => {
  const { options, preferences } = setup()
  const scene = await openKclScene({ ...options, presentation: 'streamed' })
  if (scene instanceof Error) return expect.fail(scene.message)
  const camera = owned.cameras[0]
  const manager = owned.managers[0]
  try {
    await scene.applySettings()
    options.settings.current.peek().modeling.highlightEdges.user =
      !options.settings.current.peek().modeling.highlightEdges.current
    await scene.applySettings()
    await scene.applySettings()
    expect(camera.setCameraProjection).toHaveBeenCalledOnce()
    expect(camera.initTouchControls).toHaveBeenCalledOnce()
    expect(manager.setTheme).toHaveBeenCalledOnce()
    expect(manager.setViewportRendering).toHaveBeenCalledOnce()
    options.settings.current.peek().modeling.cameraProjection.user =
      options.settings.current.peek().modeling.cameraProjection.current ===
      'orthographic'
        ? 'perspective'
        : 'orthographic'
    await scene.applySettings()
    expect(camera.setCameraProjection).toHaveBeenCalledTimes(2)
    expect(camera.initTouchControls).toHaveBeenCalledOnce()
    expect(manager.setTheme).toHaveBeenCalledOnce()
    expect(manager.setViewportRendering).toHaveBeenCalledOnce()
  } finally {
    await scene.dispose()
    preferences.dispose()
  }
})

it.each(['local', 'streamed'] as const)(
  'releases the %s connection and its close listener if native startup fails',
  async (presentation) => {
    const { options, preferences, connection } = setup()
    const failure = new Error('Native initialization failed')
    vi.mocked(createKclRuntime).mockRejectedValueOnce(failure)
    expect(await openKclScene({ ...options, presentation })).toBe(failure)
    expect(connection.dispose).toHaveBeenCalledOnce()
    const manager = owned.managers[0]
    manager.connection?.dispatchEvent(new Event(EngineConnectionEvents.Closed))
    expect(options.onDisconnect).not.toHaveBeenCalled()
    expect(owned.cameras).toHaveLength(0)
    preferences.dispose()
  }
)

it('releases native and Three.js resources when video cannot attach', async () => {
  const { options, preferences, connection, model } = setup()
  const failure = new Error('Video attachment failed')
  connection.attachVideo.mockReturnValueOnce(failure)
  expect(await openKclScene({ ...options, presentation: 'streamed' })).toBe(
    failure
  )
  expect(connection.dispose).toHaveBeenCalledOnce()
  expect(model.dispose).toHaveBeenCalledOnce()
  expect(owned.disposeInfra).toHaveBeenCalledOnce()
  preferences.dispose()
})

it('tracks the captured connection and removes its close listener on disposal', async () => {
  const { options, preferences } = setup()
  const scene = await openKclScene({ ...options, presentation: 'local' })
  if (scene instanceof Error) return expect.fail(scene.message)
  const manager = owned.managers[0]
  const opened = manager.connection!
  expect(scene.isConnected()).toBe(true)
  manager.connection = new EventTarget()
  expect(scene.isConnected()).toBe(false)
  manager.connection.dispatchEvent(new Event(EngineConnectionEvents.Closed))
  expect(options.onDisconnect).not.toHaveBeenCalled()
  opened.dispatchEvent(new Event(EngineConnectionEvents.Closed))
  expect(options.onDisconnect).toHaveBeenCalledOnce()
  await scene.dispose()
  opened.dispatchEvent(new Event(EngineConnectionEvents.Closed))
  expect(options.onDisconnect).toHaveBeenCalledOnce()
  preferences.dispose()
})

it.each(['local', 'streamed'] as const)(
  'keeps sketch overlays contrasted against the %s viewport when theme or rendering style changes',
  async (presentation) => {
    const { options, preferences } = setup()
    const settings = options.settings.current.peek()
    settings.app.theme.user = Themes.Light
    settings.modeling.viewportRendering.user = 'default'
    const scene = await openKclScene({ ...options, presentation })
    if (scene instanceof Error) return expect.fail(scene.message)
    const infra = owned.infra[0]
    try {
      // Overlay contrast must be ready before opening sketch or awaiting camera updates.
      expect(infra.theme).toBe(Themes.Dark)
      await scene.applySettings()
      expect(infra.theme).toBe(Themes.Dark)
      infra.resumeRendering.mockClear()
      settings.modeling.viewportRendering.user = 'retrocad'
      await scene.applySettings()
      expect(infra.theme).toBe(
        presentation === 'local' ? Themes.Dark : Themes.Light
      )
      if (presentation === 'streamed')
        expect(infra.resumeRendering).toHaveBeenCalled()
      settings.app.theme.user = Themes.Dark
      await scene.applySettings()
      expect(infra.theme).toBe(Themes.Light)
      settings.modeling.viewportRendering.user = 'default'
      await scene.applySettings()
      infra.resumeRendering.mockClear()
      settings.app.theme.user = Themes.Light
      await scene.applySettings()
      expect(infra.theme).toBe(Themes.Dark)
      expect(infra.resumeRendering).toHaveBeenCalled()
    } finally {
      await scene.dispose()
      preferences.dispose()
    }
  }
)

it.each([
  EngineConnectionManagerEvents.WebsocketClosed,
  EngineConnectionManagerEvents.peerConnectionDisconnected,
  EngineConnectionManagerEvents.peerConnectionFailed,
  EngineConnectionManagerEvents.dataChannelClose,
])(
  'reports %s for the captured scene and stops listening after disposal',
  async (event) => {
    const { options, preferences } = setup()
    const scene = await openKclScene({ ...options, presentation: 'streamed' })
    if (scene instanceof Error) throw scene
    const manager = owned.managers[0]
    manager.dispatchEvent(
      new CustomEvent(event, {
        detail: { code: '1006', reconnectRequested: false },
      })
    )
    expect(options.onDisconnect).toHaveBeenCalledWith(
      expect.objectContaining({
        retryable: true,
        details: expect.objectContaining({
          eventType: event,
          websocketCloseCode: '1006',
          reconnectRequested: false,
        }),
      })
    )
    options.onDisconnect.mockClear()
    await scene.dispose()
    manager.dispatchEvent(
      new CustomEvent(event, {
        detail: { code: '1006', reconnectRequested: false },
      })
    )
    expect(options.onDisconnect).not.toHaveBeenCalled()
    preferences.dispose()
  }
)

it('does not fit a newly loaded local model over a restored camera', async () => {
  const { options, preferences } = setup()
  const scene = await openKclScene({ ...options, presentation: 'local' })
  if (scene instanceof Error) return expect.fail(scene.message)
  const pose = { ...createTestKclScene().snapshotCamera(), is_ortho: true }
  try {
    await scene.restoreCamera(pose)
    expect(scene.localHost?.claimInitialCameraFrame?.()).toBe(false)
    expect(owned.cameras[0].setCameraView).toHaveBeenCalledWith(pose)
  } finally {
    await scene.dispose()
    preferences.dispose()
  }
})
it.each(['local', 'streamed'] as const)(
  'invalidates %s view selection and dialog targets on each execution',
  async (presentation) => {
    const { model, options, preferences } = setup()
    const scene = await openKclScene({ ...options, presentation })
    if (scene instanceof Error) return expect.fail(scene.message)
    const done = () =>
      model.events.dispatchEvent(
        new CustomEvent(SceneExecutionEvents.ExecutionDone, {
          detail: { successful: true },
        })
      )
    try {
      expect(scene.selection.pickingEnabled.peek()).toBe(false)
      done()
      const original = scene.selection.model.peek()
      expect(original).not.toBeNull()
      model.events.dispatchEvent(
        new CustomEvent(SceneExecutionEvents.ExecutionDone, {
          detail: { successful: 'invalid payload' },
        })
      )
      expect(scene.selection.model.peek()).toBe(original)
      const dialog = scene.selection.beginPicking({ arguments: [] })
      if (dialog instanceof Error) return expect.fail(dialog.message)
      model.executing.value = true
      expect(scene.selection.model.peek()).toBeNull()
      expect(dialog.model.peek()).toBeNull()
      model.executing.value = false
      done()
      expect(scene.selection.model.peek()).not.toBe(original)
      expect(dialog.validate([])).toBeInstanceOf(Error)
      expect(dialog.bindCurrentModel()).toBeUndefined()
    } finally {
      await scene.dispose()
      preferences.dispose()
    }
  }
)

it('replaces only the local transport and restores the model only for a mutation', async () => {
  const { connection, options, model, preferences } = setup()
  let token = 'initial'
  const scene = await openKclScene({
    ...options,
    getToken: () => token,
    presentation: 'local',
  })
  if (scene instanceof Error) throw scene
  const local = scene.localTransport!
  const manager = owned.managers[0]
  const infra = owned.infra[0]
  infra.localRenderer = {
    hasCompleteSketchFrames: () => true,
    dispose: vi.fn(),
  }
  model.state.value = { ...emptyExecState(), engineSceneGeneration: 1 }
  const measurements = getLocalSceneMeasurementState(model.events)
  const sendModelingCommand = vi.fn(async () => null)
  measurements.value = { generation: 0, status: 'ready', sendModelingCommand }
  local.disconnectIfReady()
  expect(local.disconnected.peek()).toBe(false)
  measurements.value = { generation: 1, status: 'ready', sendModelingCommand }
  const firstSocket = manager.connection!
  local.disconnectIfReady()
  expect(local.disconnected.peek()).toBe(true)
  expect(scene.isConnected()).toBe(false)
  expect(connection.dispose).toHaveBeenCalledOnce()
  firstSocket.dispatchEvent(new Event(EngineConnectionEvents.Closed))
  expect(options.onDisconnect).not.toHaveBeenCalled()

  const query: EngineCommand = {
    type: 'modeling_cmd_req',
    cmd_id: 'local-pick',
    cmd: { type: 'select_get' },
  }
  await scene.commands.sendSceneCommand(query)
  expect(manager.sendSceneCommand).toHaveBeenCalledWith(query)
  expect(connection.send).not.toHaveBeenCalled()
  await scene.resize({ width: 640, height: 480 })
  expect(manager.handleResize).toHaveBeenCalledWith({ width: 640, height: 480 })

  const replacement = { ...connection, id: 'replacement', dispose: vi.fn() }
  vi.mocked(connectScene).mockImplementation(async () => {
    manager.connection = new EventTarget()
    manager.isReady = true
    return replacement
  })
  token = 'refreshed'
  expect(await local.wake()).toBe(true)
  expect(connectScene).toHaveBeenLastCalledWith(
    expect.objectContaining({
      token: 'refreshed',
      size: { width: 640, height: 480 },
    })
  )
  expect(local.disconnected.peek()).toBe(false)
  expect(scene.isConnected()).toBe(true)
  expect(model.restoreEngineModel).not.toHaveBeenCalled()
  expect(owned.disposeInfra).not.toHaveBeenCalled()
  expect(createKclRuntime).toHaveBeenCalledOnce()

  local.disconnectIfReady()
  const restored = vi.fn(async () => {})
  const stopRestoring = local.onModelRestored(restored)
  try {
    expect(await manager.ensureEngineModel()).toBe(true)
    expect(model.restoreEngineModel).toHaveBeenCalledOnce()
    expect(restored).toHaveBeenCalledOnce()
    expect(model.restoreEngineModel).toHaveBeenCalledBefore(restored)
  } finally {
    stopRestoring()
    await scene.dispose()
    preferences.dispose()
  }
})
