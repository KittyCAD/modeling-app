import { encode } from '@msgpack/msgpack'
const reportClientError = vi.hoisted(() => vi.fn())

vi.mock('@src/lib/clientErrors', async (importOriginal) => {
  const actual = await importOriginal<typeof ClientErrorsModule>()
  return { ...actual, reportClientError }
})

import type { ModelingCmdReq } from '@kittycad/lib'
import type * as ClientErrorsModule from '@src/lib/clientErrors'
import type {
  BatchResponse,
  WebSocketRequest,
  WebSocketResponse,
} from '@kittycad/lib'
import { PENDING_COMMAND_TIMEOUT } from '@src/lib/constants'
import { EngineDebugger } from '@src/lib/debugger'
import { Connection } from '@src/lib/engineConnection/connection'
import { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import {
  EngineConnectionManagerEvents,
  type EngineDisconnectEventDetail,
} from '@src/lib/engineConnection/utils'
import type { SettingsActorType } from '@src/machines/settingsMachine'
import { createSettings } from '@src/lib/settings/initialSettings'
import { getNormalisedCoordinates, promiseFactory } from '@src/lib/utils'
import { getThemeColorForEngine, Themes } from '@src/lib/theme'
import { afterEach, describe, expect, it, vi } from 'vitest'

class ReconnectTestWebSocket extends EventTarget {
  static OPEN = 1
  static CLOSED = 3
  static instances: ReconnectTestWebSocket[] = []
  readyState = ReconnectTestWebSocket.OPEN
  binaryType: BinaryType = 'blob'
  send = vi.fn()
  close = vi.fn(() => {
    this.readyState = 2
  })

  constructor(readonly url = '') {
    super()
    ReconnectTestWebSocket.instances.push(this)
  }

  finishClose(code: number) {
    this.readyState = ReconnectTestWebSocket.CLOSED
    this.dispatchEvent(new CloseEvent('close', { code }))
  }

  receive(message: object) {
    this.dispatchEvent(
      new MessageEvent('message', { data: JSON.stringify(message) })
    )
  }
}

function createConnectionManager(
  settings = createSettings(),
  allowImplicitField = false,
  devGeometryPort?: number,
  onModelingVisibility?: (id: string, hidden: boolean) => void
) {
  return new ConnectionManager({
    onModelingVisibility,
    settingsActor: {
      getSnapshot: () => ({ context: settings }),
    } as unknown as SettingsActorType,
    allowImplicitField,
    devGeometryPort,
  })
}

function addConnectedState(manager: ConnectionManager) {
  manager.connection = {
    id: 'connection-1',
    apiCallId: 'api-call-1',
    connected: true,
    websocket: { readyState: WebSocket.OPEN },
    peerConnection: {
      connectionState: 'connected',
      iceConnectionState: 'connected',
    },
    unreliableDataChannel: { readyState: 'open' },
    deferredConnection: null,
    deferredMediaStreamAndWebrtcStatsCollector: null,
    deferredPeerConnection: null,
    deferredSdpAnswer: null,
    disconnectAll: vi.fn(),
  } as unknown as Connection
  manager.started = true
  return manager.connection
}

const settingUpdates = [
  {
    name: 'theme',
    expectedCommands: [
      expect.objectContaining({
        type: 'set_background_color',
        color: getThemeColorForEngine(Themes.Dark),
      }),
      expect.objectContaining({
        type: 'set_default_system_properties',
        color: getThemeColorForEngine(Themes.Light),
      }),
    ],
    update: (
      manager: ConnectionManager,
      latest: boolean,
      isCurrent: () => boolean
    ) => manager.setTheme(latest ? Themes.Dark : Themes.Light, isCurrent),
  },
  {
    name: 'backface',
    expectedCommands: [
      expect.objectContaining({
        type: 'set_default_system_properties',
        backface_color: { r: 0, g: 1, b: 0, a: 1 },
      }),
    ],
    update: (
      manager: ConnectionManager,
      latest: boolean,
      isCurrent: () => boolean
    ) =>
      manager.setDefaultSystemProperties(
        latest ? '#00ff00' : '#ff0000',
        isCurrent
      ),
  },
  {
    name: 'edge visibility',
    expectedCommands: [{ type: 'edge_lines_visible', hidden: true }],
    update: (
      manager: ConnectionManager,
      latest: boolean,
      isCurrent: () => boolean
    ) => manager.setHighlightEdges(!latest, isCurrent),
  },
]

function startConnectionManager(
  manager: ConnectionManager,
  { width, height }: { width: number; height: number }
) {
  return manager.start({
    width,
    height,
    token: 'token',
    setStreamIsReady: vi.fn(),
  })
}

function sceneCameraBatch(
  responses = true
): Extract<WebSocketRequest, { type: 'modeling_cmd_batch_req' }> {
  return {
    type: 'modeling_cmd_batch_req',
    batch_id: 'scene-batch',
    responses,
    requests: [
      {
        cmd_id: 'enable',
        cmd: {
          type: 'enable_sketch_mode',
          entity_id: 'plane',
          animated: false,
          ortho: true,
          adjust_camera: true,
        },
      },
      { cmd_id: 'settings', cmd: { type: 'default_camera_get_settings' } },
    ],
  }
}

const sceneCameraBatchResponse = {
  success: true,
  request_id: 'scene-batch',
  resp: {
    type: 'modeling_batch',
    data: {
      responses: {
        // Deliberately reversed: callbacks must follow requests, not map order.
        settings: {
          response: {
            type: 'default_camera_get_settings',
            data: {
              settings: {
                center: { x: 0, y: 0, z: 0 },
                pos: { x: 0, y: 0, z: 10 },
                up: { x: 0, y: 1, z: 0 },
                orientation: { x: 0, y: 0, z: 0, w: 1 },
                ortho: true,
              },
            },
          },
        },
        enable: { response: { type: 'enable_sketch_mode', data: {} } },
      },
    },
  },
} satisfies WebSocketResponse

function message(response: WebSocketResponse) {
  return new MessageEvent('message', { data: JSON.stringify(response) })
}

function createTransport(manager: ConnectionManager) {
  return new Connection({
    url: 'ws://localhost/modeling-test',
    token: 'test-token',
    handleOnDataChannelMessage: vi.fn(),
    recordShutdownTrigger: manager.recordShutdownTrigger.bind(manager),
    tearDownManager: manager.tearDown.bind(manager),
    onReconnectRequested: vi.fn(),
    rejectPendingCommand: vi.fn(),
    handleMessage: vi.fn(),
    getCloudProjectId: () => undefined,
  })
}

function pendingStartup(manager: ConnectionManager) {
  const startup = startConnectionManager(manager, {
    width: 256,
    height: 256,
  }).catch((error: unknown) => error)
  const websocket = ReconnectTestWebSocket.instances.at(-1)
  if (!websocket) expect.fail('Expected the startup WebSocket')
  return { startup, websocket }
}

function pendingWasmCommand(manager: ConnectionManager, requestId: string) {
  const response = manager
    .sendModelingCommandFromWasm(
      requestId,
      '[0,0,0]',
      JSON.stringify({
        type: 'modeling_cmd_req',
        cmd_id: requestId,
        cmd: { type: 'begin_execution', enable_render: true },
      }),
      '{}'
    )
    .catch(() => undefined)
  const acknowledgement = message({
    success: true,
    request_id: requestId,
    resp: {
      type: 'modeling',
      data: { modeling_response: { type: 'empty' } },
    },
  })
  return { response, acknowledgement }
}

describe('ConnectionManager', () => {
  it.each([false, true])(
    'retains ordinary exports but releases ephemeral native snapshots (native=%s)',
    async (native) => {
      const manager = createConnectionManager()
      manager.connection = { send: vi.fn() } as unknown as Connection
      const rust = { sendResponse: vi.fn().mockResolvedValue(undefined) }
      const cmd = {
        type: 'export' as const,
        entity_ids: [],
        format: {
          type: 'gltf',
          storage: 'binary',
          presentation: 'compact',
          include_uuids: true,
        } as const,
      }
      const result = manager.sendCommand(
        'snapshot',
        {
          command: native
            ? { type: 'preview_export', request_id: 'snapshot' }
            : { type: 'modeling_cmd_req', cmd_id: 'snapshot', cmd },
          range: [0, 0, 0],
          idToRangeMap: {},
        },
        true
      )
      const response = new MessageEvent('message', {
        data: JSON.stringify({
          success: true,
          request_id: 'snapshot',
          resp: {
            type: 'export',
            data: {
              files: [
                {
                  name: 'output.3dm',
                  contents: [123, 125],
                },
              ],
            },
          },
        }),
      })
      const handleMessage = manager.createMessageHandler(rust)
      handleMessage(response)
      await result
      if (native) handleMessage(response)
      expect(rust.sendResponse).toHaveBeenCalledTimes(native ? 0 : 1)
      expect(Boolean(manager.responseMap.snapshot)).toBe(!native)
    }
  )

  it('does not open a transport when its owner cancels during creation', async () => {
    const manager = createConnectionManager()
    const connect = vi
      .spyOn(Connection.prototype, 'connect')
      .mockResolvedValue(undefined)
    await expect(
      manager.start({
        width: 512,
        height: 512,
        token: 'token',
        geometryOnly: true,
        setStreamIsReady: vi.fn(),
        onConnectionCreated: () =>
          manager.tearDown({
            route: 'service-disposed',
            initiatedBy: 'client',
          }),
      })
    ).rejects.toThrow('closed while starting')
    expect(connect).not.toHaveBeenCalled()
    expect(manager.connection).toBeUndefined()
  })

  it.each(['closed', 'replaced'] as const)(
    'does not finish starting a connection that was %s while connecting',
    async (action) => {
      vi.stubGlobal('WebSocket', ReconnectTestWebSocket)
      const manager = createConnectionManager()
      const pending = Promise.withResolvers<undefined>()
      const connect = vi
        .spyOn(Connection.prototype, 'connect')
        .mockImplementation(() => pending.promise)
      try {
        const opening = manager.start({
          width: 512,
          height: 512,
          token: 'token',
          geometryOnly: true,
          setStreamIsReady: vi.fn(),
        })
        manager.tearDown({
          route: 'connection-attempt-failed',
          initiatedBy: 'client',
        })
        if (action === 'replaced')
          await manager.start({
            width: 512,
            height: 512,
            token: 'token',
            geometryOnly: true,
            setStreamIsReady: vi.fn(),
            callbackOnUnitTestingConnection: vi.fn(),
          })
        const replacement = manager.connection
        pending.resolve(undefined)
        await expect(opening).rejects.toThrow('closed while starting')
        expect(manager.connection).toBe(replacement)
        expect(manager.started).toBe(action === 'replaced')
      } finally {
        connect.mockRestore()
        manager.tearDown({ route: 'service-disposed', initiatedBy: 'client' })
      }
    }
  )

  describe.each(['closed', 'replaced'] as const)(
    'startup %s during renderer setup',
    (action) => {
      it.each([
        'default_camera_set_orthographic',
        'set_background_color',
        'line colors',
        'edge_lines_visible',
        'default_camera_get_settings',
        'backface colors',
      ])('stops after the pending %s command', async (pauseAt) => {
        vi.stubGlobal('WebSocket', ReconnectTestWebSocket)
        class StartupPeerConnection extends RTCPeerConnection {
          removeEventListener = vi.fn()
        }
        vi.spyOn(Connection.prototype, 'connect').mockImplementation(
          async function (this: Connection) {
            this.websocket = new WebSocket('ws://startup.test')
            this.peerConnection = new StartupPeerConnection()
          }
        )
        const settings = createSettings()
        settings.modeling.cameraProjection.user = 'orthographic'
        const manager = createConnectionManager(settings)
        let commandHeld = false
        const paused = Promise.withResolvers<undefined>()
        const response = Promise.withResolvers<null>()
        const send = vi
          .spyOn(manager, 'sendSceneCommand')
          .mockImplementation(async (request) => {
            if (request.type !== 'modeling_cmd_req') return null
            const command = request.cmd
            const phase =
              command.type === 'set_default_system_properties'
                ? 'backface_color' in command
                  ? 'backface colors'
                  : 'line colors'
                : command.type
            if (phase === pauseAt && !commandHeld) {
              commandHeld = true
              paused.resolve(undefined)
              return response.promise
            }
            return null
          })
        const themeListener = vi.spyOn(manager, 'listenToDarkModeMatcher')
        const viewport = vi.spyOn(manager, 'setViewportRendering')
        const cameraChange = vi.fn()
        manager.camControlsCameraChange = cameraChange
        const ready = vi.fn()
        const sceneReady = vi.fn()
        window.addEventListener(
          EngineConnectionManagerEvents.SceneReady,
          sceneReady
        )
        const opening = manager.start({
          width: 512,
          height: 512,
          token: 'token',
          setStreamIsReady: ready,
        })
        try {
          await paused.promise
          manager.tearDown({ route: 'service-disposed', initiatedBy: 'client' })
          if (action === 'replaced') {
            await manager.start({
              width: 512,
              height: 512,
              token: 'replacement',
              setStreamIsReady: vi.fn(),
            })
          }
          const replacement = manager.connection
          send.mockClear()
          themeListener.mockClear()
          viewport.mockClear()
          cameraChange.mockClear()
          sceneReady.mockClear()
          response.resolve(null)
          await expect(opening).rejects.toThrow('closed while starting')
          expect(send).not.toHaveBeenCalled()
          expect(themeListener).not.toHaveBeenCalled()
          expect(cameraChange).not.toHaveBeenCalled()
          expect(viewport).not.toHaveBeenCalled()
          expect(sceneReady).not.toHaveBeenCalled()
          expect(ready).not.toHaveBeenCalled()
          expect(manager.connection).toBe(replacement)
          expect(manager.started).toBe(action === 'replaced')
        } finally {
          response.resolve(null)
          window.removeEventListener(
            EngineConnectionManagerEvents.SceneReady,
            sceneReady
          )
          manager.tearDown({ route: 'service-disposed', initiatedBy: 'client' })
        }
      })
    }
  )
  it.each(['close', 'reconnect'] as const)(
    'rejects pending integration commands immediately on %s',
    async (interruption) => {
      vi.useFakeTimers()
      vi.stubGlobal('WebSocket', ReconnectTestWebSocket)
      const manager = createConnectionManager()
      await manager.start({
        width: 256,
        height: 256,
        token: 'token',
        geometryOnly: true,
        unitTestWebrtc: false,
        unitTestGeometryOnly: true,
        setStreamIsReady: vi.fn(),
        callbackOnUnitTestingConnection: vi.fn(),
      })
      const websocket = ReconnectTestWebSocket.instances.at(-1)
      if (!websocket) expect.fail('Expected the integration socket')
      const rejected = vi.fn()
      const pending = manager
        .sendSceneCommand(sceneCameraBatch())
        .catch(rejected)
      try {
        expect(manager.pendingCommands).toHaveProperty('scene-batch')
        if (interruption === 'close') websocket.finishClose(1006)
        else
          websocket.dispatchEvent(
            new MessageEvent('message', {
              data: JSON.stringify({
                success: true,
                request_id: null,
                resp: { type: 'reconnect', data: {} },
              }),
            })
          )
        await vi.advanceTimersByTimeAsync(0)
        expect(rejected).toHaveBeenCalledWith([
          {
            success: false,
            errors: [
              expect.objectContaining({ error_code: 'connection_problem' }),
            ],
          },
        ])
        await pending
        expect(manager.pendingCommands).toEqual({})
        expect(manager.started).toBe(false)
        expect(manager.connection).toBeUndefined()
      } finally {
        manager.tearDown({ route: 'service-disposed', initiatedBy: 'client' })
      }
    }
  )

  it('ignores an integration socket closing after its owner has been replaced', async () => {
    vi.stubGlobal('WebSocket', ReconnectTestWebSocket)
    const manager = createConnectionManager()
    const options = {
      width: 256,
      height: 256,
      token: 'token',
      geometryOnly: true,
      unitTestWebrtc: false,
      unitTestGeometryOnly: true,
      setStreamIsReady: vi.fn(),
      callbackOnUnitTestingConnection: vi.fn(),
    }
    await manager.start(options)
    const retired = ReconnectTestWebSocket.instances.at(-1)
    if (!retired) expect.fail('Expected the retired integration socket')
    manager.tearDown({ route: 'service-disposed', initiatedBy: 'client' })
    await manager.start(options)
    const replacement = manager.connection
    try {
      retired.finishClose(1006)
      expect(manager.connection).toBe(replacement)
      expect(manager.started).toBe(true)
    } finally {
      manager.tearDown({ route: 'service-disposed', initiatedBy: 'client' })
    }
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    reportClientError.mockClear()
    ReconnectTestWebSocket.instances = []
  })

  it.each(settingUpdates)(
    'sends only the latest $name after connection readiness',
    async ({ update, expectedCommands }) => {
      const manager = createConnectionManager()
      const connection = addConnectedState(manager)
      const readiness = promiseFactory<boolean>()
      connection.deferredConnection = readiness
      const send = vi.spyOn(manager, 'sendSceneCommand').mockResolvedValue(null)

      const stale = update(manager, false, () => true)
      const current = update(manager, true, () => true)
      expect(send).not.toHaveBeenCalled()
      readiness.resolve(true)
      await Promise.all([stale, current])

      expect(
        send.mock.calls.map(([request]) =>
          request.type === 'modeling_cmd_req' ? request.cmd : null
        )
      ).toEqual(expectedCommands)
    }
  )

  it.each(settingUpdates)(
    'does not send pending $name to a replacement connection',
    async ({ update }) => {
      const manager = createConnectionManager()
      const connection = addConnectedState(manager)
      const readiness = promiseFactory<boolean>()
      connection.deferredConnection = readiness
      const send = vi.spyOn(manager, 'sendSceneCommand').mockResolvedValue(null)

      const pending = update(manager, false, () => true)
      addConnectedState(manager)
      readiness.resolve(true)
      await pending

      expect(send).not.toHaveBeenCalled()
    }
  )

  it.each(settingUpdates)(
    'does not send pending $name after its editor loses ownership',
    async ({ update }) => {
      const manager = createConnectionManager()
      const connection = addConnectedState(manager)
      const readiness = promiseFactory<boolean>()
      connection.deferredConnection = readiness
      const send = vi.spyOn(manager, 'sendSceneCommand').mockResolvedValue(null)
      let current = true

      const pending = update(manager, false, () => current)
      current = false
      readiness.resolve(true)
      await pending

      expect(send).not.toHaveBeenCalled()
    }
  )

  it('does not append stale theme colors after a newer theme has finished', async () => {
    const manager = createConnectionManager()
    addConnectedState(manager)
    const first = promiseFactory<null>()
    const send = vi
      .spyOn(manager, 'sendSceneCommand')
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue(null)

    const stale = manager.setTheme(Themes.Light)
    await Promise.resolve()
    expect(send).toHaveBeenCalledTimes(1)
    await manager.setTheme(Themes.Dark)
    first.resolve(null)
    await stale

    expect(send).toHaveBeenCalledTimes(3)
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({
        cmd: expect.objectContaining({ type: 'set_default_system_properties' }),
      })
    )
  })

  it('identifies actual connection replacement without treating scene resets as a new session', async () => {
    const manager = createConnectionManager()
    const createTransport = () =>
      new Connection({
        url: 'ws://localhost/modeling-session-identity',
        token: 'test-token',
        handleOnDataChannelMessage: vi.fn(),
        recordShutdownTrigger: manager.recordShutdownTrigger.bind(manager),
        tearDownManager: manager.tearDown.bind(manager),
        rejectPendingCommand: vi.fn(),
        handleMessage: vi.fn(),
        getCloudProjectId: () => undefined,
      })

    expect(manager.engineSessionId).toBeUndefined()
    const first = createTransport()
    manager.connection = first
    expect(manager.engineSessionId).toBe(first.id)

    await manager.startNewSession()
    expect(manager.engineSessionId).toBe(first.id)

    const replacement = createTransport()
    manager.connection = replacement
    expect(manager.engineSessionId).toBe(replacement.id)
    expect(manager.engineSessionId).not.toBe(first.id)

    manager.connection = undefined
    expect(manager.engineSessionId).toBeUndefined()
  })

  it.each([true, false])(
    'updates grid and label visibility with fixed model units: %s',
    async (visible) => {
      const manager = createConnectionManager()
      addConnectedState(manager)
      const send = vi.spyOn(manager, 'sendSceneCommand').mockResolvedValue(null)

      await manager.setShowScaleGrid(visible, true, 'in')

      expect(
        send.mock.calls.map(([request]) =>
          request.type === 'modeling_cmd_req' ? request.cmd : null
        )
      ).toEqual([
        {
          type: 'object_visible',
          object_id: 'cfa78409-653d-4c26-96f1-7c45fb784840',
          hidden: !visible,
        },
        { type: 'set_grid_scale', value: 10, units: 'in' },
        {
          type: 'object_visible',
          object_id: '10782f33-f588-4668-8bcd-040502d26590',
          hidden: !visible,
        },
      ])
    }
  )

  it('restores automatic scaling without changing model edge visibility', async () => {
    const manager = createConnectionManager()
    addConnectedState(manager)
    const send = vi.spyOn(manager, 'sendSceneCommand').mockResolvedValue(null)

    await manager.setShowScaleGrid(true, false, 'mm')

    expect(
      send.mock.calls.map(([request]) =>
        request.type === 'modeling_cmd_req' ? request.cmd : null
      )
    ).toEqual([
      {
        type: 'object_visible',
        object_id: 'cfa78409-653d-4c26-96f1-7c45fb784840',
        hidden: false,
      },
      { type: 'set_grid_auto_scale' },
      {
        type: 'object_visible',
        object_id: '10782f33-f588-4668-8bcd-040502d26590',
        hidden: false,
      },
    ])
  })

  it('does not append stale grid commands after a newer toggle completes', async () => {
    const manager = createConnectionManager()
    addConnectedState(manager)
    const first = promiseFactory<null>()
    const send = vi
      .spyOn(manager, 'sendSceneCommand')
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue(null)

    const stale = manager.setShowScaleGrid(true, true, 'in')
    await Promise.resolve()
    expect(send).toHaveBeenCalledTimes(1)
    await manager.setShowScaleGrid(false, false, 'mm')
    first.resolve(null)
    await stale

    expect(send).toHaveBeenCalledTimes(4)
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({
        cmd: {
          type: 'object_visible',
          object_id: '10782f33-f588-4668-8bcd-040502d26590',
          hidden: true,
        },
      })
    )
  })

  it('does not send remaining grid commands to a replacement engine', async () => {
    const manager = createConnectionManager()
    addConnectedState(manager)
    const first = promiseFactory<null>()
    const send = vi
      .spyOn(manager, 'sendSceneCommand')
      .mockReturnValueOnce(first.promise)

    const update = manager.setShowScaleGrid(true, true, 'mm')
    await Promise.resolve()
    addConnectedState(manager)
    first.resolve(null)
    await update

    expect(send).toHaveBeenCalledTimes(1)
  })

  it('stops a grid update when its editor no longer owns the scene', async () => {
    const manager = createConnectionManager()
    addConnectedState(manager)
    const first = promiseFactory<null>()
    const send = vi
      .spyOn(manager, 'sendSceneCommand')
      .mockReturnValueOnce(first.promise)
    let current = true

    const update = manager.setShowScaleGrid(true, true, 'mm', () => current)
    await Promise.resolve()
    current = false
    first.resolve(null)
    await update

    expect(send).toHaveBeenCalledTimes(1)
  })

  it('only requests a rendering reconnect when the connected mode differs', () => {
    const manager = createConnectionManager()
    const requestReconnect = vi.fn()
    const connection = new Connection({
      url: 'wss://example.test/modeling?post_effect=ssao',
      token: 'test-token',
      handleOnDataChannelMessage: vi.fn(),
      recordShutdownTrigger: vi.fn(() => true),
      tearDownManager: vi.fn(),
      rejectPendingCommand: vi.fn(),
      handleMessage: vi.fn(),
      getCloudProjectId: () => undefined,
    })
    vi.spyOn(connection, 'requestReconnect').mockImplementation(
      requestReconnect
    )
    manager.connection = connection
    manager.setViewportRendering('ssao')
    expect(requestReconnect).not.toHaveBeenCalled()
    manager.setViewportRendering('retrocad')
    expect(requestReconnect).toHaveBeenCalledOnce()
  })

  it.each([true, false])(
    'does not reconnect a local session with the local preference set to %s',
    (useLocalRenderer) => {
      const settings = createSettings()
      settings.modeling.useLocalRenderer.user = useLocalRenderer
      const manager = createConnectionManager(settings)
      const requestReconnect = vi.fn()
      manager.connection = {
        geometryOnly: true,
        url: 'wss://example.test/modeling?geometry_only=true&webrtc=false',
        requestReconnect,
      } as unknown as Connection

      for (const mode of [
        'ssao',
        'retrocad',
        'phosphor',
        'noeffect',
      ] as const) {
        manager.setViewportRendering(mode)
      }
      expect(requestReconnect).not.toHaveBeenCalled()
    }
  )

  it('does not start a disconnected local session when the stream style changes', () => {
    const settings = createSettings()
    settings.modeling.useLocalRenderer.user = true
    const manager = createConnectionManager(settings)
    const online = vi.spyOn(manager, 'online')

    manager.setViewportRendering('retrocad')
    expect(online).not.toHaveBeenCalled()
  })

  it('keeps using stream settings until the renderer restart happens', () => {
    const settings = createSettings()
    settings.modeling.useLocalRenderer.user = true
    const manager = createConnectionManager(settings)
    const requestReconnect = vi.fn()
    manager.connection = {
      geometryOnly: false,
      url: 'wss://example.test/modeling?post_effect=ssao',
      requestReconnect,
    } as unknown as Connection

    manager.setViewportRendering('retrocad')
    expect(requestReconnect).toHaveBeenCalledOnce()
  })

  it('uses geometry-only URL parameters without engine render settings', () => {
    const manager = createConnectionManager()
    vi.spyOn(manager, 'settings', 'get').mockReturnValue({
      theme: Themes.Light,
      viewportRendering: 'ssao',
      showScaleGrid: true,
      highlightEdges: true,
      cameraProjection: 'perspective',
      cameraOrbit: 'spherical',
      backfaceColor: '#ffffff',
    })

    // The same manager can construct either kind of session after a mode change.
    for (const geometryOnly of [true, false, true]) {
      const url = new URL(manager.generateWebsocketURL(geometryOnly, '2.0'))
      expect(url.searchParams.get('webrtc')).toBe(geometryOnly ? 'false' : null)
      expect(url.searchParams.get('kcl_version')).toBe('2.0')
      expect(url.searchParams.get('geometry_only')).toBe(
        geometryOnly ? 'true' : null
      )
      expect(url.searchParams.has('post_effect')).toBe(!geometryOnly)
      expect(url.searchParams.has('show_grid')).toBe(!geometryOnly)
      expect(url.searchParams.has('video_res_width')).toBe(true)
    }
    expect(manager.settings.viewportRendering).toBe('ssao')
  })

  it.each(['default', 'retrocad', 'phosphor'] as const)(
    'uses shared SSAO only for the default cloud style: %s',
    (style) => {
      const settings = createSettings()
      settings.modeling.viewportRendering.user = style
      const manager = createConnectionManager(settings)
      for (const enableSSAO of [true, false]) {
        settings.modeling.enableSSAO.user = enableSSAO
        const url = new URL(manager.generateWebsocketURL())
        expect(url.searchParams.get('post_effect')).toBe(
          style === 'default' ? (enableSSAO ? 'ssao' : 'noeffect') : style
        )
      }
    }
  )

  it('skips rendering updates only for the current geometry-only connection', async () => {
    const manager = createConnectionManager()
    const send = vi.spyOn(manager, 'sendCommand').mockResolvedValue([
      {
        success: true,
        resp: {
          type: 'modeling',
          data: { modeling_response: { type: 'reconfigure_stream', data: {} } },
        },
      },
    ])
    const sendSceneCommand = vi
      .spyOn(manager, 'sendSceneCommand')
      .mockResolvedValue(null)

    for (const geometryOnly of [true, false, true]) {
      addConnectedState(manager)
      manager.connection = {
        ...manager.connection,
        geometryOnly,
        deferredConnection: { promise: Promise.resolve() },
      } as unknown as Connection
      sendSceneCommand.mockClear()
      send.mockClear()

      expect(manager.geometryOnly).toBe(geometryOnly)
      await manager.setTheme(Themes.Light)
      await manager.setDefaultSystemProperties('#ffffff')
      await manager.setHighlightEdges(true)
      await manager.setShowScaleGrid(true, true, 'mm')
      await manager.handleResize({
        width: manager.streamDimensions.width + 32,
        height: 512,
      })

      expect(sendSceneCommand).toHaveBeenCalledTimes(geometryOnly ? 0 : 7)
      expect(send).toHaveBeenCalledTimes(geometryOnly ? 0 : 1)
    }
  })

  it('continues WASM execution while a batch preview is outstanding', async () => {
    const manager = createConnectionManager()
    manager.connection = {} as Connection
    const finish = manager.trackExecution()
    vi.spyOn(manager, 'sendCommand').mockResolvedValue([
      {
        success: true,
        request_id: 'batch',
        resp: { type: 'modeling_batch', data: { responses: {} } },
      },
    ])
    const capture = Promise.withResolvers<undefined>()
    manager.executionBatchPreview = vi.fn(() => capture.promise)
    let resumed = false
    const result = manager
      .sendModelingCommandFromWasm(
        'batch',
        '[0,0,0]',
        JSON.stringify({
          type: 'modeling_cmd_batch_req',
          requests: [],
          batch_id: 'batch',
          responses: true,
        }),
        '{}'
      )
      .then(() => {
        resumed = true
      })
    await vi.waitFor(() =>
      expect(manager.executionBatchPreview).toHaveBeenCalledTimes(1)
    )
    try {
      expect(resumed).toBe(true)
    } finally {
      capture.resolve(undefined)
      await result
      finish()
    }
  })

  it.each(['acknowledged', 'stale'] as const)(
    'handles an async import preview after the engine acknowledges it (%s)',
    async (state) => {
      const manager = createConnectionManager()
      manager.connection = {} as Connection
      const finish = manager.trackExecution()
      const send = vi.spyOn(manager, 'sendCommand')
      const pending =
        Promise.withResolvers<Awaited<ReturnType<typeof manager.sendCommand>>>()
      send.mockReturnValue(pending.promise)
      manager.executionBatchPreview = vi.fn().mockResolvedValue(undefined)
      const command = {
        type: 'modeling_cmd_req',
        cmd_id: 'import',
        cmd: { type: 'import_files' },
      }
      expect(
        manager.fireModelingCommandFromWasm(
          'import',
          '[0,0,0]',
          JSON.stringify(command),
          '{}'
        )
      ).toBeUndefined()
      expect(manager.executionBatchPreview).not.toHaveBeenCalled()
      let finishNext = finish
      if (state === 'stale') {
        finish()
        finishNext = manager.trackExecution()
      }
      pending.resolve([
        {
          success: true,
          request_id: 'import',
          resp: {
            type: 'modeling',
            data: {
              modeling_response: {
                type: 'import_files',
                data: { object_id: 'body' },
              },
            },
          },
        },
      ])
      await pending.promise
      if (state === 'acknowledged') {
        expect(manager.executionBatchPreview).toHaveBeenCalledExactlyOnceWith(
          command
        )
      } else {
        expect(manager.executionBatchPreview).not.toHaveBeenCalled()
      }
      finishNext()
    }
  )

  it.each(['begin_execution', 'end_execution', 'export'])(
    'does not schedule a preview for %s',
    async (type) => {
      const manager = createConnectionManager()
      manager.connection = {} as Connection
      const finish = manager.trackExecution()
      const endPreview = vi.fn()
      manager.endExecutionPreview = endPreview
      const send = vi.spyOn(manager, 'sendCommand').mockResolvedValue([
        {
          success: true,
          resp: { type: 'modeling_batch', data: { responses: {} } },
        },
      ])
      manager.executionBatchPreview = vi.fn().mockResolvedValue(undefined)
      await manager.sendModelingCommandFromWasm(
        type,
        '[0,0,0]',
        JSON.stringify({
          type: 'modeling_cmd_req',
          cmd_id: type,
          cmd:
            type === 'export'
              ? { type, entity_ids: [], format: { type: 'gltf' } }
              : { type },
        }),
        '{}'
      )
      expect(manager.executionBatchPreview).not.toHaveBeenCalled()
      if (type === 'end_execution') {
        expect(endPreview).toHaveBeenCalledOnce()
        expect(endPreview).toHaveBeenCalledBefore(send)
      } else {
        expect(endPreview).not.toHaveBeenCalled()
      }
      finish()
    }
  )

  it('keeps executing when optional preview capture fails', async () => {
    const manager = createConnectionManager()
    manager.connection = {} as Connection
    const finish = manager.trackExecution()
    vi.spyOn(manager, 'sendCommand').mockResolvedValue([
      {
        success: true,
        request_id: 'batch',
        resp: { type: 'modeling_batch', data: { responses: {} } },
      },
    ])
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    manager.executionBatchPreview = vi.fn(async () => {
      throw new Error('Nothing to export')
    })
    await expect(
      manager.sendModelingCommandFromWasm(
        'batch',
        '[0,0,0]',
        JSON.stringify({
          type: 'modeling_cmd_batch_req',
          requests: [],
          batch_id: 'batch',
          responses: true,
        }),
        '{}'
      )
    ).resolves.toBeInstanceOf(Uint8Array)
    finish()
  })

  it.each([true, false])(
    'sets scale-grid visibility to %s without changing highlighted edges',
    async (visible) => {
      const manager = createConnectionManager()
      addConnectedState(manager)
      const ready = promiseFactory<boolean>()
      ready.resolve(true)
      manager.connection!.deferredConnection = ready
      const send = vi.spyOn(manager, 'sendSceneCommand').mockResolvedValue(null)
      await manager.setHighlightEdges(true)
      await manager.setShowScaleGrid(visible, true, 'mm')
      const commands = send.mock.calls.flatMap(([request]) =>
        request.type === 'modeling_cmd_req' ? [request.cmd] : []
      )
      expect(
        commands.filter((cmd) => cmd.type === 'edge_lines_visible')
      ).toEqual([{ type: 'edge_lines_visible', hidden: false }])
      expect(commands.filter((cmd) => cmd.type === 'object_visible')).toEqual([
        {
          type: 'object_visible',
          object_id: 'cfa78409-653d-4c26-96f1-7c45fb784840',
          hidden: !visible,
        },
        {
          type: 'object_visible',
          object_id: '10782f33-f588-4668-8bcd-040502d26590',
          hidden: !visible,
        },
      ])
    }
  )

  it('returns async WASM replies to the sending scene after a connection handoff', () => {
    vi.useFakeTimers()
    const manager = createConnectionManager()
    addConnectedState(manager).send = vi.fn()
    const original = vi.fn(async () => {})
    const next = vi.fn(async () => {})
    const receive = manager.createMessageHandler({ sendResponse: next })
    manager.fireModelingCommandFromWasm(
      'scene-batch',
      '{}',
      JSON.stringify(sceneCameraBatch()),
      '{}',
      original
    )
    receive(message(sceneCameraBatchResponse))
    expect(original).toHaveBeenCalledExactlyOnceWith(
      encode(sceneCameraBatchResponse)
    )
    expect(next).not.toHaveBeenCalled()
    expect(manager.pendingCommands).toEqual({})
  })

  it('delivers a scene snapshot without retaining the PNG in either runtime', async () => {
    vi.useFakeTimers()
    const manager = createConnectionManager()
    const connection = addConnectedState(manager)
    const send = vi.fn<Connection['send']>()
    connection.send = send
    const sendResponse = vi.fn(async () => {})
    const addCommandLog = vi.spyOn(manager, 'addCommandLog')
    const receive = manager.createMessageHandler({ sendResponse })

    const snapshot = manager.takeSceneSnapshot()
    const [request] = send.mock.calls[0]
    if (request.type !== 'modeling_cmd_req') expect.fail('Expected a snapshot')
    expect(request.cmd).toEqual({ type: 'take_snapshot', format: 'png' })
    const reply = message({
      success: true,
      request_id: request.cmd_id,
      resp: {
        type: 'modeling',
        data: {
          modeling_response: {
            type: 'take_snapshot',
            data: { contents: 'AQ==' },
          },
        },
      },
    })

    receive(reply)
    await expect(snapshot).resolves.toBe('AQ==')
    receive(reply)
    expect(manager.pendingCommands).toEqual({})
    expect(manager.responseMap).toEqual({})
    expect(sendResponse).not.toHaveBeenCalled()
    expect(addCommandLog).toHaveBeenCalledTimes(1)
  })

  it('awaits a scene batch and delivers subscriptions once in request order before completion', async () => {
    vi.useFakeTimers()
    const manager = createConnectionManager()
    const connection = addConnectedState(manager)
    connection.send = vi.fn()
    const order: string[] = []
    manager.subscribeTo({
      event: 'enable_sketch_mode',
      callback: () => order.push('enable'),
    })
    manager.subscribeTo({
      event: 'default_camera_get_settings',
      callback: () => order.push('settings'),
    })
    const result = manager
      .sendSceneCommand(sceneCameraBatch())
      .then((response) => {
        order.push('complete')
        return response
      })
    expect(Object.keys(manager.pendingCommands)).toEqual(['scene-batch'])
    expect(manager.pendingCommands['scene-batch'].isSceneCommand).toBe(true)
    expect(order).toEqual([])
    const receive = manager.createMessageHandler()
    const event = message(sceneCameraBatchResponse)
    receive(event)
    expect(order).toEqual(['enable', 'settings'])
    expect(await result).toEqual(sceneCameraBatchResponse)
    expect(order).toEqual(['enable', 'settings', 'complete'])
    receive(event)
    expect(order).toEqual(['enable', 'settings', 'complete'])
    expect(
      manager.commandLogs.filter(({ type }) => type === 'receive-reliable')
    ).toHaveLength(2)
    expect(manager.pendingCommands).toEqual({})
  })

  it('keeps responses:false scene batches fire-and-forget without pending work', async () => {
    const manager = createConnectionManager()
    const connection = addConnectedState(manager)
    const send = vi.fn()
    connection.send = send
    const batch = sceneCameraBatch(false)
    expect(await manager.sendSceneCommand(batch)).toBeNull()
    expect(send).toHaveBeenCalledExactlyOnceWith(batch)
    expect(manager.pendingCommands).toEqual({})
  })

  it.each(['acknowledged', 'missing', 'failed'])(
    'waits for an %s object-visibility batch',
    async (outcome) => {
      vi.useFakeTimers()
      const manager = createConnectionManager()
      const connection = addConnectedState(manager)
      const send = vi.fn<(command: WebSocketRequest) => void>()
      connection.send = send
      const visibility = new Map([
        ['first-plane', true],
        ['second-plane', false],
      ])
      let settled = false
      const operation = manager.setObjectsHidden(visibility)
      void operation.then(
        () => {
          settled = true
        },
        () => {
          settled = true
        }
      )
      const request = send.mock.calls[0]?.[0]
      expect(request?.type).toBe('modeling_cmd_batch_req')
      if (request?.type !== 'modeling_cmd_batch_req') {
        throw new Error('Expected an object-visibility batch')
      }
      expect(request.responses).toBe(true)
      expect(request.requests.map(({ cmd }) => cmd)).toEqual([
        { type: 'object_visible', object_id: 'first-plane', hidden: true },
        { type: 'object_visible', object_id: 'second-plane', hidden: false },
      ])
      await Promise.resolve()
      expect(settled).toBe(false)
      expect(Object.keys(manager.pendingCommands)).toEqual([request.batch_id])

      const responses: Record<string, BatchResponse> = {}
      for (const [index, { cmd_id }] of request.requests.entries()) {
        if (index === 1 && outcome === 'missing') continue
        responses[cmd_id] =
          index === 1 && outcome === 'failed'
            ? {
                errors: [
                  { error_code: 'internal_api', message: 'Missing plane' },
                ],
              }
            : { response: { type: 'object_visible', data: {} } }
      }
      const response: WebSocketResponse = {
        success: true,
        request_id: request.batch_id,
        resp: { type: 'modeling_batch', data: { responses } },
      }
      const result =
        outcome === 'acknowledged'
          ? expect(operation).resolves.toBeUndefined()
          : expect(operation).rejects.toThrow(
              outcome === 'failed' ? 'Missing plane' : /not acknowledged/
            )
      manager.createMessageHandler()(message(response))
      await result
      expect(settled).toBe(true)
      expect(manager.pendingCommands).toEqual({})
    }
  )

  it('rejects a retired scene batch and ignores its late acknowledgement after replacement', async () => {
    vi.useFakeTimers()
    const manager = createConnectionManager()
    addConnectedState(manager).send = vi.fn()
    const callback = vi.fn()
    manager.subscribeTo({ event: 'default_camera_get_settings', callback })
    const receive = manager.createMessageHandler()
    const retired = manager.sendSceneCommand(sceneCameraBatch())
    const rejected = expect(retired).rejects.toMatchObject([
      { errors: [{ error_code: 'connection_problem' }] },
    ])
    manager.tearDown({ route: 'user-requested', initiatedBy: 'client' })
    await rejected
    addConnectedState(manager).send = vi.fn()
    const currentBatch = { ...sceneCameraBatch(), batch_id: 'new-scene-batch' }
    const current = manager.sendSceneCommand(currentBatch)
    const receiveCurrent = manager.createMessageHandler()
    receive(message(sceneCameraBatchResponse))
    receiveCurrent(message(sceneCameraBatchResponse))
    expect(callback).not.toHaveBeenCalled()
    expect(Object.keys(manager.pendingCommands)).toEqual(['new-scene-batch'])
    receiveCurrent(
      message({
        ...sceneCameraBatchResponse,
        request_id: currentBatch.batch_id,
      })
    )
    await current
    expect(callback).toHaveBeenCalledOnce()
    expect(manager.pendingCommands).toEqual({})
  })

  it('recovers from a decode failure by sending subsequent exports uncompressed', async () => {
    vi.stubGlobal(
      'Worker',
      class {
        onmessage: ((event: MessageEvent) => void) | null = null
        terminate = vi.fn()
        postMessage() {
          queueMicrotask(() =>
            this.onmessage?.({
              data: { error: 'Invalid Zstd frame' },
            } as MessageEvent)
          )
        }
      }
    )
    const manager = createConnectionManager()
    addConnectedState(manager).send = vi.fn()
    const pending = manager.sendSceneCommand(sceneCameraBatch())
    const rejected = expect(pending).rejects.toMatchObject([
      { errors: [{ error_code: 'connection_problem' }] },
    ])
    manager.createMessageHandler()(
      new MessageEvent('message', {
        data: new Uint8Array([0x28, 0xb5, 0x2f, 0xfd, 0xff]).buffer,
      })
    )
    await rejected
    expect(manager.pendingCommands).toEqual({})
    expect(manager.connection).toBeUndefined()

    const send = vi.fn()
    addConnectedState(manager).send = send
    const id = '00000000-0000-4000-8000-000000000014'
    const cmd = { type: 'export3d', format: { type: 'stl' }, entity_ids: [] }
    const request = { type: 'modeling_cmd_req', cmd_id: id, cmd }
    const result = manager.sendModelingCommandFromWasm(
      id,
      '[0,0,0]',
      JSON.stringify({ ...request, cmd: { ...cmd, compression: 'zstd' } }),
      '{}'
    )
    expect(send).toHaveBeenCalledWith(request)
    manager.createMessageHandler()(
      message({
        success: true,
        request_id: id,
        resp: {
          type: 'modeling',
          data: {
            modeling_response: { type: 'export3d', data: { files: [] } },
          },
        },
      })
    )
    await expect(result).resolves.toBeInstanceOf(Uint8Array)
  })

  it('reports visibility for direct and batched modeling commands, not viewer actions', async () => {
    const observe = vi.fn()
    const manager = createConnectionManager(
      createSettings(),
      false,
      undefined,
      observe
    )
    addConnectedState(manager).send = vi.fn()
    manager.started = true
    const hide: ModelingCmdReq = {
      cmd_id: 'hide',
      cmd: { type: 'object_visible', object_id: 'body', hidden: true },
    }
    const show: ModelingCmdReq = {
      cmd_id: 'show',
      cmd: { type: 'object_visible', object_id: 'body', hidden: false },
    }
    const direct = { type: 'modeling_cmd_req', ...hide }
    const batch = {
      type: 'modeling_cmd_batch_req',
      batch_id: 'batch',
      requests: [show, hide],
      responses: true,
    }
    const first = manager.sendModelingCommandFromWasm(
      'hide',
      '[0,0,0]',
      JSON.stringify(direct),
      '{}'
    )
    const second = manager.sendModelingCommandFromWasm(
      'batch',
      '[0,0,0]',
      JSON.stringify(batch),
      '{}'
    )
    const viewer = manager.setPlaneHidden('plane', true)
    expect(observe.mock.calls).toEqual([
      ['body', true],
      ['body', false],
      ['body', true],
    ])
    manager.rejectAllPendingCommands()
    await Promise.allSettled([first, second, viewer])
  })

  it('settles modeling responses before the WebRTC readiness handoff', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('WebSocket', ReconnectTestWebSocket)
    const manager = createConnectionManager()
    const { startup, websocket } = pendingStartup(manager)
    const requestId = '00000000-0000-4000-8000-000000000001'
    const { response, acknowledgement } = pendingWasmCommand(manager, requestId)

    try {
      expect(manager.connection?.connected).toBe(false)
      expect(Object.keys(manager.pendingCommands)).toEqual([requestId])
      websocket.dispatchEvent(acknowledgement)
      expect(Object.keys(manager.pendingCommands)).toEqual([])
      expect(await response).toBeInstanceOf(Uint8Array)
      expect(
        manager.commandLogs.filter(({ type }) => type === 'receive-reliable')
      ).toHaveLength(1)
    } finally {
      manager.tearDown({ route: 'user-requested', initiatedBy: 'client' })
      await Promise.all([response, startup])
    }
  })

  it('removes the early response listener before replacing its connection', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('WebSocket', ReconnectTestWebSocket)
    const manager = createConnectionManager()
    const { startup: firstStartup, websocket: retiredWebsocket } =
      pendingStartup(manager)
    manager.tearDown({ route: 'user-requested', initiatedBy: 'client' })
    await firstStartup

    const { startup, websocket } = pendingStartup(manager)
    const requestId = '00000000-0000-4000-8000-000000000002'
    const { response, acknowledgement } = pendingWasmCommand(manager, requestId)
    try {
      retiredWebsocket.dispatchEvent(acknowledgement)
      expect(Object.keys(manager.pendingCommands)).toEqual([requestId])
      expect(manager.responseMap[requestId]).toBeUndefined()

      websocket.dispatchEvent(acknowledgement)
      expect(Object.keys(manager.pendingCommands)).toEqual([])
      expect(await response).toBeInstanceOf(Uint8Array)
    } finally {
      manager.tearDown({ route: 'user-requested', initiatedBy: 'client' })
      await Promise.all([response, startup])
    }
  })

  it('warns when Engine rejects a modeling command', async () => {
    const manager = createConnectionManager()
    manager.connection = {} as Connection
    const rejection = [
      {
        success: false,
        errors: [
          { error_code: 'internal_api', message: 'Engine queue is full' },
        ],
      },
    ]
    vi.spyOn(manager, 'sendCommand').mockRejectedValue(rejection)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    await expect(
      manager.sendModelingCommandFromWasm('command-1', '{}', '{}', '{}')
    ).rejects.toBe(JSON.stringify(rejection[0]))

    expect(warn).toHaveBeenCalledExactlyOnceWith(rejection)
  })

  it('aborts an in-flight WASM command when the connection is torn down', async () => {
    const manager = createConnectionManager()
    addConnectedState(manager).send = vi.fn()
    const command = manager.sendModelingCommandFromWasm(
      'pending',
      '{}',
      '{}',
      '{}'
    )
    const aborted = expect(command).rejects.toMatchObject({
      name: 'AbortError',
    })
    manager.rejectAllPendingCommands()
    await aborted
  })

  it('logs one intentional interrupt without reporting pending commands', async () => {
    const manager = createConnectionManager()
    manager.connection = { send: vi.fn() } as unknown as Connection
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const addLog = vi.spyOn(EngineDebugger, 'addLog')

    manager.fireModelingCommandFromWasm('command-1', '{}', '{}', '{}')
    const rejection = expect(
      manager.sendModelingCommandFromWasm('command-2', '{}', '{}', '{}')
    ).rejects.toMatchObject({ name: 'AbortError' })

    const preview = manager
      .sendCommand(
        'preview',
        {
          command: { type: 'preview_export', request_id: 'preview' },
          range: [0, 0, 0],
          idToRangeMap: {},
        },
        true
      )
      .catch(() => undefined)
    manager.rejectAllModelingCommands()
    expect(manager.pendingCommands.preview).toBeUndefined()
    await preview
    await rejection

    expect(warn).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
    expect(addLog).toHaveBeenCalledExactlyOnceWith({
      label: 'connectionManager',
      message: 'interrupting stale modeling execution',
      metadata: { pendingCommandCount: 3 },
    })
  })

  it.each([
    { type: 'begin_execution', enable_render: true },
    { type: 'end_execution' },
  ] satisfies ModelingCmdReq['cmd'][])(
    'allows $type after interruption while blocking modeling work',
    async (boundary) => {
      const manager = createConnectionManager()
      addConnectedState(manager)
      manager.executionIsStale = true
      const sendCommand = vi.spyOn(manager, 'sendCommand').mockResolvedValue([
        {
          success: true,
          request_id: 'boundary',
          resp: {
            type: 'modeling',
            data: { modeling_response: { type: boundary.type, data: {} } },
          },
        },
      ])
      const sendModeling = (id: string, cmd: ModelingCmdReq['cmd']) =>
        manager.sendModelingCommandFromWasm(
          id,
          '[0,0,0]',
          JSON.stringify({ type: 'modeling_cmd_req', cmd_id: id, cmd }),
          '{}'
        )

      await expect(
        sendModeling('stale', { type: 'scene_clear_all' })
      ).rejects.toMatchObject({ name: 'AbortError' })
      expect(sendCommand).not.toHaveBeenCalled()

      await expect(sendModeling('boundary', boundary)).resolves.toBeInstanceOf(
        Uint8Array
      )
      expect(sendCommand).toHaveBeenCalledExactlyOnceWith('boundary', {
        command: {
          type: 'modeling_cmd_req',
          cmd_id: 'boundary',
          cmd: boundary,
        },
        range: [0, 0, 0],
        idToRangeMap: {},
      })
    }
  )

  function reconnectHarness() {
    const manager = createConnectionManager()
    addConnectedState(manager)
    const connection = manager.connection!
    const close = vi.fn()
    connection.closeForReconnect = close
    connection.send = vi.fn()
    const requestReconnect = () =>
      manager['handleReconnectRequested'](connection)
    const sendCommand = (id: string, scene = false) =>
      manager.sendCommand(
        id,
        {
          command: {
            type: 'modeling_cmd_req',
            cmd_id: id,
            cmd: { type: 'scene_clear_all' },
          },
          range: [0, 0, 0],
          idToRangeMap: {},
        },
        scene
      )
    return { manager, connection, close, requestReconnect, sendCommand }
  }

  it('captures the camera only after execution drains and before closing', async () => {
    const { manager, close, requestReconnect } = reconnectHarness()
    let complete!: () => void
    const prepare = vi.fn(
      () =>
        new Promise<undefined>((resolve) => {
          complete = () => resolve(undefined)
        })
    )
    manager['prepareForReconnect'] = prepare
    const finish = manager.trackExecution()
    requestReconnect()
    expect(prepare).not.toHaveBeenCalled()
    finish()
    requestReconnect()
    expect(prepare).toHaveBeenCalledOnce()
    expect(close).not.toHaveBeenCalled()
    complete()
    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce())
  })

  it('bounds an unresponsive camera capture and aborts it', async () => {
    vi.useFakeTimers()
    const { manager, close, requestReconnect } = reconnectHarness()
    let signal!: AbortSignal
    manager['prepareForReconnect'] = vi.fn((captureSignal) => {
      signal = captureSignal
      return new Promise<undefined>(() => {})
    })
    requestReconnect()
    await vi.advanceTimersByTimeAsync(299)
    expect(close).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(signal.aborted).toBe(true)
    expect(close).toHaveBeenCalledOnce()
  })

  it('does not close a replacement connection when old camera capture completes', async () => {
    const { manager, close, requestReconnect } = reconnectHarness()
    let complete!: () => void
    manager['prepareForReconnect'] = () =>
      new Promise<undefined>((resolve) => {
        complete = () => resolve(undefined)
      })
    requestReconnect()
    addConnectedState(manager)
    const replacementClose = vi.fn()
    manager.connection!.closeForReconnect = replacementClose
    complete()
    await Promise.resolve()
    await Promise.resolve()
    expect(close).not.toHaveBeenCalled()
    expect(replacementClose).not.toHaveBeenCalled()
  })

  it('waits through command-free gaps until every execution finishes', () => {
    const { manager, close, requestReconnect } = reconnectHarness()
    const finishFirst = manager.trackExecution()
    const finishSecond = manager.trackExecution()
    requestReconnect()
    expect(manager.isReconnectPending).toBe(true)
    expect(close).not.toHaveBeenCalled()
    finishFirst()
    finishFirst()
    expect(close).not.toHaveBeenCalled()
    finishSecond()
    expect(close).toHaveBeenCalledOnce()
  })

  it.each([false, true])(
    'waits for command settlement (rejected=%s)',
    async (rejected) => {
      vi.useFakeTimers()
      const { manager, close, requestReconnect, sendCommand } =
        reconnectHarness()
      const finish = manager.trackExecution()
      const result = sendCommand('pending').catch(() => undefined)
      requestReconnect()
      finish()
      expect(close).not.toHaveBeenCalled()
      if (rejected) {
        manager.rejectPendingCommand({ cmdId: 'pending' })
      } else {
        manager.createMessageHandler()(
          new MessageEvent('message', {
            data: JSON.stringify({
              success: true,
              request_id: 'pending',
              resp: {
                type: 'modeling',
                data: {
                  modeling_response: { type: 'scene_clear_all', data: {} },
                },
              },
            }),
          })
        )
      }
      await result
      expect(manager.pendingCommands).toEqual({})
      expect(close).toHaveBeenCalledOnce()
    }
  )

  it.each(['resolved', 'rejected'])(
    'clears the preview timeout when the command is %s',
    async (settlement) => {
      vi.useFakeTimers()
      const { manager } = reconnectHarness()
      const timerCount = vi.getTimerCount()
      const preview = manager
        .sendCommand(
          'preview',
          {
            command: { type: 'preview_export', request_id: 'preview' },
            range: [0, 0, 0],
            idToRangeMap: {},
          },
          true
        )
        .catch(() => undefined)
      expect(vi.getTimerCount()).toBe(timerCount + 1)

      if (settlement === 'rejected') {
        manager.rejectPendingCommand({ cmdId: 'preview' })
      } else {
        manager.createMessageHandler()(
          new MessageEvent('message', {
            data: JSON.stringify({
              success: true,
              request_id: 'preview',
              resp: { type: 'export', data: { files: [] } },
            }),
          })
        )
      }

      await preview
      expect(manager.pendingCommands).toEqual({})
      expect(vi.getTimerCount()).toBe(timerCount)
    }
  )

  it.each([false, true])(
    'keeps import payloads out of logs and timeout messages (batch=%s)',
    async (batch) => {
      vi.useFakeTimers()
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      const manager = createConnectionManager()
      const send = vi.fn()
      addConnectedState(manager).send = send
      const request: ModelingCmdReq = {
        cmd_id: 'import',
        cmd: {
          type: 'import_files',
          format: { type: 'step' },
          files: [{ path: 'sensitive.step', data: [70, 65, 67] }],
        },
      }
      const command = batch
        ? {
            type: 'modeling_cmd_batch_req' as const,
            batch_id: 'batch',
            requests: [request],
            responses: true,
          }
        : { type: 'modeling_cmd_req' as const, ...request }
      const result = manager.sendSceneCommand(command).catch((cause) => cause)
      expect(send).toHaveBeenCalledWith(command)
      expect(manager.commandLogs).toHaveLength(0)
      await vi.advanceTimersByTimeAsync(PENDING_COMMAND_TIMEOUT)
      await result
      expect(error).toHaveBeenCalledWith(
        expect.stringContaining('import_files')
      )
      expect(JSON.stringify(error.mock.calls)).not.toContain('sensitive.step')
      expect(JSON.stringify(error.mock.calls)).not.toContain('70,65,67')
    }
  )

  it.each([
    {
      type: 'modeling_cmd_req',
      cmd_id: 'timeout',
      cmd: { type: 'scene_clear_all' },
    },
    { type: 'preview_export', request_id: 'timeout' },
  ] as const)(
    'releases a timed-out $type so reconnect can proceed',
    async (command) => {
      vi.useFakeTimers()
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const { manager, close, requestReconnect } = reconnectHarness()
      const result = manager
        .sendCommand(
          'timeout',
          { command, range: [0, 0, 0], idToRangeMap: {} },
          command.type === 'preview_export'
        )
        .catch(() => undefined)
      requestReconnect()
      expect(close).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(PENDING_COMMAND_TIMEOUT)
      await result
      expect(manager.pendingCommands).toEqual({})
      expect(close).toHaveBeenCalledOnce()
    }
  )

  it('waits for every recovery even when the original execution finishes', () => {
    const { manager, close, requestReconnect } = reconnectHarness()
    const finish = manager.trackExecution()
    const recoverFirst = manager.captureFailedExecutionCleanup()
    const recoverSecond = manager.captureFailedExecutionCleanup()
    requestReconnect()
    finish()
    recoverFirst()
    recoverFirst()
    expect(close).not.toHaveBeenCalled()
    recoverSecond()
    expect(close).toHaveBeenCalledOnce()
  })

  it('recovery preserves scene commands and newer work', async () => {
    vi.useFakeTimers()
    const { manager, close, requestReconnect, sendCommand } = reconnectHarness()
    manager.trackExecution()
    const failed = sendCommand('failed').catch(() => undefined)
    const scene = sendCommand('scene', true).catch(() => undefined)
    const recover = manager.captureFailedExecutionCleanup()
    const finishNew = manager.trackExecution()
    const newer = sendCommand('new').catch(() => undefined)
    requestReconnect()
    recover()
    await failed
    expect(Object.keys(manager.pendingCommands).sort()).toEqual([
      'new',
      'scene',
    ])
    expect(close).not.toHaveBeenCalled()
    manager.rejectPendingCommand({ cmdId: 'new' })
    manager.rejectPendingCommand({ cmdId: 'scene' })
    await Promise.all([scene, newer])
    expect(close).not.toHaveBeenCalled()
    finishNew()
    expect(close).toHaveBeenCalledOnce()
  })

  it('ignores execution and recovery completions after teardown', () => {
    const { manager, connection, close, requestReconnect } = reconnectHarness()
    const finish = manager.trackExecution()
    const recover = manager.captureFailedExecutionCleanup()
    requestReconnect()
    manager.tearDown({ route: 'window-offline', initiatedBy: 'client' })
    addConnectedState(manager)
    const newClose = vi.fn()
    manager.connection!.closeForReconnect = newClose
    finish()
    recover()
    manager['handleReconnectRequested'](connection)
    expect(manager.isReconnectPending).toBe(false)
    expect(close).not.toHaveBeenCalled()
    expect(newClose).not.toHaveBeenCalled()
  })

  it.each([
    { code: 1000, source: 'api' },
    { code: 1006, source: 'api' },
    { code: 1000, source: 'client' },
  ] as const)(
    'carries a $source reconnect through socket closure $code and manager cleanup',
    ({ code, source }) => {
      vi.stubGlobal('WebSocket', ReconnectTestWebSocket)
      const manager = createConnectionManager()
      const closeDetails: EngineDisconnectEventDetail[] = []
      manager.addEventListener(
        EngineConnectionManagerEvents.WebsocketClosed,
        (event) => {
          if (event instanceof CustomEvent) closeDetails.push(event.detail)
        }
      )
      const connection = new Connection({
        url: 'ws://localhost/modeling-test',
        token: 'test-token',
        handleOnDataChannelMessage: vi.fn(),
        recordShutdownTrigger: manager.recordShutdownTrigger.bind(manager),
        tearDownManager: manager.tearDown.bind(manager),
        onReconnectRequested: manager['handleReconnectRequested'].bind(manager),
        rejectPendingCommand: vi.fn(),
        handleMessage: vi.fn(),
        getCloudProjectId: () => undefined,
      })
      connection.deferredSdpAnswer = {
        promise: Promise.resolve(),
        resolve: vi.fn(),
        reject: vi.fn(),
      }
      manager.connection = connection
      manager.started = true
      const rejectPending = vi.spyOn(manager, 'rejectAllPendingCommands')
      connection.createWebSocketConnection()
      const socket = ReconnectTestWebSocket.instances[0]
      const notice = JSON.stringify({
        success: true,
        request_id: null,
        resp: { type: 'reconnect', data: {} },
      })
      if (source === 'api') {
        socket.dispatchEvent(new MessageEvent('message', { data: notice }))
        socket.dispatchEvent(new MessageEvent('message', { data: notice }))
      } else {
        connection.requestReconnect()
        connection.requestReconnect()
      }
      expect(socket.close).toHaveBeenCalledExactlyOnceWith(
        1000,
        'reconnect requested'
      )
      expect(closeDetails).toEqual([])
      expect(reportClientError).toHaveBeenCalledOnce()
      expect(reportClientError).toHaveBeenCalledWith(
        expect.objectContaining({
          extra: expect.objectContaining({
            shutdownRoute: 'websocket-closed',
            initiatedBy: source,
            websocketCloseCode: '1000',
            websocketCloseReason: 'reconnect requested',
            reconnectRequested: true,
          }),
        })
      )

      socket.finishClose(code)
      expect(closeDetails).toEqual([
        { code: String(code), reconnectRequested: true },
      ])
      expect(rejectPending).toHaveBeenCalledOnce()
      expect(manager.connection).toBeUndefined()
      expect(manager.started).toBe(false)
      expect(reportClientError).toHaveBeenCalledOnce()

      // Stale events on the retired socket must not start another recovery.
      socket.finishClose(code)
      socket.dispatchEvent(new MessageEvent('message', { data: notice }))
      expect(closeDetails).toHaveLength(1)
      expect(socket.close).toHaveBeenCalledOnce()
    }
  )

  it.each([
    [{ width: 240, height: 256 }, 'width must be between 256 and 2160, 240'],
    [{ width: 256, height: 240 }, 'height must be between 256 and 2160, 240'],
    [{ width: 258, height: 256 }, 'width must be a multiple of 4, 258'],
    [{ width: Number.NaN, height: 256 }, 'width must be finite, NaN'],
  ])(
    'rejects unsupported stream dimensions before mutating connection state',
    async (dimensions, errorMessage) => {
      const manager = createConnectionManager()
      const rejectAllPendingCommands = vi.spyOn(
        manager,
        'rejectAllPendingCommands'
      )

      await expect(startConnectionManager(manager, dimensions)).rejects.toThrow(
        errorMessage
      )

      expect(manager.started).toBe(false)
      expect(manager.connection).toBeUndefined()
      expect(rejectAllPendingCommands).not.toHaveBeenCalled()
    }
  )

  it('does not send unsupported resize dimensions', async () => {
    const manager = createConnectionManager()
    const send = vi.fn()
    manager.connection = {
      deferredConnection: { promise: Promise.resolve() },
      send,
    } as unknown as NonNullable<ConnectionManager['connection']>

    await expect(
      manager.handleResize({ width: 256, height: 240 })
    ).rejects.toThrow('height must be between 256 and 2160, 240')

    expect(manager.streamDimensions).toEqual({ width: 256, height: 256 })
    expect(send).not.toHaveBeenCalled()
  })

  it.each(['replaced', 'retired'])(
    'does not resize a %s connection after waiting for readiness',
    async (transition) => {
      const manager = createConnectionManager()
      const connection = createTransport(manager)
      const replacement = createTransport(manager)
      const ready = promiseFactory<boolean>()
      connection.deferredConnection = ready
      manager.connection = connection
      const send = vi.spyOn(connection, 'send')
      const replacementSend = vi.spyOn(replacement, 'send')

      const resize = manager.handleResize({ width: 512, height: 512 })
      manager.connection = transition === 'replaced' ? replacement : undefined
      ready.resolve(true)

      await expect(resize).resolves.toBeUndefined()
      expect(manager.streamDimensions).toEqual({ width: 256, height: 256 })
      expect(send).not.toHaveBeenCalled()
      expect(replacementSend).not.toHaveBeenCalled()
    }
  )

  it.each(['same', 'replaced', 'retired'])(
    'publishes pointer coordinates before awaiting the resize acknowledgement (%s)',
    async (transition) => {
      vi.useFakeTimers()
      const manager = createConnectionManager()
      const connection = createTransport(manager)
      manager.connection = connection
      const send = vi.spyOn(connection, 'send').mockImplementation(() => {})
      let completed = false
      const resize = manager
        .handleResize({ width: 512, height: 512 })
        .then(() => {
          completed = true
        })

      await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
      const [request] = send.mock.calls[0]
      if (request.type !== 'modeling_cmd_req')
        expect.fail('Expected a resize modeling command')
      expect(request.cmd).toEqual({
        type: 'reconfigure_stream',
        width: 512,
        height: 512,
        fps: 60,
      })
      expect(completed).toBe(false)
      const video = document.createElement('video')
      video.getBoundingClientRect = () => new DOMRect(0, 0, 512, 512)
      expect(
        getNormalisedCoordinates(
          new PointerEvent('pointerup', { clientX: 256, clientY: 256 }),
          video,
          manager.streamDimensions
        )
      ).toEqual({ x: 256, y: 256 })
      expect(manager.streamDimensions).toEqual({ width: 512, height: 512 })
      expect(manager.pendingCommands[request.cmd_id].isSceneCommand).toBe(true)
      if (transition !== 'same') {
        manager.connection =
          transition === 'replaced' ? createTransport(manager) : undefined
        manager.streamDimensions = { width: 768, height: 768 }
      }

      manager.createMessageHandler()(
        message({
          success: true,
          request_id: request.cmd_id,
          resp: {
            type: 'modeling',
            data: {
              modeling_response: { type: 'reconfigure_stream', data: {} },
            },
          },
        } satisfies WebSocketResponse)
      )
      await resize
      expect(completed).toBe(true)
      expect(manager.pendingCommands).toEqual({})
      expect(manager.streamDimensions).toEqual(
        transition === 'same'
          ? { width: 512, height: 512 }
          : { width: 768, height: 768 }
      )
      if (transition === 'same') {
        // A confirmed size must not restart the encoder a second time.
        await manager.handleResize({ width: 512, height: 512 })
        expect(send).toHaveBeenCalledOnce()
      }
    }
  )

  it.each(['same', 'replaced', 'retired'])(
    'rolls back a failed resize only while it owns the pointer coordinates (%s)',
    async (transition) => {
      vi.useFakeTimers()
      const manager = createConnectionManager()
      const connection = createTransport(manager)
      manager.connection = connection
      const send = vi.spyOn(connection, 'send').mockImplementation(() => {})
      const resize = manager.handleResize({ width: 512, height: 512 })
      await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
      const [request] = send.mock.calls[0]
      if (request.type !== 'modeling_cmd_req')
        expect.fail('Expected a resize modeling command')
      expect(manager.streamDimensions).toEqual({ width: 512, height: 512 })
      if (transition !== 'same') {
        manager.connection =
          transition === 'replaced' ? createTransport(manager) : undefined
        manager.streamDimensions = { width: 768, height: 768 }
      }

      const failure = {
        success: false,
        request_id: request.cmd_id,
        errors: [{ error_code: 'internal_api', message: 'Resize rejected' }],
      } satisfies WebSocketResponse
      const rejected = expect(resize).rejects.toEqual([failure])
      manager.createMessageHandler()(message(failure))
      await rejected
      expect(manager.streamDimensions).toEqual(
        transition === 'same'
          ? { width: 256, height: 256 }
          : { width: 768, height: 768 }
      )
      expect(manager.pendingCommands).toEqual({})
    }
  )

  it('reports a locally initiated shutdown before clearing connection state', () => {
    const manager = createConnectionManager()
    addConnectedState(manager)

    manager.tearDown({ route: 'page-exit', initiatedBy: 'client' })

    expect(reportClientError).toHaveBeenCalledOnce()
    expect(reportClientError).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'engine_teardown',
        message: 'Engine teardown called: page-exit.',
        extra: expect.objectContaining({
          shutdownRoute: 'page-exit',
          initiatedBy: 'client',
          connectionId: 'connection-1',
          modelingApiCallId: 'api-call-1',
          connectionConnected: true,
          websocketReadyState: WebSocket.OPEN,
          peerConnectionState: 'connected',
          iceConnectionState: 'connected',
          dataChannelReadyState: 'open',
          pendingCommandCount: 0,
          sourceTime: expect.any(String),
          monotonicElapsedMs: expect.any(Number),
        }),
      })
    )
    expect(manager.connection).toBeUndefined()
  })

  it('reports an observed WebSocket close without guessing its initiator', () => {
    const manager = createConnectionManager()
    addConnectedState(manager)

    manager.tearDown({
      route: 'websocket-closed',
      initiatedBy: 'unknown',
      code: '1006',
      reason: 'connection lost',
    })

    expect(reportClientError).toHaveBeenCalledWith(
      expect.objectContaining({
        extra: expect.objectContaining({
          shutdownRoute: 'websocket-closed',
          initiatedBy: 'unknown',
          websocketCloseCode: '1006',
          websocketCloseReason: 'connection lost',
        }),
      })
    )
  })

  it('keeps the first shutdown trigger when a later callback races it', () => {
    const manager = createConnectionManager()
    addConnectedState(manager)

    manager.tearDown({ route: 'window-offline', initiatedBy: 'client' })
    manager.tearDown({
      route: 'websocket-closed',
      initiatedBy: 'unknown',
      code: '1006',
    })

    expect(reportClientError).toHaveBeenCalledOnce()
    expect(reportClientError).toHaveBeenCalledWith(
      expect.objectContaining({
        extra: expect.objectContaining({
          shutdownRoute: 'window-offline',
          initiatedBy: 'client',
          websocketCloseCode: null,
        }),
      })
    )
  })
})

