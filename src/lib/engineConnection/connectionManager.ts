import {
  isExecutionInterruption,
  staleExecutionError,
} from '@src/lang/executionInterruption'
import type {
  ModelingCmdReq,
  PostEffectType,
  WebSocketResponse,
} from '@kittycad/lib'
import {
  decode as msgpackDecode,
  encode as msgpackEncode,
} from '@msgpack/msgpack'
import { isPreviewFile } from '@src/clientSideScene/localRenderer/nativeBrep/protocol'
import type { LocalSelectionCommandHandler } from '@src/clientSideScene/localSelectionCommandProxy'
import type { useModelingContext } from '@src/hooks/useModelingContext'
import type { KclVersion } from '@rust/kcl-lib/bindings/KclVersion'
import type { UnitLength as RustUnitLength } from '@rust/kcl-lib/bindings/ModelingCmd'
import { defaultSourceRange } from '@src/lang/sourceRange'
import type { EngineCommand, ResponseMap } from '@src/lang/std/artifactGraph'
import type { CommandLog } from '@src/lang/std/commandLog'
import { CommandLogType } from '@src/lang/std/commandLog'
import type { SourceRange } from '@src/lang/wasm'
import {
  PENDING_COMMAND_TIMEOUT,
  SYSTEM_HIGHLIGHT_COLOR,
  SYSTEM_SELECTION_COLOR,
} from '@src/lib/constants'
import { EngineDebugger } from '@src/lib/debugger'
import { Connection } from '@src/lib/engineConnection/connection'
import { ModelingResponseDecoder } from '@src/lib/engineConnection/compression'
import {
  createOnDarkThemeMediaQueryChange,
  createOnEngineConnectionClosed,
  createOnEngineConnectionOpened,
  createOnEngineConnectionRestartRequest,
  createOnEngineConnectionStarted,
  createOnEngineOffline,
} from '@src/lib/engineConnection/connectionManagerEvents'
import type {
  EngineConnectionError,
  IEventListenerTracked,
  ManagerTearDown,
  ModelTypes,
  PendingMessage,
  Subscription,
  UnreliableResponses,
  UnreliableSubscription,
} from '@src/lib/engineConnection/utils'
import {
  ConnectingType,
  EngineConnectionEvents,
  EngineConnectionManagerEvents,
  EngineConnectionStateType,
  getModelingData,
  getResponseErrorMessage,
  isExecutionBoundaryCommand,
  REJECTED_TOO_EARLY_WEBSOCKET_MESSAGE,
  validateStreamDimensions,
  type EngineDisconnectEventDetail,
} from '@src/lib/engineConnection/utils'
import {
  isExportResponse,
  isModelingBatchResponse,
  isModelingResponse,
} from '@src/lib/kcSdkGuards'
import type RustContext from '@src/lib/rustContext'
import type { SettingsViaQueryString } from '@src/lib/settings/settingsTypes'
import { getSettingsFromActorContext } from '@src/lib/settings/settingsUtils'
import {
  getViewportBackgroundColor,
  getViewportPostEffect,
  getViewportTheme,
} from '@src/lib/settings/viewportRendering'
import {
  darkModeMatcher,
  edgeColor,
  getOppositeTheme,
  getThemeColorForEngine,
  type Themes,
} from '@src/lib/theme'
import { reportRejection } from '@src/lib/trap'
import {
  binaryToUuid,
  hexToRgba,
  isArray,
  promiseFactory,
  uuidv4,
} from '@src/lib/utils'
import { engineWebSocketURL } from '@src/lib/engineConnection/endpoint'
import type { SettingsActorType } from '@src/machines/settingsMachine'
import { ClientErrorCode, reportClientError } from '@src/lib/clientErrors'

// A replacement connection must not request the encoding that triggered recovery.
let exportDecompressionFailed = false

const RECONNECT_CAMERA_CAPTURE_TIMEOUT_MS = 300
export const GRID_OBJECT_ID = 'cfa78409-653d-4c26-96f1-7c45fb784840'
export const GRID_TEXT_OBJECT_ID = '10782f33-f588-4668-8bcd-040502d26590'

function hasImportPayload(command: EngineCommand) {
  return command.type === 'modeling_cmd_req'
    ? command.cmd.type === 'import_files'
    : command.type === 'modeling_cmd_batch_req' &&
        command.requests.some(({ cmd }) => cmd.type === 'import_files')
}

function diagnosticCommand(command: PendingMessage['command']) {
  if (command.type === 'exec_kcl_project') {
    return { type: command.type, request_id: command.request_id }
  }
  return hasImportPayload(command) ? 'import_files' : command
}

/**
 * Commands the engine can only run in its graphics scene. A geometry-only
 * session has no graphics, so it fails every one of them with "Graphics have
 * not been enabled for this geometry context". The local renderer answers
 * hover and click queries itself, but not while picking is off.
 * `enable_sketch_mode` needs graphics only to adjust the camera, and
 * `set_default_system_properties` only for a backface color, so neither is
 * here.
 */
const GRAPHICS_ONLY_COMMANDS: ReadonlySet<ModelingCmdReq['cmd']['type']> =
  new Set([
    'camera_drag_start',
    'camera_drag_move',
    'camera_drag_end',
    'default_camera_center_to_scene',
    'default_camera_center_to_selection',
    'default_camera_focus_on',
    'default_camera_get_settings',
    'default_camera_get_view',
    'default_camera_look_at',
    'default_camera_perspective_settings',
    'default_camera_set_orthographic',
    'default_camera_set_perspective',
    'default_camera_set_view',
    'default_camera_zoom',
    'edge_lines_visible',
    'highlight_set_entity',
    'orient_to_face',
    'plane_intersect_and_project',
    'query_entity_type_with_point',
    'reconfigure_stream',
    'select_with_point',
    'set_background_color',
    'set_grid_auto_scale',
    'set_grid_scale',
    'set_order_independent_transparency',
    'take_snapshot',
    'view_isometric',
    'zoom_to_fit',
  ])

export type ConnectionSystemDeps = {
  settingsActor: SettingsActorType
  onModelingVisibility?: (objectId: string, hidden: boolean) => void
}

export class ConnectionManager extends EventTarget {
  private responseDecoder: ModelingResponseDecoder | undefined
  started: boolean
  inSequence = 1
  _camControlsCameraChange = () => {}
  id: string

  /**
   * The pendingCommands object is a map of the commands that have been sent to the engine that are still waiting on a reply
   */
  pendingCommands: {
    [commandId: string]: PendingMessage & {
      onResponse?: (bytes: Uint8Array) => Promise<void>
    }
  } = {}

  /**
   * A map of the responses to the WASM, this response map allow
   * us to look up the response by command id
   */
  responseMap: ResponseMap = {}
  /**
   * A counter that is incremented with each command sent over the *unreliable* channel to the engine.
   * This is compared to the latest received {@link inSequence} number to determine if we should ignore
   * any out-of-order late responses in the unreliable channel.
   */
  outSequence = 1
  commandLogs: CommandLog[] = []

  connection: Connection | undefined

  /** Read-only identity of the actual engine connection, including reconnects. */
  get engineSessionId(): string | undefined {
    return this.connection?.id
  }

  private reconnectingConnection: Connection | undefined
  private prepareForReconnect:
    | ((signal: AbortSignal) => Promise<undefined | Error>)
    | undefined
  private reconnectPreparation: AbortController | undefined
  private reconnectPreparationFinished = false
  private localSelectionCommandHandler: LocalSelectionCommandHandler | undefined
  private readonly activeExecutions = new Set<symbol>()
  private readonly activeRecoveries = new Set<symbol>()
  private scaleGridUpdateGeneration = 0
  private themeUpdateGeneration = 0
  private backfaceUpdateGeneration = 0
  private edgeUpdateGeneration = 0

  get isReconnectPending(): boolean {
    return (
      this.reconnectingConnection !== undefined &&
      this.reconnectingConnection === this.connection
    )
  }

  lastConnectionError: EngineConnectionError | undefined
  private connectionStartedAt = performance.now()
  private shutdownReported = false

  get apiCallId(): string | undefined {
    return this.connection?.apiCallId
  }

  /** Rendering mode of the active session; reevaluated after every reconnect. */
  get geometryOnly(): boolean {
    return this.connection?.geometryOnly ?? false
  }

  /** True when a scene command sent now reaches the engine. */
  get isReady(): boolean {
    return (
      this.connection !== undefined &&
      this.started &&
      this.connection.websocket?.readyState === WebSocket.OPEN
    )
  }
  private readonly systemDeps: ConnectionSystemDeps

