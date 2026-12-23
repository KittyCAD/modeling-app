import type { Executor } from '@src/lib/executors/registry/contract'
import {
  localView,
  type LocalExecutions,
} from '@src/lib/kcl/scene/localExecution'
import { DEFAULT_DEFAULT_LENGTH_UNIT } from '@src/lib/constants'
import { CommandLogType } from '@src/lang/std/commandLog'
import { SceneExecutionEvents } from '@src/lib/kcl/scene/execution'
import { base64ToBytes } from '@src/lib/base64'
import type { KclViewControlHost } from '@src/lib/kcl/modeling/KclViewControls'
import { engineStreamZoomToFit, uuidv4 } from '@src/lib/utils'
import { resetCameraPosition } from '@src/lib/resetCameraPosition'
import { createKclSceneSelection } from '@src/lib/kcl/scene/sceneSelection'
import type { SceneSelectionController } from '@src/lib/kcl/scene/selection'
import { computed, effect } from '@preact/signals-core'
import type { CameraViewState } from '@kittycad/lib'
import {
  captureViewportScreenshot,
  PROJECT_THUMBNAIL_SIZE,
} from '@src/lib/screenshot'
import type { KclVersion } from '@rust/kcl-lib/bindings/KclVersion'
import type { LocalRendererHost } from '@src/clientSideScene/localRenderer/host'
import { SceneInfra } from '@src/clientSideScene/sceneInfra'
import {
  ConnectionManager,
  type ConnectionSystemDeps,
} from '@src/lib/engineConnection/connectionManager'
import {
  EngineConnectionEvents,
  EngineConnectionManagerEvents,
  getDimensions,
} from '@src/lib/engineConnection/utils'
import {
  captureNativeReplay,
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
import type { KclSession } from '@src/lib/kcl/modeling/session'
import type { KclSourceSnapshot } from '@src/lib/kcl/execution/sources'
import { isErr } from '@src/lib/trap'
import { KCLError } from '@src/lang/errors'
import { isRecord } from '@src/lib/utils'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import { SceneDisconnected } from '@src/lib/kcl/scene/recovery'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import type {
  ConnectionDisposition,
  SceneConnectionPolicy,
  SceneTransportLease,
} from '@src/lib/kcl/scene/connectionHandoff'

/**
 * Resources created by `openKclScene` for one connection attempt. `KclSession`
 * attaches `element`, runs `runtime`, and eventually calls `dispose`. The
 * presentation is fixed at creation; a local presentation also supplies a GLB host.
 */
export interface KclSceneResource {
  readonly sceneInfra?: SceneInfra
  readonly machineInput?: {
    manager: ConnectionManager
    isDraft?: () => boolean
    rejoin?: () => Promise<void> | undefined
    handoffPicking: ReturnType<typeof createKclSceneSelection>['handoff']
  }

  readonly element: HTMLElement
  readonly runtime: KclRuntime
  readonly presentation: ScenePresentation
  readonly localHost: LocalRendererHost | undefined
  readonly viewControls?: KclViewControlHost
  readonly selection: SceneSelectionController
  readonly commands: Pick<
    ConnectionManager,
    'sendSceneCommand' | 'pendingCommands'
  >
  snapshotForThumbnail?: () => Promise<string | null>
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
  dispose: (disposition?: ConnectionDisposition) => Promise<void>
}

/** Build the connection, native runtime, and `SceneInfra`; return an `Error` and dispose partial startup resources on failure. */
export async function openKclScene({
  wasm,
  settings,
  preferences,
  nativeSettings,
  token,
  size,
  presentation,
  signal,
  onDisconnect,
  kclVersion,
  linked,
  connectionPolicy,
  forceNative = false,
  devGeometryPort,
  stageNative,
}: {
  wasm: Promise<ModuleType>
  settings: SettingsRegistryService
  preferences: ScenePresentationPreferences
  nativeSettings: SceneExecutionSettings
  kclVersion?: KclVersion
  token: string | undefined
  size: { width: number; height: number }
  presentation: ScenePresentation
  signal: AbortSignal
  onDisconnect: (error: Error) => void
  linked?: {
    executor: Executor
    localExecutions: LocalExecutions
    replaceScene: () => void
  }
  connectionPolicy?: SceneConnectionPolicy
  forceNative?: boolean
  devGeometryPort?: number
  stageNative?: (
    sources: KclSourceSnapshot,
    request: AbortSignal,
    eligible: () => boolean,
    prepare: Parameters<KclSession['stageNativeScene']>[2]
  ) => ReturnType<KclSession['stageNativeScene']>
}): Promise<KclSceneResource | Error> {
  let lease: SceneTransportLease | undefined
  let runtime: KclRuntime | undefined
  let infra: SceneInfra | undefined
  let viewport: SceneViewport | undefined
  let connectionWatch: ReturnType<typeof watchConnection> | undefined
  let picking: ReturnType<typeof createKclSceneSelection> | undefined
  let stopUnits: (() => void) | undefined
  const logLifetime = new AbortController()
  let disposed = false
  let disposing: Promise<void> | undefined
  const element = createSceneElement()
  // Startup assigns each resource as it is acquired. This also disposes a
  // partially opened scene, while concurrent callers await the same cleanup.
  const dispose = (disposition: ConnectionDisposition = 'drop') => {
    if (disposing) return disposing
    disposed = true
    logLifetime.abort()
    connectionWatch?.dispose()
    stopUnits?.()
    const cleanup = (async () => {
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
        element.remove()
      }
    })()
    disposing = lease?.release(cleanup, disposition) ?? cleanup
    return disposing
  }

  try {
    const isolatedLocalField =
      import.meta.env.DEV &&
      import.meta.env.VITE_ZOO_IMPLICIT_FIELD === '1' &&
      presentation === 'local'
    const open = async (
      lifetime: AbortSignal
    ): Promise<SceneTransportLease | Error> => {
      const manager = new ConnectionManager({
        settingsActor: settings.actor,
        allowImplicitField: isolatedLocalField && !forceNative,
        devGeometryPort,
      })
      const connection = await connectScene({
        manager,
        token: token ?? '',
        size: getDimensions(size.width, size.height),
        presentation,
        signal: lifetime,
        kclVersion,
        timeoutMs: 30_000,
      })
      if (isErr(connection)) {
        if (manager.started)
          manager.tearDown({ route: 'service-disposed', initiatedBy: 'client' })
        return new SceneDisconnected(
          connection.message,
          !manager.lastConnectionError?.terminal
        )
      }
      return {
        manager,
        connection,
        release: (cleanup) =>
          cleanup.finally(() => {
            connection.dispose()
            if (manager.started)
              manager.tearDown({
                route: 'service-disposed',
                initiatedBy: 'client',
              })
          }),
      }
    }
    const acquireTransport = (lifetime: AbortSignal) =>
      connectionPolicy && !isolatedLocalField
        ? connectionPolicy.acquire({
            signal: lifetime,
            owner:
              linked && presentation === 'local' && !isolatedLocalField
                ? 'executor'
                : 'presentation',
            token,
            kclVersion,
            presentation,
            open,
          })
        : open(lifetime)
    const openModel = async (transport: SceneTransportLease | Error) => {
      if (isErr(transport)) return transport
      try {
        const runtime = await createKclRuntime(wasm, transport.manager, () =>
          nativeSettings.configuration.peek()
        )
        return { ...transport, runtime }
      } catch (error) {
        await transport.release(Promise.resolve(), 'drop')
        return isErr(error)
          ? error
          : new Error('Failed to create local KCL runtime', { cause: error })
      }
    }
    const local =
      linked && presentation === 'local' && !isolatedLocalField
        ? await linked.localExecutions(
            linked.executor,
            await wasm,
            kclVersion,
            token,
            async (lifetime) => openModel(await acquireTransport(lifetime)),
            signal,
            () => nativeSettings.executeRevision.peek()
          )
        : undefined
    if (isErr(local)) return local
    const transport = local
      ? local.shared.model
      : await acquireTransport(signal)
    if (isErr(transport)) {
      await dispose()
      return transport
    }
    const manager = local
      ? new ConnectionManager({ settingsActor: settings.actor })
      : transport.manager
    const connected = local
      ? {
          ...transport.connection,
          send: manager.sendSceneCommand.bind(manager),
          resize: manager.handleResize.bind(manager),
        }
      : transport.connection
    lease = local
      ? {
          ...transport,
          release: (cleanup, disposition) =>
            cleanup.finally(() => local.release(disposition)),
        }
      : transport
    if (signal.aborted) {
      await dispose()
      return new Error('The KCL scene closed')
    }
    connectionWatch = watchConnection(
      transport.manager,
      () => disposed || signal.aborted,
      onDisconnect
    )
    const area = local
      ? localView(
          local.shared,
          manager,
          async (lifetime) => {
            const draft = await openModel(await open(lifetime))
            if (isErr(draft)) return draft
            const watch = watchConnection(
              draft.manager,
              () => disposed || signal.aborted,
              onDisconnect
            )
            return {
              ...draft,
              release: (cleanup, disposition) => {
                watch.dispose()
                return draft.release(cleanup, disposition)
              },
            }
          },
          signal,
          linked && (() => linked.executor.editor.contents.peek()),
          linked?.replaceScene
        )
      : undefined
    runtime =
      area?.runtime ??
      (await createKclRuntime(
        wasm,
        manager,
        () => nativeSettings.configuration.peek(),
        () => infra?.localRenderer?.implicitFieldSupported
      ))
    if (signal.aborted) {
      await dispose()
      return new Error('The KCL scene closed')
    }
    infra = new SceneInfra(manager, wasm, () => settings.current.peek())
    const sceneInfra = infra
    const model = runtime
    // A connection can outlive its scene. Stop logging when the scene retires
    // so a late completion cannot appear in the next file's command history.
    model.events.addEventListener(
      SceneExecutionEvents.ExecutionDone,
      () =>
        manager.addCommandLog({
          type: CommandLogType.ExecutionDone,
          data: null,
        }),
      { signal: logLifetime.signal }
    )
    // `SceneInfra.baseUnit` controls client-side coordinate conversion even
    // without a local model renderer. Unit changes do not replay camera preferences.
    stopUnits = effect(() => {
      // The project preference seeds new files. An existing KCL document
      // without a unit annotation uses the language default.
      sceneInfra.baseUnit =
        model.fileSettings.value.defaultLengthUnit ??
        DEFAULT_DEFAULT_LENGTH_UNIT
    })
    const selectionBinding = createKclSceneSelection(manager, sceneInfra, model)
    picking = selectionBinding
    const view = createSceneViewport(
      {
        element,
        connection: connected,
        manager,
        sceneInfra,
        model,
        settings,
        selection: selectionBinding.selection,
        onImplicitSelectionChanged: selectionBinding.onImplicitSelectionChanged,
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
    sceneInfra.animate()
    const replayPort = Number(import.meta.env.VITE_ZOO_BACKGROUND_NATIVE_PORT)
    const localHost = view.localHost
    if (
      import.meta.env.DEV &&
      localHost &&
      isolatedLocalField &&
      !forceNative &&
      replayPort > 0
    ) {
      Object.assign(localHost, {
        async loadBackgroundNativePreview(
          tokenOfField: string,
          request: AbortSignal
        ) {
          const captured = captureNativeReplay(model, tokenOfField)
          if (!captured || request.aborted) return
          const current = () => {
            const latest = captureNativeReplay(model, tokenOfField)
            return (
              !disposed &&
              latest?.sources === captured.sources &&
              latest?.revision === captured.revision
            )
          }
          const formatError = (error: unknown) => {
            if (!(error instanceof KCLError)) return error
            const [start, end, module] = error.sourceRange
            const file = error.filenames[module]
            const path =
              file?.type === 'Local' ? file.value : captured.sources.src
            return new Error(`${path} [${start}–${end}]: ${error.msg}`, {
              cause: error,
            })
          }
          if (stageNative) {
            const replaySignal = AbortSignal.any([
              request,
              signal,
              AbortSignal.timeout(45_000),
            ])
            const timer = localHost.firstFrame
            const timing = timer?.peek()
            if (timer && timing?.mode === 'implicit')
              timer.value = { ...timing, nativeHandoffMs: null }
            const clearPendingHandoff = () => {
              replaySignal.removeEventListener('abort', clearPendingHandoff)
              const current = timer?.peek()
              if (
                timer &&
                current &&
                current.started === timing?.started &&
                current.nativeHandoffMs === null
              ) {
                timer.value = { ...current, nativeHandoffMs: undefined }
              }
            }
            replaySignal.addEventListener('abort', clearPendingHandoff, {
              once: true,
            })
            const promote = await stageNative(
              captured.sources,
              replaySignal,
              current,
              async (size, lifetime, onDisconnect) => {
                const scene = await openKclScene({
                  wasm,
                  settings,
                  preferences,
                  nativeSettings,
                  token: 'localhost',
                  size,
                  presentation: 'local',
                  signal: lifetime,
                  onDisconnect,
                  kclVersion,
                  devGeometryPort: replayPort,
                  forceNative: true,
                })
                if (isErr(scene)) throw scene
                try {
                  lifetime.throwIfAborted()
                  await scene.runtime.execute(
                    captured.sources,
                    captured.configuration
                  )
                  lifetime.throwIfAborted()
                  const bytes = await exportBackgroundGlb(scene.runtime)
                  lifetime.throwIfAborted()
                  if (
                    !scene.localHost ||
                    scene.runtime.state.peek().engineSceneGeneration === null
                  )
                    throw new Error(
                      'Native handoff requires a completed local scene'
                    )
                  const ready = Promise.withResolvers<true | Error>()
                  scene.localHost.initialNativeModel = {
                    bytes,
                    settle: ready.resolve,
                  }
                  return {
                    scene,
                    ready: ready.promise,
                    isReady: () => {
                      const renderer = scene.sceneInfra?.localRenderer
                      // Submit the staged viewport with the latest restored
                      // camera before it replaces the visible field view.
                      return (
                        renderer?.isNativeModelReady() === true &&
                        renderer.readFrame(() => true) === true
                      )
                    },
                  }
                } catch (error) {
                  void scene.dispose().catch(console.error)
                  throw formatError(error)
                }
              }
            ).catch((error: unknown) => {
              clearPendingHandoff()
              throw error
            })
            if (promote) {
              return {
                kind: 'editable' as const,
                promote: () => promote().finally(clearPendingHandoff),
              }
            }
            clearPendingHandoff()
            return
          }
          const disconnected = new AbortController()
          const replaySignal = AbortSignal.any([
            request,
            signal,
            disconnected.signal,
            AbortSignal.timeout(45_000),
          ])
          const detached = await openKclGeometryExecution({
            wasm,
            settings,
            nativeSettings,
            token: 'localhost',
            size,
            signal: replaySignal,
            onDisconnect: (error) => disconnected.abort(error),
            kclVersion,
            devGeometryPort: replayPort,
            executionConfiguration: captured.configuration,
          })
          if (isErr(detached)) throw detached
          try {
            replaySignal.throwIfAborted()
            if (!current()) return
            const state = await detached.runtime.execute(
              captured.sources,
              captured.configuration
            )
            replaySignal.throwIfAborted()
            if (!current()) return
            const glb = await exportBackgroundGlb(detached.runtime)
            replaySignal.throwIfAborted()
            if (!current()) return
            return {
              kind: 'visual' as const,
              glb,
              state,
              isCurrent: current,
            }
          } catch (error) {
            throw formatError(error)
          } finally {
            await detached.dispose()
          }
        },
      } satisfies Partial<LocalRendererHost>)
    }
    return {
      element,
      sceneInfra,
      machineInput: {
        manager,
        isDraft: area?.isDraft,
        rejoin: area?.rejoin,
        handoffPicking: selectionBinding.handoff,
      },
      runtime,
      presentation,
      localHost,
      selection: selectionBinding.selection,
      commands: {
        sendSceneCommand: (command, forceWebsocket) =>
          disposed || signal.aborted
            ? Promise.reject(new Error('The KCL scene closed'))
            : connected.send(command, forceWebsocket),
        get pendingCommands() {
          return disposed || signal.aborted ? {} : manager.pendingCommands
        },
      },
      snapshotForThumbnail: () => manager.takeSceneSnapshot(connected.send),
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
      resize: view.resize,
      applySettings: view.applySettings,
      frameModel: view.frameModel,
      isConnected: connectionWatch.isConnected,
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

async function exportBackgroundGlb(runtime: KclRuntime) {
  const files = await runtime.exportModel({
    type: 'gltf',
    storage: 'binary',
    presentation: 'compact',
    tessellation: { mode: 'visual' },
    extras: ['geometry_uuids', 'sketches', 'regions'],
  })
  const glb = files?.find((file) => file.name.endsWith('.glb'))?.contents
  if (!glb?.byteLength) throw new Error('Native replay returned no GLB')
  return glb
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
            // WebRTC can close before the websocket reports a requested
            // restart. A rendering style change must not spend a network retry.
            reconnectRequested:
              close.reconnectRequested === true ||
              ownedConnection?.isReconnectRequested === true,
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
  readonly send?: SceneConnection['send']
  readonly presentation: 'geometry-only'
  readonly runtime: KclRuntime
  readonly isConnected: () => boolean
  readonly dispose: () => Promise<void>
}

/** Open the native execution resources used by Modeling without allocating a viewport. */
export async function openKclGeometryExecution({
  onModelingVisibility,
  wasm,
  settings,
  nativeSettings,
  token,
  size,
  signal,
  onDisconnect,
  kclVersion,
  devGeometryPort,
  executionConfiguration,
}: {
  wasm: Promise<ModuleType>
  settings: SettingsRegistryService
  nativeSettings: SceneExecutionSettings
  token: string | undefined
  size: { width: number; height: number }
  signal: AbortSignal
  onDisconnect: (error: Error) => void
  kclVersion?: KclVersion
  devGeometryPort?: number
  executionConfiguration?: object
  onModelingVisibility?: ConnectionSystemDeps['onModelingVisibility']
}): Promise<(KclGeometryResource & Pick<SceneConnection, 'send'>) | Error> {
  const manager = new ConnectionManager({
    settingsActor: settings.actor,
    devGeometryPort,
    onModelingVisibility,
  })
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
    runtime = await createKclRuntime(
      wasm,
      manager,
      () => executionConfiguration ?? nativeSettings.configuration.peek()
    )
    if (signal.aborted || !watch.isConnected()) {
      await dispose()
      return new SceneDisconnected(
        'The geometry connection closed while opening'
      )
    }
    return {
      presentation: 'geometry-only',
      send: connection.send,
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
  onDisconnect: (error: Error) => void,
  connectionPolicy?: SceneConnectionPolicy,
  forceNative?: boolean
) => Promise<T | Error>

/** Machine hosts require the scene's native command and interaction dependencies. */
export type MachineSceneResource = KclSceneResource &
  Required<Pick<KclSceneResource, 'sceneInfra' | 'machineInput'>>
export function hasMachineInput(
  scene: KclSceneResource
): scene is MachineSceneResource {
  return !!scene.sceneInfra && !!scene.machineInput
}