describe('implicit field connection negotiation', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  function setup() {
    vi.useFakeTimers()
    vi.stubGlobal('WebSocket', ReconnectTestWebSocket)
    vi.stubEnv(
      'VITE_KITTYCAD_WEBSOCKET_URL',
      'ws://127.0.0.1:18092/ws/modeling/commands'
    )
    vi.stubEnv('VITE_ZOO_IMPLICIT_FIELD', '1')
    ReconnectTestWebSocket.instances = []
    return createConnectionManager(createSettings(), true)
  }

  const startup = {
    token: 'local-fixture',
    width: 256,
    height: 256,
    geometryOnly: true,
    setStreamIsReady: vi.fn(),
  }
  const pong = { success: true, resp: { type: 'pong' } }

  it('requests the field route only for opted-in development geometry sockets on loopback', () => {
    const enabled = setup()
    const ordinary = createConnectionManager()
    expect(
      new URL(enabled.generateWebsocketURL(true)).searchParams.get(
        'implicit_field'
      )
    ).toBe('1')
    expect(
      new URL(enabled.generateWebsocketURL(true)).searchParams.get(
        'implicit_scene'
      )
    ).toBe('2')
    expect(
      new URL(ordinary.generateWebsocketURL(true)).searchParams.has(
        'implicit_field'
      )
    ).toBe(false)
    expect(
      new URL(enabled.generateWebsocketURL(false)).searchParams.has(
        'implicit_field'
      )
    ).toBe(false)

    vi.stubEnv(
      'VITE_KITTYCAD_WEBSOCKET_URL',
      'ws://localhost.example/ws/modeling/commands'
    )
    expect(
      new URL(enabled.generateWebsocketURL(true)).searchParams.has(
        'implicit_field'
      )
    ).toBe(false)
  })

  it('uses a separate ordinary modeling endpoint for opted-in native replay', () => {
    setup()
    vi.stubEnv(
      'VITE_KITTYCAD_WEBSOCKET_URL',
      'ws://127.0.0.1:18092/ws/modeling/commands?implicit_field=1&other=discard'
    )
    const replay = createConnectionManager(createSettings(), true, 18093)
    const url = new URL(replay.generateWebsocketURL(true))
    expect(url.host).toBe('127.0.0.1:18093')
    expect(url.searchParams.get('geometry_only')).toBe('true')
    expect(url.searchParams.get('webrtc')).toBe('false')
    expect(url.searchParams.has('implicit_field')).toBe(false)
    expect(url.searchParams.has('other')).toBe(false)
    expect(() => replay.generateWebsocketURL(false)).toThrow()
    vi.stubEnv(
      'VITE_KITTYCAD_WEBSOCKET_URL',
      'wss://localhost.example/ws/modeling/commands'
    )
    expect(() => replay.generateWebsocketURL(true)).toThrow()
  })

  it('retires a socket without a hello before trying the native route', async () => {
    const manager = setup()
    const onConnectionCreated = vi.fn()
    const opening = manager.start({ ...startup, onConnectionCreated })
    const opted = ReconnectTestWebSocket.instances[0]
    opted.receive(pong)
    await vi.advanceTimersByTimeAsync(0)
    expect(manager.isReady).toBe(false)
    expect(manager.implicitFieldEnabled()).toBe(false)
    await vi.advanceTimersByTimeAsync(1500)
    expect(opted.close).toHaveBeenCalledOnce()
    expect(ReconnectTestWebSocket.instances).toHaveLength(1)

    opted.finishClose(1000)
    await vi.advanceTimersByTimeAsync(0)
    const native = ReconnectTestWebSocket.instances[1]
    expect(new URL(native.url).searchParams.has('implicit_field')).toBe(false)
    expect(new URL(native.url).searchParams.has('implicit_scene')).toBe(false)
    expect(onConnectionCreated.mock.calls[0][0].id).not.toBe(
      onConnectionCreated.mock.calls[1][0].id
    )
    native.receive(pong)
    await opening
    expect(manager.isReady).toBe(true)
    expect(manager.implicitFieldEnabled()).toBe(false)
    manager.tearDown({ route: 'service-disposed', initiatedBy: 'client' })
  })

  it.each(['send', 'fire'] as const)(
    'tracks Begin from the Wasm %s path while suppressing host-only commands',
    async (path) => {
      const manager = setup()
      const opening = manager.start(startup)
      const socket = ReconnectTestWebSocket.instances[0]
      socket.receive({ type: 'implicit_field_ready', version: 1 })
      socket.receive(pong)
      await opening
      expect(manager.implicitFieldEnabled()).toBe(true)

      socket.send.mockClear()
      await manager.sendSceneCommand({
        type: 'modeling_cmd_req',
        cmd_id: 'host-selection',
        cmd: { type: 'set_selection_filter', filter: [] },
      })
      expect(socket.send).not.toHaveBeenCalled()

      const begin = {
        type: 'modeling_cmd_req',
        cmd_id: 'modeling-begin',
        cmd: { type: 'begin_execution', enable_render: false },
      }
      const beginArgs = [
        'modeling-begin',
        '[0,0,0]',
        JSON.stringify(begin),
        '{}',
      ] as const
      const sent =
        path === 'send'
          ? manager.sendModelingCommandFromWasm(...beginArgs)
          : manager.fireModelingCommandFromWasm(...beginArgs)
      expect(socket.send).toHaveBeenCalledExactlyOnceWith(JSON.stringify(begin))
      socket.receive({
        success: true,
        request_id: begin.cmd_id,
        resp: {
          type: 'modeling',
          data: { modeling_response: { type: 'begin_execution' } },
        },
      })
      await sent
      const field = manager.pullImplicitSnapshot('succeeded_and_drained')
      const pullRequest = JSON.parse(socket.send.mock.calls[1][0])
      expect(pullRequest).toMatchObject({
        type: 'implicit_snapshot',
        execution_token: 'modeling-begin',
      })
      socket.receive({
        type: 'implicit_snapshot_result',
        request_id: pullRequest.request_id,
        execution_token: pullRequest.execution_token,
        version: 1,
        bytes: 2,
        field: '{}',
        native_solids: 0,
      })
      expect(await field).toMatchObject({
        type: 'implicit_snapshot_result',
        execution_token: 'modeling-begin',
        native_solids: 0,
      })
      manager.tearDown({ route: 'service-disposed', initiatedBy: 'client' })
    }
  )
})