  streamDimensions = {
    // startFromWasm uses 256, 256
    width: 256,
    height: 256,
  }
  get settings(): SettingsViaQueryString {
    const s = getSettingsFromActorContext(this.systemDeps.settingsActor)
    return {
      theme: s.app.theme.current,
      highlightEdges: s.modeling.highlightEdges.current,
      viewportRendering: getViewportPostEffect(
        s.modeling.viewportRendering.current,
        s.modeling.enableSSAO.current
      ),
      showScaleGrid: s.modeling.showScaleGrid.current,
      cameraProjection: s.modeling.cameraProjection.current,
      cameraOrbit: s.modeling.cameraOrbit.current,
      backfaceColor: s.modeling.backfaceColor.current,
    }
  }

  subscriptions: {
    [event: string]: {
      [localUnsubscribeId: string]: (a: any) => void
    }
  } = {}
  unreliableSubscriptions: {
    [event: string]: {
      [localUnsubscribeId: string]: (a: any) => void
    }
  } = {}
  private commandLogListeners = new Set<() => void>()
  // Rogue runtime dependency from the modeling machine. hope it is there!
  modelingSend: ReturnType<typeof useModelingContext>['send'] = () => {}
  // Any event listener into this map to be cleaned up later
  // helps avoids duplicates as well
  allEventListeners: Map<string, IEventListenerTracked>

  callbackOnUnitTestingConnection: ((message: string) => void) | null

  constructor(systemDeps: ConnectionSystemDeps) {
    super()
    this.systemDeps = systemDeps
    this.started = false
    this.allEventListeners = new Map()
    this.id = uuidv4()
    this.callbackOnUnitTestingConnection = null
    this.lastConnectionError = undefined
  }

  executionBatchPreview?: (command: PendingMessage['command']) => Promise<void>
  endExecutionPreview?: () => void

  trackExecution(): () => void {
    const execution = Symbol('execution')
    this.activeExecutions.add(execution)

    return () => {
      if (this.activeExecutions.delete(execution)) {
        this.tryReconnectWhenIdle()
      }
    }
  }

  // Capture existing execution identifiers and remove only those.
  // Also capture pending modeling commands at the time of failure
  // so cleanup cannot accidentally reject newer commands.
  captureFailedExecutionCleanup(): () => void {
    const recovery = Symbol('wasm recovery')
    this.activeRecoveries.add(recovery)
    const failedExecutions = [...this.activeExecutions]
    const failedCommands = Object.entries(this.pendingCommands).filter(
      ([, pending]) => !pending.isSceneCommand
    )

    return () => {
      if (!this.activeRecoveries.has(recovery)) {
        return
      }
      for (const [commandId, pending] of failedCommands) {
        if (this.pendingCommands[commandId] !== pending) {
          continue
        }

        pending.reject([
          {
            success: false,
            errors: [
              {
                error_code: 'internal_api',
                message:
                  'KCL execution failed because the Wasm runtime crashed.',
              },
            ],
          },
        ])
        delete this.pendingCommands[commandId]
      }

      for (const execution of failedExecutions) {
        this.activeExecutions.delete(execution)
      }
      this.activeRecoveries.delete(recovery)
      this.tryReconnectWhenIdle()
    }
  }

  private resetReconnectState(): void {
    this.reconnectingConnection = undefined
    this.reconnectPreparationFinished = false
    this.prepareForReconnect = undefined
    this.reconnectPreparation?.abort()
    this.reconnectPreparation = undefined
    this.activeExecutions.clear()
    this.activeRecoveries.clear()
  }

  get hasPendingWork(): boolean {
    return (
      this.activeExecutions.size > 0 ||
      this.activeRecoveries.size > 0 ||
      Object.keys(this.pendingCommands).length > 0
    )
  }

  private tryReconnectWhenIdle() {
    const connection = this.reconnectingConnection
    if (
      !connection ||
      connection !== this.connection ||
      this.reconnectPreparation ||
      this.hasPendingWork
    ) {
      return
    }

    if (this.prepareForReconnect && !this.reconnectPreparationFinished) {
      const controller = new AbortController()
      this.reconnectPreparation = controller
      this.prepareReconnect(
        connection,
        controller,
        this.prepareForReconnect
      ).catch(reportRejection)
      return
    }

    connection.closeForReconnect()
  }

  private async prepareReconnect(
    connection: Connection,
    controller: AbortController,
    prepare: (signal: AbortSignal) => Promise<undefined | Error>
  ): Promise<void> {
    let stopWaiting!: () => void
    const cancelled = new Promise<void>((resolve) => {
      stopWaiting = resolve
    })

    controller.signal.addEventListener('abort', stopWaiting, { once: true })
    const timeout = setTimeout(() => {
      controller.abort()
    }, RECONNECT_CAMERA_CAPTURE_TIMEOUT_MS)

    try {
      const result = await Promise.race([prepare(controller.signal), cancelled])
      if (result instanceof Error && !controller.signal.aborted) {
        console.warn('Unable to capture camera before reconnect')
      }
    } catch {
      if (!controller.signal.aborted) {
        console.warn('Unable to capture camera before reconnect')
      }
    } finally {
      clearTimeout(timeout)
      controller.signal.removeEventListener('abort', stopWaiting)
      controller.abort()

      if (
        this.connection === connection &&
        this.reconnectPreparation === controller
      ) {
        this.reconnectPreparation = undefined
        this.reconnectPreparationFinished = true
        this.tryReconnectWhenIdle()
      }
    }
  }

  private handleReconnectRequested(connection: Connection) {
    if (this.connection !== connection) {
      return
    }
    this.reconnectingConnection = connection
    this.tryReconnectWhenIdle()
  }

  setInSequence(sequence: number) {
    this.inSequence = sequence
  }

  set camControlsCameraChange(cb: () => void) {
    this._camControlsCameraChange = cb
  }

