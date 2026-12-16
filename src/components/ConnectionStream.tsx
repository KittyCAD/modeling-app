import { activateSceneEntityAtPoint } from '@src/lib/kcl/scene/activateEntity'
import { useAppState } from '@src/AppState'
import { useSignals } from '@preact/signals-react/runtime'
import { ClientSideScene } from '@src/clientSideScene/ClientSideSceneComp'
import { LocalWebGPUScene } from '@src/clientSideScene/localRenderer/LocalWebGPUScene'
import Loading from '@src/components/Loading'
import { streamVideoObjectFit } from '@src/lib/kcl/scene/viewport'
import { ViewControlContextMenu } from '@src/components/ViewControlMenu'
import { useOnOfflineToExitSketchMode } from '@src/hooks/network/useOnOfflineToExitSketchMode'
import { useOnPageExit } from '@src/hooks/network/useOnPageExit'
import { useOnPageIdle } from '@src/hooks/network/useOnPageIdle'
import { useOnPageMounted } from '@src/hooks/network/useOnPageMounted'
import { useOnPageResize } from '@src/hooks/network/useOnPageResize'
import {
  type EngineDisconnectEvent,
  useOnPeerConnectionClose,
} from '@src/hooks/network/useOnPeerConnectionClose'
import { useOnEngineOnline } from '@src/hooks/network/useOnEngineOnline'
import { useOnWebsocketClose } from '@src/hooks/network/useOnWebsocketClose'
import { useOnWindowOnlineOffline } from '@src/hooks/network/useOnWindowOnlineOffline'
import { useTryConnect } from '@src/hooks/network/useTryConnect'
import { useLegacySavedScene } from '@src/lib/kcl/modeling/useLegacySavedScene'
import { SavedKclViewport } from '@src/lib/kcl/modeling/SavedKclViewport'
import type { ModelingSourceLocation } from '@src/lib/kcl/modeling/behavior'
import { revealKclSourceRange } from '@src/lib/kcl/modeling/revealSource'
import { updateOutsideEditorEvent } from '@src/lang/KclManager'
import { createScenePresentationPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import { useModelingContext } from '@src/hooks/useModelingContext'
import { useNetworkContext } from '@src/hooks/useNetworkContext'
import { NetworkHealthState } from '@src/hooks/useNetworkStatus'
import { useApp, useSingletons } from '@src/lib/boot'
import { btnName } from '@src/lib/cameraControls'
import type { CameraViewState } from '@kittycad/lib'
import { ClientErrorCode, reportClientError } from '@src/lib/clientErrors'
import { NUMBER_OF_ENGINE_RETRIES } from '@src/lib/constants'
import { EngineDebugger } from '@src/lib/debugger'
import { sendQueryEntityTypeWithPoint } from '@src/lib/selections'
import { getResolvedTheme, getThemeBackgroundColor } from '@src/lib/theme'
import { reportRejection } from '@src/lib/trap'
import { EngineConnectionManagerEvents } from '@src/lib/engineConnection/utils'
import type {
  EngineSceneExtensionContext,
  EngineSceneStreamLayer,
} from '@src/registry/contracts/engineScene'
import type { MouseEventHandler } from 'react'
import { use, useCallback, useEffect, useMemo, useRef, useState } from 'react'

const TIME_TO_CONNECT = 30_000
const stringHash = (value: string) => {
  let hash = 0
  for (let i = 0; i < value.length; i++) {
    hash = (hash * 31 + value.charCodeAt(i)) | 0
  }
  return hash.toString(36)
}

interface ConnectionStreamProps {
  authToken: string | undefined
  sketchSolveDimming?: number
  streamClassName?: string
  streamLayers: readonly EngineSceneStreamLayer[]
  streamLayerProps: EngineSceneExtensionContext
}

export const ConnectionStream = (props: ConnectionStreamProps) => {
  useSignals()
  const { settings, wasmPromise, fileOperations, layout } = useApp()
  const { kclManager } = useSingletons()
  const wasmInstance = use(wasmPromise)
  // The renderer is chosen when the scene mounts.
  const [isLocalRendering] = useState(
    () => settings.get().modeling.useLocalRenderer.current
  )
  const saved = useLegacySavedScene(
    isLocalRendering,
    wasmInstance,
    props.authToken
  )
  const preferences = useMemo(
    () => createScenePresentationPreferences(() => settings.current.value),
    [settings]
  )
  useEffect(() => preferences.dispose, [preferences])
  const opening = 'opening' in saved ? saved.opening : undefined
  const cameraForLive = useRef<
    { opening: typeof opening; view: CameraViewState } | undefined
  >(undefined)
  const rememberCamera = useCallback(
    (view: CameraViewState) => {
      cameraForLive.current = { opening, view }
    },
    [opening]
  )
  const getInitialCamera = useCallback(() => {
    const camera = cameraForLive.current
    return camera?.opening === opening ? camera?.view : undefined
  }, [opening])
  const livePresented = useCallback(() => {
    const state = opening?.state.peek()
    if (state?.type === 'live' && state.previousScene) opening?.releasePreview()
  }, [opening])
  const isLive = saved.type === 'live'
  const preview =
    saved.type === 'saved'
      ? saved.scene
      : 'previousScene' in saved && saved.previousScene
  const revealSource = (location: ModelingSourceLocation) => {
    if (location.path !== kclManager.path || !location.isCurrent()) return
    const editor = kclManager.editorView
    layout.openPane('code')
    requestAnimationFrame(() => {
      if (!location.isCurrent() || kclManager.editorView !== editor) return
      if (revealKclSourceRange(editor, location, updateOutsideEditorEvent))
        editor.focus()
    })
  }

  return (
    <div
      className={props.streamClassName ?? 'absolute inset-[-4px] z-0'}
      data-testid="stream"
      id="stream"
    >
      {isLive && (
        <LiveConnectionStream
          {...props}
          isLocalRendering={isLocalRendering}
          showingPreview={Boolean(preview)}
          getInitialCamera={getInitialCamera}
          onModelPresented={livePresented}
        />
      )}
      {saved.type === 'loading' && (
        <Loading className="absolute inset-0" dataTestId="loading-saved-scene">
          Loading model…
        </Loading>
      )}
      {opening && preview && (
        <SavedKclViewport
          model={preview}
          opening={opening}
          waitingForLive={isLive}
          settings={settings}
          preferences={preferences}
          wasm={wasmPromise}
          files={fileOperations}
          selectionFilter={kclManager.selectionFilter}
          rememberCamera={rememberCamera}
          revealSource={revealSource}
        />
      )}
    </div>
  )
}

const LiveConnectionStream = (
  props: ConnectionStreamProps & {
    isLocalRendering: boolean
    showingPreview: boolean
    getInitialCamera: () => CameraViewState | undefined
    onModelPresented: () => void
  }
) => {
  useSignals()
  const { settings, project, wasmPromise, commands } = useApp()
  const wasmInstance = use(wasmPromise)
  const {
    isLocalRendering,
    showingPreview,
    getInitialCamera,
    onModelPresented,
  } = props
  const { kclManager } = useSingletons()
  const engineCommandManager = kclManager.engineCommandManager
  const sceneInfra = kclManager.sceneInfra
  const [showManualConnect, setShowManualConnect] = useState(false)
  const isIdle = useRef(false)
  const [isSceneReady, setIsSceneReady] = useState(false)
  const settingsValues = settings.useSettings()
  const theme = getResolvedTheme(settingsValues.app.theme.current)
  const { setAppState } = useAppState()
  const { overallState } = useNetworkContext()
  const { state: modelingMachineState, send: modelingSend } =
    useModelingContext()
  const projectIORef = project?.projectIORefSignal.value
  const id = 'engine-stream'
  // These will be passed to the engineStreamActor to handle.
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  // For attaching right-click menu events
  const videoWrapperRef = useRef<HTMLDivElement>(null)
  const isNetworkOkay =
    overallState === NetworkHealthState.Ok ||
    overallState === NetworkHealthState.Weak
  const {
    tryConnecting,
    isConnecting,
    numberOfConnectionAttempts,
    abnormalCloseRetries,
  } = useTryConnect({ geometryOnly: isLocalRendering })
  const safariObjectFitClass = useMemo(() => {
    return streamVideoObjectFit(navigator.userAgent) === 'fill'
      ? ' object-fill'
      : ''
  }, [])

  const reportEngineDisconnect = useCallback(
    (eventType: EngineDisconnectEvent, extra?: Record<string, unknown>) => {
      const kclSource = kclManager.code
      const connection = engineCommandManager.connection

      void reportClientError({
        code: ClientErrorCode.EngineDisconnect,
        message: `Engine disconnected: ${eventType}`,
        dedupeKey: `ConnectionStream:engine-disconnect:${eventType}:${kclManager.currentFileName ?? 'unknown'}:${stringHash(kclSource)}`,
        extra: {
          source: 'ConnectionStream',
          eventType,
          projectName: project?.name,
          currentFileName: kclManager.currentFileName,
          isSceneReady,
          numberOfConnectionAttempts,
          pendingCommandCount: Object.keys(engineCommandManager.pendingCommands)
            .length,
          hasConnection: Boolean(connection),
          connectionId: connection?.id,
          websocketBufferedAmount: connection?.websocket?.bufferedAmount,
          modelingApiCallId: connection?.apiCallId ?? null,
          connectionConnected: connection?.connected,
          peerConnectionState: connection?.peerConnection?.connectionState,
          iceConnectionState: connection?.peerConnection?.iceConnectionState,
          dataChannelReadyState: connection?.unreliableDataChannel?.readyState,
          ...extra,
          kclSourceLength: kclSource.length,
        },
      })
    },
    [
      engineCommandManager,
      isSceneReady,
      kclManager,
      numberOfConnectionAttempts,
      project?.name,
    ]
  )

  const handleMouseUp: MouseEventHandler<HTMLDivElement> = useCallback(
    (e) => {
      if (!isNetworkOkay || showingPreview) return
      if (!videoRef.current) return
      // If we're in sketch mode, don't send a engine-side select event
      if (modelingMachineState.matches('Sketch')) return

      // If we're mousing up from a camera drag, don't send a select event
      if (sceneInfra.camControls.wasDragging === true) return

      if (btnName(e.nativeEvent).left) {
        sendQueryEntityTypeWithPoint(e, videoRef.current, {
          engineCommandManager,
        }).catch(reportRejection)
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      isNetworkOkay,
      showingPreview,
      modelingMachineState.value,
      sceneInfra.camControls.wasDragging,
    ]
  )

  /**
   * On double-click of sketch entities we automatically enter sketch mode with the selected sketch,
   * allowing for quick editing through the shared scene activation handler.
   */
  const enterSketchModeIfSelectingSketch: MouseEventHandler<HTMLDivElement> =
    useCallback(
      (e) => {
        if (
          !isNetworkOkay ||
          showingPreview ||
          !videoRef.current ||
          modelingMachineState.matches('Sketch') ||
          sceneInfra.camControls.wasDragging === true ||
          !btnName(e.nativeEvent).left
        ) {
          return
        }
        const send = sceneInfra.modelingSend
        activateSceneEntityAtPoint(e, videoRef.current, {
          kclManager,
          engineCommandManager,
          commandBarActor: commands.actor,
          wasmInstance,
          send,
          acceptsInput: () =>
            sceneInfra.modelingSend === send &&
            (kclManager.modelingState?.matches('idle') ?? false),
        }).catch(reportRejection)
      },
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [
        commands.actor,
        engineCommandManager,
        isNetworkOkay,
        showingPreview,
        modelingMachineState.value,
        sceneInfra.camControls.wasDragging,
        kclManager.artifactGraph,
      ]
    )

  const connectToEngine = () => {
    setShowManualConnect(false)
    tryConnecting({
      authToken: props.authToken || '',
      videoWrapperRef,
      setAppState,
      videoRef,
      setIsSceneReady,
      isConnecting,
      numberOfConnectionAttempts,
      timeToConnect: TIME_TO_CONNECT,
      setShowManualConnect,
      sceneInfra,
      settingsActor: settings.actor,
    }).catch((e) => {
      console.warn(e)
      setShowManualConnect(true)
    })
  }

  // TODO: Handle PingPong checks

  const onPageMountedParams = useMemo(
    () => ({
      callback: () => {
        connectToEngine()
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      isConnecting.current,
      numberOfConnectionAttempts.current,
      props.authToken,
      sceneInfra.camControls.wasDragging,
      projectIORef?.path,
      settings,
    ]
  )

  const { resetGlobalEngineConnectionManager } =
    useOnPageMounted(onPageMountedParams)

  // TODO: When exiting the page via the router teardown the engineCommandManager
  // Gotcha: If you do it too quickly listenToDarkModeMatcher will complain.
  const onPageExitParams = useMemo(
    () => ({
      callback: resetGlobalEngineConnectionManager,
      engineCommandManager: engineCommandManager,
      sceneInfra: sceneInfra,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )
  useOnPageExit(onPageExitParams)

  const onPageResizeParams = useMemo(
    () => ({
      videoWrapperRef,
      videoRef,
      canvasRef,
      engineCommandManager,
    }),
    [engineCommandManager]
  )
  useOnPageResize(onPageResizeParams)

  const onPageIdleStartCb = useCallback(() => {
    if (!videoWrapperRef.current) return
    if (!props.authToken) return
    if (engineCommandManager.lastConnectionError?.terminal) return
    if (engineCommandManager.started) return

    // Do not try to restart the engine on any mouse move.
    // It needs to have been in an idle state first!
    if (!isIdle.current) return
    isIdle.current = false
    connectToEngine()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isConnecting, numberOfConnectionAttempts, props.authToken, settings])

  const onPageIdleParams = useMemo(
    () => ({
      startCallback: onPageIdleStartCb,
      idleCallback: () => {
        isIdle.current = true
      },
      enabled: !isLocalRendering,
    }),
    [onPageIdleStartCb, isLocalRendering]
  )
  useOnPageIdle(onPageIdleParams)

  const onWebSocketCloseParams = useMemo(
    () => ({
      callback: (code: string | undefined, reconnectRequested: boolean) => {
        if (!reconnectRequested) {
          reportEngineDisconnect(
            EngineConnectionManagerEvents.WebsocketClosed,
            {
              websocketCloseCode: code,
            }
          )
        }
        connectToEngine()
      },
      infiniteDetectionLoopCallback: (code: string | undefined) => {
        // Also exhaust any retry already running when the close budget is spent.
        numberOfConnectionAttempts.current = NUMBER_OF_ENGINE_RETRIES
        reportEngineDisconnect(EngineConnectionManagerEvents.WebsocketClosed, {
          websocketCloseCode: code,
        })
        setShowManualConnect(true)
      },
      terminalErrorCallback: () => {
        setShowManualConnect(true)
      },
      engineCommandManager,
      abnormalCloseRetries,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      isConnecting,
      numberOfConnectionAttempts,
      props.authToken,
      reportEngineDisconnect,
      settings,
      abnormalCloseRetries,
    ]
  )
  useOnWebsocketClose(onWebSocketCloseParams)

  const onEngineOnline = useMemo(
    () => ({
      engineCommandManager,
      callback: () => {
        connectToEngine()
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isConnecting, numberOfConnectionAttempts, props.authToken, settings]
  )
  useOnEngineOnline(onEngineOnline)

  const onPeerConnectionCloseParams = useMemo(
    () => ({
      callback: (eventType: EngineDisconnectEvent) => {
        reportEngineDisconnect(eventType)
        connectToEngine()
      },
      engineCommandManager,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      isConnecting,
      numberOfConnectionAttempts,
      props.authToken,
      reportEngineDisconnect,
      settings,
    ]
  )
  useOnPeerConnectionClose(onPeerConnectionCloseParams)

  const onWindowOnlineOfflineParams = useMemo(
    () => ({
      close: () => {
        setShowManualConnect(true)
        EngineDebugger.addLog({
          label: 'ConnectionStream.tsx',
          message: 'window offline, calling tearDown()',
        })
        engineCommandManager.tearDown({
          route: 'window-offline',
          initiatedBy: 'client',
        })
      },
      connect: () => {
        if (engineCommandManager.lastConnectionError?.terminal) return
        connectToEngine()
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isConnecting, numberOfConnectionAttempts, props.authToken, settings]
  )
  useOnWindowOnlineOffline(onWindowOnlineOfflineParams)

  const onOfflineToExitSketchModeParams = useMemo(
    () => ({
      callback: () => {
        modelingSend({
          type: modelingMachineState.matches('sketchSolveMode')
            ? 'Exit sketch'
            : 'Cancel',
        })
      },
      engineCommandManager,
    }),
    [modelingMachineState, modelingSend, engineCommandManager]
  )
  useOnOfflineToExitSketchMode(onOfflineToExitSketchModeParams)

  const style = {
    backgroundColor: getThemeBackgroundColor(theme),
  }

  const viewControlContextMenuGuard: (e: MouseEvent) => boolean = useCallback(
    (e: MouseEvent) =>
      sceneInfra.camControls.wasDragging === false && btnName(e).right === true,
    [sceneInfra.camControls.wasDragging]
  )

  useEffect(() => {
    // This effect runs when a project gets opened.
    const cameraControls = sceneInfra.camControls
    const wasLocalCameraMode = cameraControls.localCameraMode
    cameraControls.localCameraMode = isLocalRendering
    // The engine gives a streamed scene its starting view. A local scene has
    // to set its own, or it opens with the previous project's camera.
    if (isLocalRendering) {
      const view = getInitialCamera()
      if (view) cameraControls.setCameraView(view).catch(reportRejection)
      else cameraControls.resetLocalCameraToDefaultView()
    }

    return () => {
      cameraControls.localCameraMode = wasLocalCameraMode
    }
  }, [sceneInfra.camControls, isLocalRendering, getInitialCamera])

  return (
    <div
      role="presentation"
      ref={videoWrapperRef}
      className="absolute inset-0"
      style={style}
      onMouseUp={handleMouseUp}
      onDoubleClick={enterSketchModeIfSelectingSketch}
      onContextMenu={(e) => e.preventDefault()}
      onContextMenuCapture={(e) => e.preventDefault()}
    >
      <video
        autoPlay
        muted
        key={id + 'video'}
        ref={videoRef}
        controls={false}
        className={`w-full cursor-pointer h-full${
          isLocalRendering ? ' opacity-0' : ''
        }${safariObjectFitClass}`}
        disablePictureInPicture
        id="video-stream"
      />
      <canvas
        key={id + 'canvas'}
        ref={canvasRef}
        className={isLocalRendering ? 'opacity-0' : 'cursor-pointer'}
        id="freeze-frame"
      >
        No canvas support
      </canvas>
      {isLocalRendering && (
        <LocalWebGPUScene
          key={projectIORef?.path}
          theme={theme}
          enableSSAO={settingsValues.modeling.enableSSAO.current}
          viewportRendering={settingsValues.modeling.viewportRendering.current}
          shouldHighlightEdges={settingsValues.modeling.highlightEdges.current}
          fixedSizeGrid={settingsValues.modeling.fixedSizeGrid.current}
          backfaceColor={settingsValues.modeling.backfaceColor.current}
          savedModelVisible={showingPreview}
          getInitialCamera={getInitialCamera}
          onModelPresented={onModelPresented}
        />
      )}
      <ClientSideScene
        cameraControls={settingsValues.modeling.mouseControls.current}
        enableTouchControls={
          settingsValues.modeling.enableTouchControls.current
        }
        sketchSolveDimming={props.sketchSolveDimming}
      />
      {props.streamLayers.map((layer) => {
        return (
          <div
            key={layer.id}
            className={`absolute inset-0 ${layer.wrapperClassName ?? ''}`}
            data-engine-scene-stream-layer-id={layer.id}
          >
            <layer.Component {...props.streamLayerProps} />
          </div>
        )
      })}
      <ViewControlContextMenu
        event="mouseup"
        guard={viewControlContextMenuGuard}
        menuTargetElement={videoWrapperRef}
      />
      {(showManualConnect || (!isSceneReady && !showingPreview)) && (
        <Loading
          isRetrying={false}
          retryAttemptCountdown={0}
          dataTestId="loading-engine"
          className={
            showingPreview
              ? 'absolute bottom-4 left-4 z-50 max-h-[80%] rounded border b-4'
              : 'absolute inset-0 h-screen'
          }
          showManualConnect={showManualConnect}
          callback={() => {
            abnormalCloseRetries.current = 0
            numberOfConnectionAttempts.current = 0
            connectToEngine()
          }}
        >
          Connecting and setting up scene...
        </Loading>
      )}
    </div>
  )
}
