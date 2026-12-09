import { base64ToBytes } from '@src/lib/base64'
import type { KclViewControlHost } from '@src/lib/kcl/modeling/KclViewControls'
import { engineStreamZoomToFit, uuidv4 } from '@src/lib/utils'
import { resetCameraPosition } from '@src/lib/resetCameraPosition'
import { createKclSceneSelection } from '@src/lib/kcl/scene/sceneSelection'
import type { SceneSelectionController } from '@src/lib/kcl/scene/selection'
import { computed, effect, type ReadonlySignal } from '@preact/signals-core'
import {
  getLocalSceneMeasurementState,
  type LocalSceneMeasurementState,
} from '@src/registry/extensions/engineScene/localSceneMeasurements'
import type { CameraViewState } from '@kittycad/lib'
import {
  captureViewportScreenshot,
  PROJECT_THUMBNAIL_SIZE,
} from '@src/lib/screenshot'
import type { KclVersion } from '@rust/kcl-lib/bindings/KclVersion'
import type { LocalRendererHost } from '@src/clientSideScene/localRenderer/host'
import { SceneInfra } from '@src/clientSideScene/sceneInfra'
import { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import {
  EngineConnectionEvents,
  EngineConnectionManagerEvents,
  getDimensions,
} from '@src/lib/engineConnection/utils'
import {
  createKclRuntime,
  type KclRuntime,
} from '@src/lib/kcl/execution/runtime'
import type { ScenePresentationPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import {
  createSceneElement,
  createSceneViewport,
  type SceneViewport,
} from '@src/lib/kcl/scene/scenePresentation'
import {
  connectScene,
  type SceneConnection,
  type ScenePresentation,
} from '@src/lib/kcl/scene/connection'
import type { SceneExecutionSettings } from '@src/lib/kcl/scene/executionSettings'
import { isErr, reportRejection } from '@src/lib/trap'
import { isRecord } from '@src/lib/utils'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import { SceneDisconnected } from '@src/lib/kcl/scene/recovery'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'

/**
 * Resources created by `openKclScene` for one connection attempt. `KclSession`
 * attaches `element`, runs `runtime`, and eventually calls `dispose`. The
 * presentation is fixed at creation; a local presentation also supplies a GLB host.
 */
export interface KclSceneResource {
  readonly sceneInfra?: SceneInfra
  readonly localTransport?: {
    readonly disconnected: ReadonlySignal<boolean>
    disconnectIfReady: () => void
    wake: () => Promise<boolean>
    onModelRestored: (callback: () => Promise<void>) => () => void
  }
  readonly machineInput?: {
    manager: ConnectionManager
    handoffPicking: ReturnType<typeof createKclSceneSelection>['handoff']
  }

  readonly element: HTMLElement
  readonly runtime: KclRuntime
  readonly presentation: ScenePresentation
  readonly localHost: LocalRendererHost | undefined
  readonly localMeasurement?: ReadonlySignal<
    LocalSceneMeasurementState | undefined
  >
  readonly viewControls?: KclViewControlHost
  readonly selection: SceneSelectionController
  readonly commands: Pick<
    ConnectionManager,
    'sendSceneCommand' | 'pendingCommands'
  >
  captureScreenshot: () => string
  readonly preferences: ScenePresentationPreferences
  snapshotCamera: () => CameraViewState
  restoreCamera: (view: CameraViewState) => Promise<void>
  resize: (size: { width: number; height: number }) => Promise<void>
  /** Apply the legacy initial-camera reset; `KclSession` requests it once per streamed connection. */
  frameModel: () => Promise<void>
  /** Compare the manager's live connection with the one this resource opened. */
  isConnected: () => boolean
  /** Retry video playback when `KclScene` reattaches this resource's DOM. */
  resume: () => void
  /** Apply changed camera/appearance values; execution declarations and local React props have separate consumers. */
  applySettings: () => Promise<void>
  dispose: () => Promise<void>
}

/** Build the connection, native runtime, and `SceneInfra`; return an `Error` and dispose partial startup resources on failure. */
export async function openKclScene({
  wasm,
  settings,
  preferences,
  nativeSettings,
  token,
  getToken = () => token,
  size,
  presentation,
  signal,
  onDisconnect,
  kclVersion,
}: {
  wasm: Promise<ModuleType>
  settings: SettingsRegistryService
  preferences: ScenePresentationPreferences
  nativeSettings: SceneExecutionSettings
  kclVersion?: KclVersion
  token: string | undefined
  getToken?: () => string | undefined
  size: { width: number; height: number }
  presentation: ScenePresentation
  signal: AbortSignal
  onDisconnect: (error: Error) => void
}): Promise<KclSceneResource | Error> {
  const manager = new ConnectionManager({ settingsActor: settings.actor })
  let connection: SceneConnection | undefined
  let dimensions = getDimensions(size.width, size.height)
  let removeLocalReconnect: (() => void) | undefined
  let runtime: KclRuntime | undefined
  let infra: SceneInfra | undefined
  let viewport: SceneViewport | undefined
  let connectionWatch: ReturnType<typeof watchConnection> | undefined
  let picking: ReturnType<typeof createKclSceneSelection> | undefined
  let stopUnits: (() => void) | undefined
  let disposed = false
  let disposing: Promise<void> | undefined
  const element = createSceneElement()
  // Startup assigns each resource as it is acquired. This also disposes a
  // partially opened scene, while concurrent callers await the same cleanup.
  const dispose = () => {
    if (disposing) return disposing
    disposed = true
    connectionWatch?.dispose()
    removeLocalReconnect?.()
    stopUnits?.()
    disposing = (async () => {
      try {
        // Machine retirement can still exit a sketch, move its camera, and send
        // engine commands. Keep those borrowed resources alive until the runtime
        // has retired its editing owner and drained pending native work.
        await runtime?.dispose()
      } finally {
        picking?.dispose()
        viewport?.dispose()
        infra?.localRenderer?.dispose()
        if (infra) infra.localRenderer = null
        infra?.dispose()
        connection?.dispose()
        if (manager.started)
          manager.tearDown({ route: 'service-disposed', initiatedBy: 'client' })
        element.remove()
      }
    })()
    return disposing
  }

  const openTransport = async () => {
    const opened = await connectScene({
      manager,
      token: getToken() ?? '',
      size: dimensions,
      presentation,
      signal,
      kclVersion,
      timeoutMs: 30_000,
    })
    if (isErr(opened)) return opened
    if (disposed || signal.aborted) {
      opened.dispose()
      return new Error('The KCL scene closed')
    }
    connection = opened
    connectionWatch = watchConnection(
      manager,
      () => disposed || signal.aborted,
      (error) => {
        if (!manager.localSceneDisconnected.peek()) onDisconnect(error)
      }
    )
    return opened
  }

  try {
    const connected = await openTransport()
    if (isErr(connected)) {
      await dispose()
      return new SceneDisconnected(
        connected.message,
        !manager.lastConnectionError?.terminal
      )
    }
    runtime = await createKclRuntime(wasm, manager, () =>
      nativeSettings.configuration.peek()
    )
    if (signal.aborted) {
      await dispose()
      return new Error('The KCL scene closed')
    }
    infra = new SceneInfra(manager, wasm, () => settings.current.peek())
    const sceneInfra = infra
    const model = runtime
    // `SceneInfra.baseUnit` controls client-side coordinate conversion even
    // without a local model renderer. Unit changes do not replay camera preferences.
    stopUnits = effect(() => {
      sceneInfra.baseUnit = preferences.defaultUnit.value
    })
    const selectionBinding = createKclSceneSelection(manager, sceneInfra, model)
    picking = selectionBinding
    const view = createSceneViewport(
      {
        element,
        connection: presentation === 'streamed' ? connected : undefined,
        manager,
        sceneInfra,
        model,
        settings,
        selection: selectionBinding.selection,
      },
      presentation,
      preferences,
      () => disposed || signal.aborted
    )
    if (isErr(view)) {
      await dispose()
      return view
    }
    viewport = view
    const localMeasurement = view.localHost
      ? getLocalSceneMeasurementState(model.events)
      : undefined
    let restoredModel: (() => Promise<void>) | undefined
    if (presentation === 'local') {
      removeLocalReconnect = manager.setLocalSceneReconnect(
        async (forExecution) => {
          const opened = await openTransport()
          if (isErr(opened)) return false
          try {
            if (!forExecution) {
              await model.restoreEngineModel()
              if (!disposed) await restoredModel?.()
            }
            if (connectionWatch?.isConnected()) return true
          } catch (error) {
            reportRejection(error)
          }
          connectionWatch?.dispose()
          connectionWatch = undefined
          opened.dispose()
          if (connection === opened) connection = undefined
          return false
        }
      )
    }
    sceneInfra.animate()
    return {
      element,
      sceneInfra,
      machineInput: { manager, handoffPicking: selectionBinding.handoff },
      runtime,
      presentation,
      localHost: view.localHost,
      localMeasurement,
      localTransport:
        presentation === 'local'
          ? {
              disconnected: manager.localSceneDisconnected,
              disconnectIfReady: () => {
                const measurements = localMeasurement?.peek()
                if (
                  disposed ||
                  manager.localSceneDisconnected.peek() ||
                  model.executing.peek() ||
                  (!model.failed.peek() &&
                    (!sceneInfra.localRenderer?.hasCompleteSketchFrames() ||
                      measurements?.status !== 'ready' ||
                      measurements.generation !==
                        model.state.peek().engineSceneGeneration))
                )
                  return
                manager.disconnectLocalSceneIfIdle()
                if (!manager.localSceneDisconnected.peek()) return
                connectionWatch?.dispose()
                connectionWatch = undefined
                connection?.dispose()
                connection = undefined
              },
              wake: () => manager.ensureEngineModel(true),
              onModelRestored: (callback) => {
                restoredModel = callback
                return () => {
                  if (restoredModel === callback) restoredModel = undefined
                }
              },
            }
          : undefined,
      selection: selectionBinding.selection,
      commands: {
        sendSceneCommand:
          presentation === 'local'
            ? manager.sendSceneCommand.bind(manager)
            : connected.send,
        get pendingCommands() {
          return manager.pendingCommands
        },
      },
      captureScreenshot: () =>
        disposed
          ? ''
          : captureViewportScreenshot({
              canvas: sceneInfra.renderer.domElement,
              video: view.video,
              localRenderer: sceneInfra.localRenderer,
            }),
      preferences,
      viewControls: {
        id: uuidv4(),
        sceneInfra,
        theme: computed(() => preferences.appearance.value.theme),
        gizmoType: computed(
          () => settings.current.value.modeling.gizmoType.currentSignal.value
        ),
        toggleGizmo: () =>
          settings.send({
            type: 'set.modeling.gizmoType',
            data: {
              level: 'user',
              value:
                settings.current.peek().modeling.gizmoType.current === 'axis'
                  ? 'cube'
                  : 'axis',
            },
          }),
        reset: () =>
          resetCameraPosition({ sceneInfra, settingsActor: settings.actor }),
      },
      snapshotCamera: () => sceneInfra.camControls.snapshotCameraView(),
      restoreCamera: (cameraView) => {
        // A restored camera replaces initial framing, even if the local GLB
        // finishes loading after the camera has already been restored.
        view.localHost?.claimInitialCameraFrame?.()
        return sceneInfra.camControls.setCameraView(cameraView)
      },
      resize: (nextSize) => {
        if (nextSize.width >= 4 && nextSize.height >= 4)
          dimensions = getDimensions(nextSize.width, nextSize.height)
        return view.resize(nextSize)
      },
      applySettings: view.applySettings,
      frameModel: view.frameModel,
      isConnected: () => connectionWatch?.isConnected() === true,
      resume: view.resume,
      dispose,
    }
  } catch (cause) {
    await dispose()
    return isErr(cause)
      ? cause
      : new Error('Unable to open the KCL scene', { cause })
  }
}

export async function captureDetachedKclThumbnail({
  settings,
  token,
  wasm,
  signal,
  kclVersion,
  src,
  files,
}: {
  settings: SettingsRegistryService
  token: string
  wasm: Promise<ModuleType>
  signal: AbortSignal
  kclVersion: KclVersion
  src: string
  files: ReadonlyMap<string, Uint8Array>
}): Promise<Uint8Array | undefined> {
  const manager = new ConnectionManager({ settingsActor: settings.actor })
  const scene = await connectScene({
    manager,
    token,
    size: PROJECT_THUMBNAIL_SIZE,
    presentation: 'streamed',
    receiveVideo: false,
    signal,
    timeoutMs: 30_000,
    kclVersion,
  })
  if (isErr(scene)) {
    if (!signal.aborted) return Promise.reject(scene)
    return
  }
  let runtime: KclRuntime | undefined
  try {
    runtime = await createKclRuntime(wasm, manager, () =>
      jsAppSettings(settings.current.peek())
    )
    if (signal.aborted) return
    await runtime.execute({ src, files })
    if (signal.aborted) return
    await engineStreamZoomToFit({
      engineCommandManager: { sendSceneCommand: scene.send },
      padding: 0.1,
    })
    if (signal.aborted) return
    const snapshot = await manager.takeSceneSnapshot(scene.send)
    if (!signal.aborted && snapshot !== null) return base64ToBytes(snapshot)
  } finally {
    try {
      await runtime?.dispose()
    } finally {
      scene.dispose()
    }
  }
}

/** Subscribe to the captured connection; neither health checks nor listener removal should switch to a replacement on the manager. */
function watchConnection(
  manager: ConnectionManager,
  isClosed: () => boolean,
  onDisconnect: (error: Error) => void
) {
  const ownedConnection = manager.connection
  const disconnect = (event: Event) => {
    const detail: unknown =
      event instanceof CustomEvent ? event.detail : undefined
    const close = isRecord(detail) ? detail : {}
    if (!isClosed())
      onDisconnect(
        new SceneDisconnected(
          `Engine disconnected: ${event.type}`,
          !manager.lastConnectionError?.terminal,
          {
            eventType: event.type,
            websocketCloseCode: close.code,
            reconnectRequested: close.reconnectRequested === true,
            connectionId: ownedConnection?.id,
            modelingApiCallId: ownedConnection?.apiCallId,
            pendingCommandCount: Object.keys(manager.pendingCommands).length,
            websocketBufferedAmount: ownedConnection?.websocket?.bufferedAmount,
            connectionConnected: ownedConnection?.connected,
            peerConnectionState:
              ownedConnection?.peerConnection?.connectionState,
            iceConnectionState:
              ownedConnection?.peerConnection?.iceConnectionState,
            dataChannelReadyState:
              ownedConnection?.unreliableDataChannel?.readyState,
            connectionError: manager.lastConnectionError,
          }
        )
      )
  }
  const events = [
    EngineConnectionManagerEvents.WebsocketClosed,
    EngineConnectionManagerEvents.peerConnectionClosed,
    EngineConnectionManagerEvents.peerConnectionDisconnected,
    EngineConnectionManagerEvents.peerConnectionFailed,
    EngineConnectionManagerEvents.dataChannelClose,
  ]
  for (const event of events) manager.addEventListener(event, disconnect)
  ownedConnection?.addEventListener(EngineConnectionEvents.Closed, disconnect)
  return {
    isConnected: () =>
      !isClosed() && manager.isReady && manager.connection === ownedConnection,
    dispose: () => {
      for (const event of events) manager.removeEventListener(event, disconnect)
      ownedConnection?.removeEventListener(
        EngineConnectionEvents.Closed,
        disconnect
      )
    },
  }
}

export interface KclGeometryResource {
  readonly presentation: 'geometry-only'
  readonly runtime: KclRuntime
  readonly isConnected: () => boolean
  readonly dispose: () => Promise<void>
}

/** Open the native execution resources used by Modeling without allocating a viewport. */
export async function openKclGeometryExecution({
  wasm,
  settings,
  nativeSettings,
  token,
  size,
  signal,
  onDisconnect,
  kclVersion,
}: {
  wasm: Promise<ModuleType>
  settings: SettingsRegistryService
  nativeSettings: SceneExecutionSettings
  token: string | undefined
  size: { width: number; height: number }
  signal: AbortSignal
  onDisconnect: (error: Error) => void
  kclVersion?: KclVersion
}): Promise<KclGeometryResource | Error> {
  const manager = new ConnectionManager({ settingsActor: settings.actor })
  const connection = await connectScene({
    manager,
    token: token ?? '',
    size,
    presentation: 'local',
    signal,
    kclVersion,
    timeoutMs: 30_000,
  })
  if (isErr(connection)) {
    return new SceneDisconnected(
      connection.message,
      !!token && !manager.lastConnectionError?.terminal
    )
  }
  let runtime: KclRuntime | undefined
  let disposing: Promise<void> | undefined
  const watch = watchConnection(
    manager,
    () => signal.aborted || disposing !== undefined,
    onDisconnect
  )
  const dispose = () => {
    if (disposing) return disposing
    watch.dispose()
    disposing = (async () => {
      try {
        await runtime?.dispose()
      } finally {
        connection.dispose()
      }
    })()
    return disposing
  }
  try {
    runtime = await createKclRuntime(wasm, manager, () =>
      nativeSettings.configuration.peek()
    )
    if (signal.aborted || !watch.isConnected()) {
      await dispose()
      return new SceneDisconnected(
        'The geometry connection closed while opening'
      )
    }
    return {
      presentation: 'geometry-only',
      runtime,
      isConnected: watch.isConnected,
      dispose,
    }
  } catch (cause) {
    await dispose()
    return isErr(cause)
      ? cause
      : new Error('Unable to start KCL geometry execution', { cause })
  }
}

export type OpenKclScene<T = KclSceneResource> = (
  size: { width: number; height: number },
  signal: AbortSignal,
  onDisconnect: (error: Error) => void
) => Promise<T | Error>

/** Machine hosts require the scene's native command and interaction dependencies. */
export type MachineSceneResource = KclSceneResource &
  Required<Pick<KclSceneResource, 'sceneInfra' | 'machineInput'>>
export function hasMachineInput(
  scene: KclSceneResource
): scene is MachineSceneResource {
  return !!scene.sceneInfra && !!scene.machineInput
}