  async start({
    width,
    height,
    token,
    setStreamIsReady,
    callbackOnUnitTestingConnection,
    unitTestWebrtc,
    unitTestGeometryOnly,
    rustContext,
    geometryOnly = false,
    receiveVideo = !geometryOnly,
    kclVersion,
    prepareForReconnect,
    onConnectionCreated,
  }: {
    width: number
    height: number
    token: string
    setStreamIsReady: (setStreamIsReady: boolean) => void
    callbackOnUnitTestingConnection?: (message: string) => void
    unitTestWebrtc?: boolean
    unitTestGeometryOnly?: boolean
    rustContext?: RustContext
    geometryOnly?: boolean
    receiveVideo?: boolean
    kclVersion?: KclVersion
    prepareForReconnect?: (signal: AbortSignal) => Promise<undefined | Error>
    onConnectionCreated?: (
      connection: Pick<Connection, 'id' | 'mediaStream'>
    ) => void
  }) {
    EngineDebugger.addLog({
      label: 'connectionManager',
      message: 'start',
    })
    if (this.started) {
      return Promise.reject(
        new Error(
          'You tried to start the engine again, why are you starting it? call tearDown first.'
        )
      )
    }

    if (this.connection) {
      return Promise.reject(
        new Error('You tried to make a new connection. You already have one!')
      )
    }

    const invalidStreamDimensions =
      !geometryOnly && validateStreamDimensions({ width, height })
    if (invalidStreamDimensions) {
      return Promise.reject(invalidStreamDimensions)
    }

    this.lastConnectionError = undefined
    this.connectionStartedAt = performance.now()
    this.shutdownReported = false
    this.prepareForReconnect = prepareForReconnect
    this.started = true
    this.rejectAllPendingCommands()

    this.streamDimensions = {
      width,
      height,
    }

    const handleMessage = this.createMessageHandler(rustContext)

    const url = this.generateWebsocketURL(
      geometryOnly,
      kclVersion,
      receiveVideo
    )
    const connection = new Connection({
      url,
      token,
      geometryOnly,
      receiveVideo,
      handleOnDataChannelMessage: this.handleOnDataChannelMessage.bind(this),
      recordShutdownTrigger: this.recordShutdownTrigger.bind(this),
      tearDownManager: (options) => {
        if (this.connection === connection) this.tearDown(options)
      },
      onReconnectRequested: this.handleReconnectRequested.bind(this),
      rejectPendingCommand: this.rejectPendingCommand.bind(this),
      callbackOnUnitTestingConnection,
      unitTestWebrtc,
      unitTestGeometryOnly,
      handleMessage,
      getCloudProjectId: () =>
        this.systemDeps.settingsActor.getSnapshot().context.currentProject
          ?.cloudProjectId,
    })

    this.connection = connection
    onConnectionCreated?.(connection)
    if (this.connection !== connection || !this.started)
      return Promise.reject(
        new Error('The engine connection closed while starting')
      )

    // Nothing more to do when using a lite engine initialization
    if (callbackOnUnitTestingConnection) {
      this.callbackOnUnitTestingConnection = callbackOnUnitTestingConnection
      return
    }

    // Only used for useNetworkStatus.tsx listeners, why?!
    this.dispatchEvent(
      new CustomEvent(EngineConnectionManagerEvents.EngineAvailable, {
        detail: connection,
      })
    )

    connection.dispatchEvent(
      new CustomEvent(EngineConnectionEvents.ConnectionStateChanged, {
        detail: {
          type: EngineConnectionStateType.Connecting,
          value: {
            type: ConnectingType.WebSocketConnecting,
          },
        },
      })
    )

    if (this.connection !== connection || !this.started)
      return Promise.reject(
        new Error('The engine connection closed while starting')
      )
    await connection.connect()
    if (this.connection !== connection || !this.started)
      return Promise.reject(
        new Error('The engine connection closed while starting')
      )

    // Moved from ondatachannelopen in RTCPeerConnection.
    this.inSequence = 1

    if (connection.webrtc && !connection.peerConnection) {
      return Promise.reject(new Error('connection.peerConnection is undefined'))
    }
    if (!connection.websocket) {
      return Promise.reject(new Error('connection.websocket is undefined'))
    }

    const onEngineConnectionRestartRequest =
      createOnEngineConnectionRestartRequest({
        dispatchEvent: this.dispatchEvent.bind(this),
      })
    const onEngineOffline = createOnEngineOffline({
      dispatchEvent: this.dispatchEvent.bind(this),
    })

    const onEngineConnectionClosed = createOnEngineConnectionClosed()
    const onEngineConnectionStarted = createOnEngineConnectionStarted({
      peerConnection: connection.peerConnection,
      getUnreliableSubscriptions: () => {
        return this.unreliableSubscriptions
      },
      setInSequence: this.setInSequence.bind(this),
      getInSequence: () => {
        return this.inSequence
      },
      connection: connection,
      trackListener: this.trackListener.bind(this),
    })

    this.trackListener(EngineConnectionEvents.RestartRequest, {
      event: EngineConnectionEvents.RestartRequest,
      callback: onEngineConnectionRestartRequest,
      type: 'connection',
    })
    connection.addEventListener(
      EngineConnectionEvents.RestartRequest,
      onEngineConnectionRestartRequest
    )

    this.trackListener(EngineConnectionEvents.Offline, {
      event: EngineConnectionEvents.Offline,
      callback: onEngineOffline,
      type: 'connection',
    })
    connection.addEventListener(EngineConnectionEvents.Offline, onEngineOffline)

    this.trackListener(EngineConnectionEvents.Closed, {
      event: EngineConnectionEvents.Closed,
      callback: onEngineConnectionClosed,
      type: 'connection',
    })
    connection.addEventListener(
      EngineConnectionEvents.Closed,
      onEngineConnectionClosed
    )

    this.trackListener(EngineConnectionEvents.ConnectionStarted, {
      event: EngineConnectionEvents.ConnectionStarted,
      callback: onEngineConnectionStarted,
      type: 'connection',
    })
    connection.addEventListener(
      EngineConnectionEvents.ConnectionStarted,
      onEngineConnectionStarted
    )

    connection.dispatchEvent(
      new CustomEvent(EngineConnectionEvents.ConnectionStarted, {
        // detail: this,
      })
    )

    const onEngineConnectionOpened = createOnEngineConnectionOpened({
      settings: this.settings,
      sendSceneCommand: this.sendSceneCommand.bind(this),
      setDefaultSystemProperties: this.setDefaultSystemProperties.bind(this),
      setTheme: this.setTheme.bind(this),
      listenToDarkModeMatcher: this.listenToDarkModeMatcher.bind(this),
      // Don't think this needs the bind because it is an external set function for the callback
      camControlsCameraChange: this._camControlsCameraChange,
      connection: connection,
      setStreamIsReady,
      isCurrent: () => this.started && this.connection === connection,
    })

    // Engine is ready to start sending events!
    // Gotcha: The other listenerse above need to be initialized otherwise this will halt forever.
    await onEngineConnectionOpened()
    if (this.connection !== connection || !this.started)
      return Promise.reject(
        new Error('The engine connection closed while starting')
      )
    this.setViewportRendering(this.settings.viewportRendering)
  }

  /**
   * Pass a callback function down to a connection instance for the peerConnection 'message' event
   */
  handleOnDataChannelMessage(event: MessageEvent<any>) {
    const result: UnreliableResponses = JSON.parse(event.data)
    this.dispatchUnreliableSubscribers(result)
  }

  private dispatchUnreliableSubscribers(result: UnreliableResponses) {
    Object.values(this.unreliableSubscriptions[result.type] || {}).forEach(
      // Hover/highlight responses may arrive out of order on the unreliable
      // channel. Only apply the newest sequenced result we have seen.
      (callback) => {
        const sequence = (result.data as { sequence?: number } | undefined)
          ?.sequence
        if (
          result.type === 'highlight_set_entity' &&
          typeof sequence === 'number'
        ) {
          if (sequence > this.inSequence) {
            this.inSequence = sequence
            callback(result)
          }
        } else {
          callback(result)
        }
      }
    )
  }

  private dispatchReliableSubscribers(result: {
    type: string
    data: Record<string, unknown>
  }) {
    Object.values(this.subscriptions[result.type] || {}).forEach((callback) => {
      callback(result)
    })
  }

  generateWebsocketURL(
    geometryOnly = false,
    kclVersion?: KclVersion,
    receiveVideo = !geometryOnly
  ) {
    // Geometry-only sessions still use the viewport dimensions to frame camera moves.
    const includeSize =
      !geometryOnly || !validateStreamDimensions(this.streamDimensions)
    return engineWebSocketURL({
      geometry_only: geometryOnly ? true : undefined,
      webrtc: geometryOnly || !receiveVideo ? false : undefined,
      video_res_width: includeSize ? this.streamDimensions.width : undefined,
      video_res_height: includeSize ? this.streamDimensions.height : undefined,
      post_effect: geometryOnly ? undefined : this.settings.viewportRendering,
      show_grid: geometryOnly ? undefined : this.settings.showScaleGrid,
      kcl_version: kclVersion,
    })
  }

  setViewportRendering(mode: PostEffectType) {
    const connection = this.connection
    const useLocalRenderer =
      connection?.geometryOnly ??
      getSettingsFromActorContext(this.systemDeps.settingsActor).modeling
        .useLocalRenderer.current
    if (useLocalRenderer) return
    if (!connection) {
      return
    }
    const connectedMode =
      new URL(connection.url).searchParams.get('post_effect') ?? 'noeffect'
    if (connectedMode !== mode) connection.requestReconnect()
  }

  // Set the engine's theme
  async setTheme(theme: Themes, isCurrent: () => boolean = () => true) {
    if (this.geometryOnly || !isCurrent()) return
    const generation = ++this.themeUpdateGeneration
    const connection = this.connection
    const ownsUpdate = () =>
      this.started &&
      isCurrent() &&
      this.connection === connection &&
      generation === this.themeUpdateGeneration
    if (!this.isReady) {
      EngineDebugger.addLog({
        label: 'connectionManager',
        message: 'setTheme, websocket is not ready',
        metadata: {
          readyState: this.connection?.websocket?.readyState,
        },
      })
      return
    }

    await connection?.deferredConnection?.promise
    if (!ownsUpdate()) return

    const mode = this.settings.viewportRendering
    const backgroundColor = getViewportBackgroundColor(theme, mode)

    // Set the stream background color
    // This takes RGBA values from 0-1
    // So we convert from the conventional 0-255 found in Figma
    EngineDebugger.addLog({
      label: 'connectionManager',
      message: 'setTheme - set_background_color - started',
      metadata: {
        cmd: {
          type: 'set_background_color',
          color: backgroundColor,
        },
      },
    })
    await this.sendSceneCommand({
      cmd_id: uuidv4(),
      type: 'modeling_cmd_req',
      cmd: {
        type: 'set_background_color',
        color: backgroundColor,
      },
    })
    EngineDebugger.addLog({
      label: 'connectionManager',
      message: 'setTheme - set_background_color - done',
      metadata: {
        cmd: {
          type: 'set_background_color',
          color: backgroundColor,
        },
      },
    })

    if (!ownsUpdate()) return
    // Sets the default line colors
    const opposingTheme = getOppositeTheme(getViewportTheme(theme, mode))
    const defaultSystemColor = getThemeColorForEngine(opposingTheme)
    const setDefaultSystemPropertiesCmd = {
      type: 'set_default_system_properties',
      color: defaultSystemColor,
      highlight_color: SYSTEM_HIGHLIGHT_COLOR,
      selection_color: SYSTEM_SELECTION_COLOR,
      edge_3d_color: edgeColor(),
    } as const
    EngineDebugger.addLog({
      label: 'connectionManager',
      message: 'setTheme - set_default_system_properties - started',
      metadata: {
        cmd: setDefaultSystemPropertiesCmd,
      },
    })
    await this.sendSceneCommand({
      cmd_id: uuidv4(),
      type: 'modeling_cmd_req',
      cmd: setDefaultSystemPropertiesCmd,
    })
    EngineDebugger.addLog({
      label: 'connectionManager',
      message: 'setTheme - set_default_system_properties - done',
      metadata: {
        cmd: setDefaultSystemPropertiesCmd,
      },
    })
  }

  listenToDarkModeMatcher() {
    const onDarkThemeMediaQueryChange = createOnDarkThemeMediaQueryChange({
      getTheme: () => this.settings.theme,
      setTheme: this.setTheme.bind(this),
    })
    this.trackListener('darkmodewatcher-change', {
      event: 'change',
      callback: onDarkThemeMediaQueryChange,
      type: 'darkModeMatcher',
    })
    darkModeMatcher?.addEventListener('change', onDarkThemeMediaQueryChange)
  }

  /** Set default system properties in the engine, with debug logging */
  async setDefaultSystemProperties(
    backfaceColor: string,
    isCurrent: () => boolean = () => true
  ) {
    if (this.geometryOnly || !isCurrent()) return
    const generation = ++this.backfaceUpdateGeneration
    const connection = this.connection
    const backfaceRgbaColor = hexToRgba(backfaceColor)
    if (!backfaceRgbaColor) {
      EngineDebugger.addLog({
        label: 'connectionManager',
        message: 'setDefaultSystemProperties, invalid backface hex color',
        metadata: { backfaceColor },
      })
      return
    }

    const cmd = {
      type: 'set_default_system_properties',
      backface_color: backfaceRgbaColor,
      highlight_color: SYSTEM_HIGHLIGHT_COLOR,
      selection_color: SYSTEM_SELECTION_COLOR,
    } as const
    const debugLog = (event: string) =>
      EngineDebugger.addLog({
        label: 'connectionManager',
        message: `setDefaultSystemProperties - set_default_system_properties - ${event}`,
        metadata: {
          cmd,
        },
      })

    if (connection?.websocket?.readyState !== WebSocket.OPEN) {
      EngineDebugger.addLog({
        label: 'connectionManager',
        message: 'setDefaultSystemProperties, websocket is not ready',
        metadata: {
          readyState: connection?.websocket?.readyState,
        },
      })
      return
    }

    await connection.deferredConnection?.promise
    if (
      this.connection !== connection ||
      !this.started ||
      generation !== this.backfaceUpdateGeneration ||
      !isCurrent()
    )
      return

    debugLog('start')
    await this.sendSceneCommand({
      cmd_id: uuidv4(),
      type: 'modeling_cmd_req',
      cmd,
    })
    debugLog('done')
  }

  /** Set the edge highlighting setting in the engine, with debug logging */
  async setHighlightEdges(
    shouldHighlight: boolean,
    isCurrent: () => boolean = () => true
  ) {
    if (this.geometryOnly || !isCurrent()) return
    const generation = ++this.edgeUpdateGeneration
    const connection = this.connection
    const cmd = {
      type: 'edge_lines_visible',
      hidden: !shouldHighlight,
    } as const
    const debugLog = (event: string) =>
      EngineDebugger.addLog({
        label: 'connectionManager',
        message: `setHighlightEdges - set_highlight_edges - ${event}`,
        metadata: {
          cmd,
        },
      })

    if (connection?.websocket?.readyState !== WebSocket.OPEN) {
      EngineDebugger.addLog({
        label: 'connectionManager',
        message: 'setHighlightEdges, websocket is not ready',
        metadata: {
          readyState: connection?.websocket?.readyState,
        },
      })
      return
    }

    await connection.deferredConnection?.promise
    if (
      this.connection !== connection ||
      !this.started ||
      generation !== this.edgeUpdateGeneration ||
      !isCurrent()
    )
      return

    debugLog('start')
    await this.sendSceneCommand({
      cmd_id: uuidv4(),
      type: 'modeling_cmd_req',
      cmd,
    })
    debugLog('done')
  }

  /** Set the "show scale grid" setting in the engine, with debug logging */
  async setShowScaleGrid(
    shouldShowGrid: boolean,
    fixedSize: boolean,
    unit: RustUnitLength,
    isCurrent: () => boolean = () => true
  ): Promise<void> {
    if (this.geometryOnly || !isCurrent()) return
    const generation = ++this.scaleGridUpdateGeneration
    const connection = this.connection
    if (connection?.websocket?.readyState !== WebSocket.OPEN) {
      EngineDebugger.addLog({
        label: 'connectionManager',
        message: 'setShowScaleGrid, websocket is not ready',
        metadata: {
          readyState: connection?.websocket?.readyState,
        },
      })
      return
    }

    await connection.deferredConnection?.promise
    const commands: ModelingCmdReq['cmd'][] = [
      {
        type: 'object_visible',
        object_id: GRID_OBJECT_ID,
        hidden: !shouldShowGrid,
      },
      fixedSize
        ? { type: 'set_grid_scale', value: 10, units: unit }
        : { type: 'set_grid_auto_scale' },
      {
        type: 'object_visible',
        object_id: GRID_TEXT_OBJECT_ID,
        hidden: !shouldShowGrid,
      },
    ]
    for (const cmd of commands) {
      // A newer toggle owns the complete grid/label state. Do not continue an
      // older update or send its remaining commands to a replacement engine.
      if (
        this.connection !== connection ||
        !this.started ||
        this.scaleGridUpdateGeneration !== generation ||
        !isCurrent()
      ) {
        return
      }
      await this.sendSceneCommand({
        cmd_id: uuidv4(),
        type: 'modeling_cmd_req',
        cmd,
      })
    }
  }

  /**
   * Lets the local renderer answer selection commands in place of the engine.
   * Returns a function that removes the handler again.
   */
  setLocalSelectionCommandHandler(handler: LocalSelectionCommandHandler) {
    this.localSelectionCommandHandler = handler
    return () => {
      if (this.localSelectionCommandHandler === handler) {
        this.localSelectionCommandHandler = undefined
      }
    }
  }

  async takeSceneSnapshot(
    sendSceneCommand = (command: EngineCommand) =>
      this.sendSceneCommand(command)
  ): Promise<string | null> {
    const response = await sendSceneCommand({
      type: 'modeling_cmd_req',
      cmd_id: uuidv4(),
      cmd: { type: 'take_snapshot', format: 'png' },
    })
    if (
      !response ||
      typeof response !== 'object' ||
      !isModelingResponse(response)
    )
      return null
    const snapshot = response.resp.data.modeling_response
    return snapshot.type === 'take_snapshot' ? snapshot.data.contents : null
  }

  private localTransport?: ConnectionManager
  // WASM runs on the transport. Each renderer installs its callbacks on a viewport.
  private readonly previewTargets = new Set<ConnectionManager>([this])

  /** Each local viewport handles its own selection and camera commands.
   * Forward geometry requests to the manager that owns the socket and replies. */
  useLocalTransport(transport: ConnectionManager) {
    this.localTransport = transport
    this.connection = transport.connection
    this.started = transport.started
    this.pendingCommands = transport.pendingCommands
    transport.previewTargets.add(this)
    return () => transport.previewTargets.delete(this)
  }

  async sendSceneCommand(
    command: EngineCommand,
    forceWebsocket = false
  ): Promise<WebSocketResponse | [WebSocketResponse] | null> {
    // The handler declines without a promise, so a command it does not want
    // (or any command when there is no handler) is still sent in this step.
    const localSelection = this.localSelectionCommandHandler?.(command, {
      streamDimensions: this.streamDimensions,
    })
    if (localSelection) {
      const localSelectionResult = await localSelection
      if (localSelectionResult) {
        if (localSelectionResult.unreliableModelingResponse) {
          this.dispatchUnreliableSubscribers(
            localSelectionResult.unreliableModelingResponse as UnreliableResponses
          )
        }
        if (localSelectionResult.modelingResponse) {
          this.dispatchReliableSubscribers(
            localSelectionResult.modelingResponse
          )
        }
        return Promise.resolve(localSelectionResult.websocketResponse ?? null)
      }
    }

    if (this.localTransport)
      return this.localTransport.sendSceneCommand(command, forceWebsocket)

    if (
      this.geometryOnly &&
      command.type === 'modeling_cmd_req' &&
      GRAPHICS_ONLY_COMMANDS.has(command.cmd.type)
    ) {
      EngineDebugger.addLog({
        label: 'sendSceneCommand',
        message: 'not sent: a geometry-only engine has no graphics for it',
        metadata: { type: command.cmd.type },
      })
      return Promise.resolve(null)
    }

    if (
      this.connection === undefined ||
      !this.started ||
      this.connection.websocket?.readyState !== WebSocket.OPEN
    ) {
      EngineDebugger.addLog({
        label: 'sendSceneCommand',
        message: 'connection is undefined, you are too early',
        metadata: { command: diagnosticCommand(command) },
      })
      return Promise.resolve(null)
    }

    if (
      !(
        command.type === 'modeling_cmd_req' &&
        (command.cmd.type === 'highlight_set_entity' ||
          command.cmd.type === 'mouse_move' ||
          command.cmd.type === 'camera_drag_move' ||
          command.cmd.type === ('default_camera_perspective_settings' as any))
      ) &&
      !hasImportPayload(command)
    ) {
      // Keep file contents and high-frequency pointer events out of the command log.
      this.addCommandLog({
        type: CommandLogType.SendScene,
        data: command,
      })
    }

    if (command.type === 'modeling_cmd_batch_req') {
      if (!command.responses) {
        this.connection.send(command)
        return null
      }
      return this.sendCommand(
        command.batch_id,
        { command, idToRangeMap: {}, range: defaultSourceRange() },
        true
      ).then(([response]) => response)
    }

    if (command.type !== 'modeling_cmd_req') {
      return Promise.resolve(null)
    }

    const cmd = command.cmd
    if (
      (cmd.type === 'camera_drag_move' ||
        cmd.type === 'handle_mouse_drag_move' ||
        cmd.type === 'default_camera_zoom' ||
        cmd.type === ('default_camera_perspective_settings' as any)) &&
      this.connection.unreliableDataChannel &&
      !forceWebsocket
    ) {
      ;(cmd as any).sequence = this.outSequence
      this.outSequence++
      this.connection.unreliableSend(command)
      return Promise.resolve(null)
    } else if (
      cmd.type === 'highlight_set_entity' &&
      this.connection.unreliableDataChannel
    ) {
      cmd.sequence = this.outSequence
      this.outSequence++
      this.connection.unreliableSend(command)
      return Promise.resolve(null)
    } else if (
      cmd.type === 'mouse_move' &&
      this.connection.unreliableDataChannel
    ) {
      cmd.sequence = this.outSequence
      this.outSequence++
      this.connection.unreliableSend(command)
      return Promise.resolve(null)
    }
    if (
      command.cmd.type === 'default_camera_look_at' ||
      command.cmd.type === ('default_camera_perspective_settings' as any)
    ) {
      ;(cmd as any).sequence = this.outSequence++
    }
    // since it's not mouse drag or highlighting send over TCP and keep track of the command
    return this.sendCommand(
      command.cmd_id,
      {
        command,
        idToRangeMap: {},
        range: defaultSourceRange(),
      },
      true // isSceneCommand
    )
      .then(([a]) => a)
      .catch((e) => {
        // TODO: Previously was never caught, we are not rejecting these pendingCommands but this needs to be handled at some point.
        /*noop*/
        EngineDebugger.addLog({
          label: 'sendCommand',
          message: 'error',
          metadata: { error: e },
        })
        return e
      })
  }

  /**
   * Common send command function used for both modeling and scene commands
   * So that both have a common way to send pending commands with promises for the responses
   */
  async sendCommand(
    id: string,
    message: {
      command: PendingMessage['command']
      range: PendingMessage['range']
      idToRangeMap: PendingMessage['idToRangeMap']
      onResponse?: (bytes: Uint8Array) => Promise<void>
    },
    isSceneCommand = false
  ): Promise<[WebSocketResponse]> {
    if (!this.connection) {
      return Promise.reject(
        new Error(
          `sendCommand - this.connection is undefined. id: ${id}, message:${message}, isSceneCommand:${isSceneCommand}`
        )
      )
    }

    const { promise, resolve, reject } = promiseFactory<any>()
    let isSettled = false
    let commandTimeout: ReturnType<typeof setTimeout> | undefined
    const commandConnection = this.connection

    const onSettlement = () => {
      isSettled = true
      clearTimeout(commandTimeout)
      // The response handler resolves or rejects the command
      // before deleting it from pendingCommands.
      // Deferring the check lets that synchronous cleanup finish first.
      queueMicrotask(() => {
        if (this.connection === commandConnection) {
          this.tryReconnectWhenIdle()
        }
      })
    }

    const wrappedResolved = (value: any) => {
      resolve(value)
      onSettlement()
    }
    const wrappedReject = (value: any) => {
      reject(value)
      onSettlement()
    }

    if (this.pendingCommands[id]) {
      const duplicateCommandMessage =
        'You are attempting to send the same command twice. Rejecting this attempt.'
      console.error(duplicateCommandMessage)
      console.error({ ...message, command: diagnosticCommand(message.command) })
      console.error(new Error().stack)
      reject(duplicateCommandMessage)
      return promise
    }

    this.pendingCommands[id] = {
      resolve: wrappedResolved,
      reject: wrappedReject,
      promise,
      command: message.command,
      range: message.range,
      idToRangeMap: message.idToRangeMap,
      isSceneCommand,
      onResponse: message.onResponse,
    }

    // Final exports can be slow; only optional snapshots use the command timeout.
    let timeoutPendingCommand = true
    if (message.command.type === 'modeling_cmd_req') {
      const commandName = message.command.cmd.type
      if (commandName.includes('export')) {
        timeoutPendingCommand = false
      }
    }

    if (timeoutPendingCommand) {
      const diagnostic = diagnosticCommand(message.command)
      commandTimeout = setTimeout(() => {
        if (!isSettled) {
          // TODO: Send this to a logging or error tracking service
          const errorMessage = `sendCommand rejected, you hit the timeout: ${JSON.stringify(diagnostic)}`
          console.error(errorMessage)
          wrappedReject(errorMessage)
          if (this.pendingCommands[id]?.promise === promise) {
            delete this.pendingCommands[id]
          }
        }
      }, PENDING_COMMAND_TIMEOUT)
    }

    if (
      (exportDecompressionFailed || typeof Worker === 'undefined') &&
      message.command.type === 'modeling_cmd_req' &&
      message.command.cmd.type === 'export3d' &&
      'compression' in message.command.cmd
    ) {
      delete message.command.cmd.compression
    }
    this.connection.send(message.command)
    const observe = this.systemDeps.onModelingVisibility
    if (observe && !isSceneCommand) {
      const { command } = message
      const requests =
        command.type === 'modeling_cmd_batch_req'
          ? command.requests
          : command.type === 'modeling_cmd_req'
            ? [command]
            : []
      for (const { cmd } of requests) {
        if (cmd.type === 'object_visible') observe(cmd.object_id, cmd.hidden)
      }
    }

    return promise
  }

  // this.connection.websocket.addEventListener('message') handler
  createMessageHandler(rustContext?: Pick<RustContext, 'sendResponse'>) {
    this.responseDecoder?.dispose()
    const handleMessage = (event: MessageEvent) => {
      let message: WebSocketResponse | null = null

      if (event.data instanceof ArrayBuffer) {
        const binaryData = new Uint8Array(event.data)

        try {
          message = msgpackDecode(binaryData) as WebSocketResponse
        } catch (msgpackError) {
          console.error(
            'handleMessage: failed to deserialize binary websocket message',
            { msgpackError }
          )
        }
        // The request id comes back as binary and we want to get the uuid
        // string from that.

        if (message?.request_id) {
          message.request_id = binaryToUuid(message.request_id)
        }
      } else {
        message = JSON.parse(event.data)
      }

      if (message === null) {
        EngineDebugger.addLog({
          label: 'handleMessage',
          message: 'received a null message from the engine',
        })
        // We should never get here.
        console.warn('Received a null message from the engine', event)
        return
      }

      if (message.request_id === undefined || message.request_id === null) {
        // We only care about messages that have a request id, so we can
        // ignore the rest.

        // Most likely ping/pong requests here
        return
      }

      const pending = this.pendingCommands[message.request_id]
      if (pending?.command.type === 'exec_kcl_project') {
        // The executor decodes the entire project result, including diagnostics.
        delete this.pendingCommands[message.request_id]
        pending.resolve([message])
        return
      }
      if (!pending && message.success && 'resp' in message) {
        // @kittycad/lib doesn't yet include project results in its response union.
        const responseType: string = message.resp?.type
        if (responseType === 'exec_kcl_project') return
      }
      // A timed-out or superseded snapshot can arrive after its caller is gone.
      if (
        !pending &&
        isExportResponse(message) &&
        message.resp.data.files.some(isPreviewFile)
      )
        return
      const isNativePreview = pending?.command.type === 'preview_export'
      if (
        message.success &&
        pending?.isSceneCommand !== false &&
        isModelingResponse(message) &&
        message.resp.data.modeling_response.type === 'take_snapshot'
      ) {
        // Large PNG replies belong to the JS caller and should not be retained
        // by the command log, artifact graph, or the Rust response context.
        if (pending) {
          pending.resolve([message])
          delete this.pendingCommands[message.request_id]
        }
        return
      }

      // A connection can outlive the scene that sent a command. Route each
      // async reply to its original runtime, even during a scene handoff.
      const delivery = isNativePreview
        ? undefined
        : pending?.onResponse
          ? pending.onResponse(msgpackEncode(message))
          : rustContext?.sendResponse(message)
      delivery?.catch((error) => {
        console.warn('Error sending response to rust', error)
        EngineDebugger.addLog({
          label: 'rustContext.sendResponse',
          message: 'error sending response to rust',
          metadata: {
            error,
          },
        })
      })

      if (pending && !message.success) {
        pending.reject([message])
        delete this.pendingCommands[message.request_id || '']
      }

      if (
        !(
          pending &&
          message.success &&
          (isModelingResponse(message) ||
            isModelingBatchResponse(message) ||
            isExportResponse(message))
        )
      ) {
        if (pending) {
          pending.reject([message])
          delete this.pendingCommands[message.request_id || '']
        }
        return
      }

      pending.resolve([message])
      delete this.pendingCommands[message.request_id || '']

      if (
        message.resp.type === 'export' &&
        message.request_id &&
        !isNativePreview
      ) {
        this.responseMap[message.request_id] = message.resp
      } else if (
        message.resp.type === 'modeling' &&
        pending.command.type === 'modeling_cmd_req' &&
        message.request_id
      ) {
        this.addCommandLog({
          type: CommandLogType.ReceiveReliable,
          data: message.resp,
          id: message?.request_id || '',
          cmd_type: pending?.command?.cmd?.type,
        })

        const modelingResponse = message.resp.data.modeling_response

        Object.values(this.subscriptions[modelingResponse.type] || {}).forEach(
          (callback) => callback(modelingResponse)
        )

        this.responseMap[message.request_id] = message.resp
      } else if (
        message.resp.type === 'modeling_batch' &&
        pending.command.type === 'modeling_cmd_batch_req'
      ) {
        const responses = message.resp.data.responses
        // Response maps are unordered. Deliver each acknowledged command in
        // request order, before the resolved promise's continuation runs.
        pending.command.requests.forEach(({ cmd, cmd_id }) => {
          const response = responses[cmd_id]
          if (!response || !('response' in response)) return
          this.addCommandLog({
            type: CommandLogType.ReceiveReliable,
            data: {
              type: 'modeling',
              data: {
                modeling_response: response.response,
              },
            },
            id: cmd_id,
            cmd_type: cmd.type,
          })

          if (response.response.type === cmd.type) {
            Object.values(
              this.subscriptions[response.response.type] || {}
            ).forEach((callback) => callback(response.response))
          }
          this.responseMap[cmd_id] = {
            type: 'modeling',
            data: {
              modeling_response: response.response,
            },
          }
        })
      }
    }
    this.responseDecoder = new ModelingResponseDecoder(
      handleMessage,
      (error) => {
        exportDecompressionFailed = true
        console.error('Failed to decompress modeling response', error)
        this.tearDown({
          route: 'backend-shutdown',
          initiatedBy: 'api',
          reason: 'Invalid compressed modeling response',
        })
      }
    )
    return this.responseDecoder.handleMessage
  }

  subscribeTo<T extends ModelTypes>({
    event,
    callback,
  }: Subscription<T>): () => void {
    const localUnsubscribeId = uuidv4()
    if (!this.subscriptions[event]) {
      this.subscriptions[event] = {}
    }
    this.subscriptions[event][localUnsubscribeId] = callback

    return () => this.unSubscribeTo(event, localUnsubscribeId)
  }
  private unSubscribeTo(event: ModelTypes, id: string) {
    delete this.subscriptions[event][id]
  }

  subscribeToUnreliable<T extends UnreliableResponses['type']>({
    event,
    callback,
  }: UnreliableSubscription<T>): () => void {
    const localUnsubscribeId = uuidv4()
    if (!this.unreliableSubscriptions[event]) {
      this.unreliableSubscriptions[event] = {}
    }
    this.unreliableSubscriptions[event][localUnsubscribeId] = callback
    return () => this.unSubscribeToUnreliable(event, localUnsubscribeId)
  }

  private unSubscribeToUnreliable(
    event: UnreliableResponses['type'],
    id: string
  ) {
    delete this.unreliableSubscriptions[event][id]
  }

  async startFromWasm(token: string): Promise<void> {
    EngineDebugger.addLog({
      label: 'connectionManager',
      message: 'startFromWasm',
    })
    return await this.start({
      token,
      width: 256,
      height: 256,
      setStreamIsReady: () => {
        console.warn('This is a NO OP. Should not be called in web.')
      },
    })
  }

  addCommandLog(message: CommandLog) {
    this.commandLogs = [...this.commandLogs.slice(-500), message]
    for (const listener of this.commandLogListeners) listener()
  }

  /** A scene handoff waits for both modeling and viewport commands. */
  async drainPendingCommands() {
    await Promise.allSettled(
      Object.values(this.pendingCommands).map(({ promise }) => promise)
    )
  }

  clearSceneHistory() {
    this.clearCommandLogs()
    this.responseMap = {}
  }

  clearCommandLogs() {
    this.commandLogs = []
    for (const listener of this.commandLogListeners) listener()
  }

  readCommandLogs = () => this.commandLogs

  subscribeCommandLogs = (listener: () => void) => {
    this.commandLogListeners.add(listener)
    return () => this.commandLogListeners.delete(listener)
  }

  async handleResize({ width, height }: { width: number; height: number }) {
    if (this.geometryOnly) {
      // There is no video to resize, but the local renderer maps pointer
      // positions through these dimensions.
      if (!validateStreamDimensions({ width, height })) {
        this.streamDimensions = { width, height }
      }
      return
    }

    const connection = this.connection
    if (!connection) {
      console.warn('unable to resize, connection is not found')
      return
    }

    const invalidStreamDimensions = validateStreamDimensions({ width, height })
    if (invalidStreamDimensions) {
      return Promise.reject(invalidStreamDimensions)
    }

    // Make sure the connection is ready otherwise you are sending the events too early.
    await connection.deferredConnection?.promise
    // A resize belongs to the stream that requested it, not a replacement
    // connection created while its readiness was pending.
    if (this.connection !== connection) {
      return
    }

    if (
      this.streamDimensions.width === width &&
      this.streamDimensions.height === height
    )
      return

    const cmdId = uuidv4()
    const resizeCmd: EngineCommand = {
      type: 'modeling_cmd_req',
      cmd_id: cmdId,
      cmd: {
        type: 'reconfigure_stream',
        width,
        height,
        fps: 60, // This is required but it does next to nothing
      },
    }
    const previousDimensions = this.streamDimensions
    const dimensions = { width, height }
    // The viewport observer serializes resizes. Later reliable pointer commands
    // must use the viewport of the resize queued ahead of them, before its ACK.
    this.streamDimensions = dimensions
    try {
      await this.sendCommand(
        cmdId,
        { command: resizeCmd, idToRangeMap: {}, range: defaultSourceRange() },
        true
      )
    } catch (error) {
      if (
        this.connection === connection &&
        this.streamDimensions === dimensions
      ) {
        this.streamDimensions = previousDimensions
      }
      return Promise.reject(error)
    }
  }

  recordShutdownTrigger(options: ManagerTearDown) {
    if (this.shutdownReported) return false

    this.shutdownReported = true
    const connection = this.connection

    void reportClientError({
      code: ClientErrorCode.EngineTeardown,
      message: `Engine teardown called: ${options.route}.`,
      extra: {
        source: 'ConnectionManager',
        shutdownRoute: options.route,
        initiatedBy: options.initiatedBy,
        sourceTime: new Date().toISOString(),
        monotonicElapsedMs: Math.max(
          0,
          performance.now() - this.connectionStartedAt
        ),
        pendingCommandCount: Object.keys(this.pendingCommands).length,
        hasConnection: Boolean(connection),
        connectionId: connection?.id ?? null,
        modelingApiCallId: connection?.apiCallId ?? null,
        websocketCloseCode: options.code ?? null,
        websocketCloseReason: options.reason ?? null,
        reconnectRequested: options.reconnectRequested ?? false,
        connectionConnected: connection?.connected ?? false,
        websocketReadyState: connection?.websocket?.readyState ?? null,
        peerConnectionState:
          connection?.peerConnection?.connectionState ?? null,
        iceConnectionState:
          connection?.peerConnection?.iceConnectionState ?? null,
        dataChannelReadyState:
          connection?.unreliableDataChannel?.readyState ?? null,
      },
    })

    return true
  }

  tearDown(options: ManagerTearDown) {
    this.responseDecoder?.dispose()
    this.responseDecoder = undefined
    const connection = this.connection
    const isFirstShutdownTrigger = this.recordShutdownTrigger(options)

    EngineDebugger.addLog({
      label: 'connectionManager',
      message: `invoked tearDown()`,
      metadata: {
        options,
        route: options.route,
        initiatedBy: options.initiatedBy,
        isFirstShutdownTrigger,
        started: !!this.started,
        connection: !!connection,
      },
    })

    if (!this.started) {
      EngineDebugger.addLog({
        label: 'connectionManager',
        message:
          'you called tearDown without ever calling start(), exiting early.',
      })
    }

    if (!this.connection) {
      EngineDebugger.addLog({
        label: 'connectionManager',
        message: 'unable to tear down this.connection, connection is missing',
      })
    }

    if (options.connectionError) {
      this.lastConnectionError = options.connectionError
    }

    // It was torn down from a websocket close.
    if (
      options.route === 'websocket-closed' ||
      options.route === 'backend-shutdown'
    ) {
      this.dispatchEvent(
        new CustomEvent<EngineDisconnectEventDetail>(
          EngineConnectionManagerEvents.WebsocketClosed,
          {
            detail: {
              code: options.code,
              connectionError: options.connectionError,
              reconnectRequested: options.reconnectRequested ?? false,
            },
          }
        )
      )
    } else if (options.route === 'peer-connection-closed') {
      this.dispatchEvent(
        new CustomEvent(EngineConnectionManagerEvents.peerConnectionClosed, {})
      )
    } else if (options.route === 'peer-connection-disconnected') {
      this.dispatchEvent(
        new CustomEvent(
          EngineConnectionManagerEvents.peerConnectionDisconnected,
          {}
        )
      )
    } else if (options.route === 'peer-connection-failed') {
      this.dispatchEvent(
        new CustomEvent(EngineConnectionManagerEvents.peerConnectionFailed, {})
      )
    } else if (options.route === 'data-channel-closed') {
      this.dispatchEvent(
        new CustomEvent(EngineConnectionManagerEvents.dataChannelClose, {})
      )
    }

    if (this.connection) {
      this.connection.deferredConnection?.reject(
        'tearingDown connectionManager deferred connection'
      )
      this.connection.deferredMediaStreamAndWebrtcStatsCollector?.reject(
        'tearingDown connectionManager media stream and web rtc'
      )
      this.connection.deferredPeerConnection?.reject(
        'tearingDown connectionManager peer connection'
      )
      this.connection.deferredSdpAnswer?.reject(
        'tearingDown connectionManager sdp answer'
      )
    }
    this.rejectAllPendingCommands()
    // Make sure to get all the deeply nested ones as well.
    this.removeAllEventListeners()
    this.connection?.disconnectAll()
    this.connection = undefined
    this.resetReconnectState()

    // It is possible all connections never even started, but we still want
    // to signal to the whole application we are "offline".
    this.dispatchEvent(
      new CustomEvent(EngineConnectionManagerEvents.Offline, {})
    )

    // Allow for restart!
    this.started = false
  }

  /**
   * When an instance of new Connection() invokes .send() the send can be dropped because the websocket
   * is not opened. When the engine connection manager's connection.send() drops the command it needs to reject it
   * within the engine connection manager. This will reject a specific pendingCommand which will prevent it from
   * hanging forever
   */
  rejectPendingCommand({
    cmdId,
    message = REJECTED_TOO_EARLY_WEBSOCKET_MESSAGE,
  }: {
    cmdId: string
    message?: string
  }) {
    if (this.pendingCommands[cmdId]) {
      const pendingCommand = this.pendingCommands[cmdId]
      pendingCommand.reject([
        {
          success: false,
          errors: [
            {
              error_code: 'connection_problem',
              message,
            },
          ],
        },
      ])
      delete this.pendingCommands[cmdId]
    }
  }

  rejectAllPendingCommands() {
    EngineDebugger.addLog({
      label: 'connectionManager',
      message: 'rejectAllPendingCommands',
    })
    for (const [cmdId, pending] of Object.entries(this.pendingCommands)) {
      pending.reject([
        {
          success: false,
          errors: [
            {
              error_code: 'connection_problem',
              message: `no connection to send on, connection manager called tearDown(). cmdId: ${cmdId}`,
            },
          ],
        },
      ])
      delete this.pendingCommands[cmdId]
    }
  }

  // VITEST ONLY
  offline() {
    EngineDebugger.addLog({
      label: 'connectionManager',
      message: 'offline, calling tearDown()',
    })
    this.tearDown({ route: 'window-offline', initiatedBy: 'client' })
  }

  online() {
    this.dispatchEvent(
      new CustomEvent(EngineConnectionManagerEvents.OnlineRequest, {})
    )
    EngineDebugger.addLog({
      label: 'connectionManager',
      message: 'online - OnlineRequest',
    })
  }

  // Only bound on the WASM side, no JS calls.
  async startNewSession() {
    this.responseMap = {}
    EngineDebugger.addLog({
      label: 'connectionManager',
      message: 'startNewSession - responseMap = {}',
    })
  }

  // This is only metadata overhead to keep track of all the event listeners which allows for easy
  // removal during cleanUp. It can help prevent multiple runtime initializations of events.
  trackListener(name: string, eventListenerTracked: IEventListenerTracked) {
    if (this.allEventListeners.has(name)) {
      console.warn(
        `You are trying to track something twice, good luck! you're crashing. ${name}`
      )
      return
    }

    this.allEventListeners.set(name, eventListenerTracked)
  }

  removeAllEventListeners() {
    // Could hard code all the possible event keys and see if each one is removed.
    const listenersToRemove = Array.from(this.allEventListeners)

    listenersToRemove.forEach(
      ([event, eventListenerTracked]: [string, IEventListenerTracked]) => {
        const type = eventListenerTracked.type

        if (type === 'connection') {
          if (!this.connection) {
            EngineDebugger.addLog({
              label: 'connectionManager',
              message:
                'removeAllEventListeners - connection event listener unable to be removed.',
            })
          }
          this.connection?.removeEventListener(
            eventListenerTracked.event,
            eventListenerTracked.callback
          )
        } else if (type === 'darkModeMatcher') {
          if (!darkModeMatcher) {
            EngineDebugger.addLog({
              label: 'connectionManager',
              message:
                'removeAllEventListeners - darkModeMatcher event listener unable to be removed.',
            })
          }
          darkModeMatcher?.removeEventListener(
            eventListenerTracked.event,
            eventListenerTracked.callback
          )
        } else if (type === 'peerConnection') {
          if (!this.connection?.peerConnection) {
            EngineDebugger.addLog({
              label: 'connectionManager',
              message:
                'removeAllEventListeners - peerConnection event listener unable to be removed.',
            })
          }
          this.connection?.peerConnection?.removeEventListener(
            eventListenerTracked.event,
            eventListenerTracked.callback
          )
        } else if (type === 'websocket') {
          if (!this.connection?.websocket) {
            EngineDebugger.addLog({
              label: 'connectionManager',
              message:
                'removeAllEventListeners - websocket event listener unable to be removed.',
            })
          }
          this.connection?.websocket?.removeEventListener(
            eventListenerTracked.event,
            eventListenerTracked.callback
          )
        } else {
          console.warn(`untracked listener type ${type}`)
        }
      }
    )

    // Remove all references to the event listeners they are already removed.
    this.allEventListeners = new Map()
    EngineDebugger.addLog({
      label: 'connectionManager',
      message: 'removeAllEventListeners',
      metadata: { id: this.id },
    })
  }

  /**
   * A way for outside systems to let us know if we're stale
   * and we should cancel all future commands before they're sent
   */
  private stale = false

  get executionIsStale(): boolean {
    return this.stale || this.localTransport?.executionIsStale === true
  }

  set executionIsStale(value: boolean) {
    this.stale = value
  }

  /**
   * A wrapper around the sendCommand where all inputs are JSON strings
   *
   * This one does not wait for a response.
   */
  fireModelingCommandFromWasm(
    id: string,
    rangeStr: string,
    commandStr: string,
    idToRangeStr: string,
    onResponse?: (bytes: Uint8Array) => Promise<void>
  ): undefined | Error {
    if (this.connection === undefined) {
      // wasm-bindgen's synchronous catch binding observes thrown exceptions.
      // eslint-disable-next-line suggest-no-throw/suggest-no-throw
      throw new DOMException('Modeling connection is closed', 'AbortError')
    }
    if (id === undefined) {
      return new Error('id is undefined')
    }
    if (rangeStr === undefined) {
      return new Error('rangeStr is undefined')
    }
    if (commandStr === undefined) {
      return new Error('commandStr is undefined')
    }

    const range: SourceRange = JSON.parse(rangeStr)
    const command: EngineCommand = JSON.parse(commandStr)
    const idToRangeMap: { [key: string]: SourceRange } =
      JSON.parse(idToRangeStr)

    // Current execution is stale, going to interrupt, a new execution will trigger
    // Used in conjunction with rejectAllModelingCommands
    if (this.executionIsStale) {
      // eslint-disable-next-line suggest-no-throw/suggest-no-throw -- propagate through the synchronous WASM binding
      throw staleExecutionError()
    }

    const connection = this.connection
    const importExecutions =
      command.type === 'modeling_cmd_req' && command.cmd.type === 'import_files'
        ? [...this.activeExecutions]
        : []
    // WASM continues immediately. Imports become eligible for a preview only
    // after the engine has added the geometry.
    this.sendCommand(id, { command, range, idToRangeMap, onResponse })
      .then(([response]) => {
        if (
          response?.success &&
          connection === this.connection &&
          importExecutions.some((execution) =>
            this.activeExecutions.has(execution)
          )
        ) {
          this.offerExecutionPreview(command)
        }
      })
      .catch((e) => {
        if (!isExecutionInterruption(e)) {
          reportRejection(e)
        }
      })
  }

  private offerExecutionPreview(command: PendingMessage['command']) {
    if (this.executionIsStale || this.activeExecutions.size === 0) return
    for (const target of this.previewTargets) {
      try {
        void target.executionBatchPreview?.(command).catch((error) => {
          console.warn('Execution preview unavailable', error)
        })
      } catch (error) {
        console.warn('Execution preview unavailable', error)
      }
    }
  }

  /**
   * A wrapper around the sendCommand where all inputs are JSON strings
   */
  async sendModelingCommandFromWasm(
    id: string,
    rangeStr: string,
    commandStr: string,
    idToRangeStr: string
  ): Promise<Uint8Array | undefined> {
    if (this.connection === undefined) {
      return Promise.reject(
        new DOMException('Modeling connection is closed', 'AbortError')
      )
    }
    if (id === undefined) {
      return Promise.reject(new Error('id is undefined'))
    }
    if (rangeStr === undefined) {
      return Promise.reject(new Error('rangeStr is undefined'))
    }
    if (commandStr === undefined) {
      return Promise.reject(new Error('commandStr is undefined'))
    }

    const range: SourceRange = JSON.parse(rangeStr)
    const command: PendingMessage['command'] = JSON.parse(commandStr)
    const idToRangeMap: { [key: string]: SourceRange } =
      JSON.parse(idToRangeStr)
    // Current execution is stale, going to interrupt, a new execution will trigger
    // Used in conjunction with rejectAllModelingCommands
    // Preserve execution boundaries so interruption can still restore rendering quality.
    if (!isExecutionBoundaryCommand(command) && this.executionIsStale) {
      return Promise.reject(staleExecutionError())
    }
    try {
      if (
        command.type === 'modeling_cmd_req' &&
        command.cmd.type === 'end_execution'
      ) {
        for (const target of this.previewTargets) target.endExecutionPreview?.()
      }
      const response = this.sendCommand(id, {
        command,
        range,
        idToRangeMap,
      })
      if (
        command.type === 'exec_kcl_project' &&
        this.pendingCommands[id]?.command === command
      ) {
        this.offerExecutionPreview(command)
      }
      const resp = await response
      if (
        command.type === 'modeling_cmd_batch_req' ||
        (command.type === 'modeling_cmd_req' &&
          !isExecutionBoundaryCommand(command) &&
          !command.cmd.type.includes('export'))
      ) {
        this.offerExecutionPreview(command)
      }
      return msgpackEncode(resp[0])
    } catch (e) {
      if (isExecutionInterruption(e)) {
        return Promise.reject(
          new DOMException(
            getResponseErrorMessage(e, 'Modeling execution interrupted'),
            'AbortError'
          )
        )
      }
      const error = isArray(e) && e.length > 0 ? e[0] : e
      console.warn(e)
      EngineDebugger.addLog({
        label: 'sendCommand',
        message: 'error',
        metadata: { e: JSON.stringify(error) },
      })
      return Promise.reject(JSON.stringify(error))
    }
  }

  /**
   * Wait for all modeling commands. Do not wait for scene commands.
   */
  waitForAllModelingCommands() {
    const modelingPendingCommands = Object.values(this.pendingCommands).filter(
      (pending) => !pending.isSceneCommand
    )
    return Promise.all(
      modelingPendingCommands.map((pending) => pending.promise)
    )
  }

  rejectAllModelingCommands() {
    // WASM also waits on preview exports, even though they're scene commands.
    const interrupted = Object.entries(this.pendingCommands).filter(
      ([, pending]) =>
        !pending.isSceneCommand || pending.command.type === 'preview_export'
    )
    EngineDebugger.addLog({
      label: 'connectionManager',
      message: 'interrupting stale modeling execution',
      metadata: { pendingCommandCount: interrupted.length },
    })

    for (const [cmdId, pending] of interrupted) {
      pending.reject(staleExecutionError())
      delete this.pendingCommands[cmdId]
    }
  }

  async setPlaneHidden(id: string, hidden: boolean) {
    if (this.connection === undefined) {
      console.warn('setPlaneHidden - this.connection is undefined')
      EngineDebugger.addLog({
        label: 'setPlaneHidden',
        message:
          'connectionManager, you are too early to set the planes hidden.',
      })
      return
    }

    return await this.sendSceneCommand({
      type: 'modeling_cmd_req',
      cmd_id: uuidv4(),
      cmd: {
        type: 'object_visible',
        object_id: id,
        hidden: hidden,
      },
    })
  }

  /** Return hidden flags for objects that still exist in the engine scene. */
  async getObjectsHidden(objectIds: string[]): Promise<Map<string, boolean>> {
    const flags = new Map<string, boolean>()
    if (!objectIds.length) return flags
    const response = await this.sendSceneCommand({
      type: 'modeling_cmd_req',
      cmd_id: uuidv4(),
      cmd: { type: 'object_is_hidden', object_ids: objectIds },
    })
    const result = getModelingData(
      response,
      'object_is_hidden',
      'Could not read object visibility.'
    )
    if (result.type === 'error') return Promise.reject(result.error)
    const hidden = result.data?.hidden
    if (!isArray(hidden) || hidden.length !== objectIds.length)
      return Promise.reject(new Error('Incomplete object visibility response.'))
    for (const [index, id] of objectIds.entries()) {
      const state = hidden[index]
      // A deleted pattern copy can remain in the named view's visibility map.
      if (state === 'no_such_object') continue
      if (state !== 'hidden' && state !== 'visible')
        return Promise.reject(new Error(`Unknown visibility for object ${id}.`))
      flags.set(id, state === 'hidden')
    }
    return flags
  }

  /**
   * Hides the engine objects whose flag is true, shows the ones whose flag is
   * false, and sends them as one request.
   */
  async setObjectsHidden(hiddenByObjectId: ReadonlyMap<string, boolean>) {
    if (hiddenByObjectId.size === 0) {
      return
    }

    const requests: ModelingCmdReq[] = [...hiddenByObjectId].map(
      ([objectId, hidden]) => ({
        cmd_id: uuidv4(),
        cmd: {
          type: 'object_visible',
          object_id: objectId,
          hidden,
        },
      })
    )

    const response = await this.sendSceneCommand({
      type: 'modeling_cmd_batch_req',
      batch_id: uuidv4(),
      requests,
      responses: true,
    })
    const acknowledgement = isArray(response) ? response[0] : response
    const results =
      acknowledgement &&
      isModelingBatchResponse(acknowledgement) &&
      acknowledgement.success
        ? acknowledgement.resp.data.responses
        : undefined
    for (const request of requests) {
      const result = results?.[request.cmd_id]
      if (
        !result ||
        !('response' in result) ||
        result.response.type !== 'object_visible'
      ) {
        return Promise.reject(
          new Error(
            getResponseErrorMessage(
              result && 'errors' in result ? [result] : response,
              'Object visibility command was not acknowledged'
            )
          )
        )
      }
    }
  }
}
