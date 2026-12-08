import type { KclVersion } from '@rust/kcl-lib/bindings/KclVersion'
import type { useAppState } from '@src/AppState'
import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import { getKclLanguageVersion } from '@src/lang/kclLanguageVersion'
import type { KclManager } from '@src/lang/KclManager'
import { useSingletons } from '@src/lib/boot'
import { ClientErrorCode, reportClientError } from '@src/lib/clientErrors'
import { NUMBER_OF_ENGINE_RETRIES } from '@src/lib/constants'
import { EngineDebugger } from '@src/lib/debugger'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import { getDimensions } from '@src/lib/engineConnection/utils'
import { UnsupportedEngineVideoCodecError } from '@src/lib/engineConnection/videoCodecSupport'
import { connectScene } from '@src/lib/kcl/scene/connection'
import {
  reapplyActiveViewAfterReconnect,
  stopTrackingActiveViewCamera,
  startTrackingActiveViewCamera,
} from '@src/lib/kclNamedViewActivation'
import { resetCameraPosition } from '@src/lib/resetCameraPosition'
import type RustContext from '@src/lib/rustContext'
import { isErr, reportRejection } from '@src/lib/trap'
import type { SettingsActorType } from '@src/machines/settingsMachine'
import { useCallback, useRef } from 'react'

/**
 * Helper function, do not call this directly. Use tryConnecting instead.
 */
const attemptToConnectToEngine = async ({
  authToken,
  videoWrapperRef,
  setAppState,
  videoRef,
  setIsSceneReady,
  timeToConnect,
  engineCommandManager,
  kclVersion,
  rustContext,
  geometryOnly = false,
  prepareForReconnect,
}: {
  authToken: string
  videoWrapperRef: React.RefObject<HTMLDivElement | null>
  setAppState: (newAppState: Partial<ReturnType<typeof useAppState>>) => void
  videoRef: React.RefObject<HTMLVideoElement | null>
  setIsSceneReady: React.Dispatch<React.SetStateAction<boolean>>
  timeToConnect: number
  engineCommandManager: ConnectionManager
  kclVersion?: KclVersion
  rustContext: RustContext
  geometryOnly?: boolean
  prepareForReconnect: (signal: AbortSignal) => Promise<undefined | Error>
}) => {
  const wrapper = videoWrapperRef.current
  if (!wrapper)
    return Promise.reject(new Error('DOM is not initialized for the scene'))
  const connection = await connectScene({
    manager: engineCommandManager,
    token: authToken,
    size: getDimensions(wrapper.clientWidth, wrapper.clientHeight),
    presentation: geometryOnly ? 'local' : 'streamed',
    timeoutMs: timeToConnect,
    rustContext,
    kclVersion,
    prepareForReconnect,
    onStreamReady: (isStreamReady) => setAppState({ isStreamReady }),
  })
  if (isErr(connection)) {
    if (connection instanceof UnsupportedEngineVideoCodecError)
      void reportClientError({
        code: ClientErrorCode.EngineUnsupportedVideoCodec,
        error: connection,
        dedupeKey: ClientErrorCode.EngineUnsupportedVideoCodec,
        extra: {
          browserVideoCodecs: connection.browserCodecs,
          engineVideoCodecs: connection.engineCodecs,
        },
      })
    return Promise.reject(connection)
  }
  if (!geometryOnly) {
    const video = videoRef.current
    if (!video) {
      connection.dispose()
      return Promise.reject(new Error('Unable to reference the scene video'))
    }
    const detach = connection.attachVideo(video)
    if (isErr(detach)) {
      connection.dispose()
      return Promise.reject(detach)
    }
  }
  setIsSceneReady(true)
  return true
}

const setupSceneAndExecuteCodeAfterOpenedEngineConnection = async ({
  sceneInfra,
  settingsActor,
  engineCommandManager,
  kclManager,
}: {
  sceneInfra: SceneInfra
  settingsActor: SettingsActorType
  engineCommandManager: ConnectionManager
  kclManager: KclManager
}) => {
  const connection = engineCommandManager.connection
  // A geometry-only wake leaves the local camera in place, including its
  // listener for exiting a named view when the user moves the camera.
  if (!engineCommandManager.geometryOnly) {
    stopTrackingActiveViewCamera()
  }
  const reconnectCameraState = sceneInfra.camControls.reconnectCameraState
  sceneInfra.camControls.reconnectCameraState = undefined
  if (!reconnectCameraState && sceneInfra.camControls.oldCameraState) {
    // Idle reconnects honor projection settings changed while disconnected.
    sceneInfra.camControls.overrideOldCameraStateToPreventDesync()
  }
  const cameraState =
    reconnectCameraState ?? sceneInfra.camControls.oldCameraState
  // Rust binds cached execution to the actual engine session. Reconnecting
  // rebuilds the scene without a JavaScript cache reset.
  if (engineCommandManager.connection !== connection) {
    return
  }
  // Geometry-only connections keep the camera local, so there is no engine camera to restore.
  if (cameraState && !engineCommandManager.geometryOnly) {
    // Restore both idle and requested reconnect cameras before rebuilding.
    await sceneInfra.camControls.setCameraView(cameraState)
    if (engineCommandManager.connection !== connection) {
      return
    }
  }
  EngineDebugger.addLog({
    label: 'onEngineConnectionReadyForRequests',
    message: 'kclManager.executeCode()',
  })
  // Rebuild from current source instead of replaying a queued execution from previous connection.
  kclManager.executeIsStale = null
  await kclManager.executeCode(undefined, {
    ...(engineCommandManager.localSceneDisconnected?.peek()
      ? { connectionSetup: true }
      : {}),
    frameScene: async () => {
      if (engineCommandManager.connection !== connection) return
      if (engineCommandManager.geometryOnly) {
        sceneInfra.camControls.clearOldCameraState()
        return
      }

      // A named view outlives the connection that showed it, and the new connection
      // has neither its visibility nor its camera.
      const restoredNamedViewCamera = await reapplyActiveViewAfterReconnect(
        kclManager,
        { restoreCamera: cameraState === undefined }
      )
      if (engineCommandManager.connection !== connection) return

      if (!cameraState && !restoredNamedViewCamera) {
        await resetCameraPosition({ sceneInfra, settingsActor })
        if (engineCommandManager.connection !== connection) return
      }
      sceneInfra.camControls.clearOldCameraState()
      startTrackingActiveViewCamera(kclManager)
    },
  })
}

/**
 * Entry point for starting the connection process.
 * This has wrapper logic to ensure multiple attempts with a global time and reporting the state back to
 * react all happen.
 * For example
 *  - attempt N number of connection tries
 *  - global timeout of timeToConnect, if this is triggered stop trying to connect
 *  - report the state of the connection process back to connectionStream.tsx to display the correct DOM state
 *
 *
 * No part of the system should be trying to directly connect. This file wraps multiple levels of business logic and state management to provide
 * a single safe location to connect to the engine.
 */
export async function tryConnecting({
  abnormalCloseRetries,
  isConnecting,
  numberOfConnectionAttempts,
  authToken,
  videoWrapperRef,
  setAppState,
  videoRef,
  setIsSceneReady,
  timeToConnect,
  settingsActor,
  setShowManualConnect,
  sceneInfra,
  engineCommandManager,
  kclManager,
  rustContext,
  geometryOnly = false,
}: {
  abnormalCloseRetries: React.RefObject<number>
  isConnecting: React.RefObject<boolean>
  numberOfConnectionAttempts: React.RefObject<number>
  authToken: string
  videoWrapperRef: React.RefObject<HTMLDivElement | null>
  setAppState: (newAppState: Partial<ReturnType<typeof useAppState>>) => void
  videoRef: React.RefObject<HTMLVideoElement | null>
  setIsSceneReady: React.Dispatch<React.SetStateAction<boolean>>
  timeToConnect: number
  settingsActor: SettingsActorType
  setShowManualConnect: React.Dispatch<React.SetStateAction<boolean>>
  sceneInfra: SceneInfra
  engineCommandManager: ConnectionManager
  kclManager: KclManager
  rustContext: RustContext
  geometryOnly?: boolean
}) {
  const connection = new Promise<string>((resolve, reject) => {
    void (async () => {
      if (isConnecting.current) {
        return resolve('connecting')
      }

      isConnecting.current = true

      const deferUntilOnline = () => {
        // The browser can still complete a handshake on an existing transport
        // after going offline. Let the window's online event start the next
        // attempt instead of replaying a model during the outage.
        isConnecting.current = false
        numberOfConnectionAttempts.current = 0
        setShowManualConnect(
          !engineCommandManager.localSceneDisconnected.peek()
        )
        resolve('offline')
      }

      async function attempt() {
        if (!navigator.onLine) return deferUntilOnline()
        numberOfConnectionAttempts.current =
          numberOfConnectionAttempts.current + 1

        try {
          const instance = await rustContext.wasmInstancePromise
          if (!navigator.onLine) return deferUntilOnline()
          const kclVersion = getKclLanguageVersion(kclManager.code, instance)
          // Has a time to connect window, if it does not connect, it will go to the next attempt
          await attemptToConnectToEngine({
            authToken: authToken,
            videoWrapperRef,
            setAppState,
            videoRef,
            setIsSceneReady,
            timeToConnect,
            engineCommandManager,
            // Invalid source can still connect; execution reports its diagnostics.
            kclVersion: isErr(kclVersion) ? undefined : kclVersion,
            rustContext,
            geometryOnly,
            prepareForReconnect: (signal) =>
              sceneInfra.camControls.captureCameraForReconnect(signal),
          })

          if (!navigator.onLine) {
            engineCommandManager.tearDown({
              route: 'window-offline',
              initiatedBy: 'client',
            })
            return deferUntilOnline()
          }

          // Do not count the 30 second timer to connect within the kcl execution and scene setup
          await setupSceneAndExecuteCodeAfterOpenedEngineConnection({
            sceneInfra,
            settingsActor,
            engineCommandManager,
            kclManager,
          })

          /**
           * Attempt is a longer lifecycle promise that cannot be interrupted directly from external code.
           * It can break if a user disconnects their internet during this attempt process. We need to check by
           * the time it gets to this line did someone disconnect the engine, if they did, throw an error to exit this attempt.
           */
          if (
            engineCommandManager.started === false &&
            engineCommandManager.connection === undefined
          ) {
            // This attempt needs to throw an error to use the internal logic for retry for the next attempt.
            // eslint-disable-next-line suggest-no-throw/suggest-no-throw
            throw new Error(
              'engine disconnected before it finished the attempt'
            )
          }

          abnormalCloseRetries.current = 0
          isConnecting.current = false
          setAppState({ isStreamAcceptingInput: true })
          numberOfConnectionAttempts.current = 0
          setShowManualConnect(false)
          EngineDebugger.addLog({
            label: 'tryConnecting',
            message: 'setAppState({ isStreamAcceptingInput: true })',
          })
          resolve('connected')
        } catch (e) {
          setAppState({ isStreamAcceptingInput: false })
          const terminalConnectionError =
            engineCommandManager.lastConnectionError?.terminal === true
              ? engineCommandManager.lastConnectionError
              : undefined
          EngineDebugger.addLog({
            label: 'useTryConnect.tsx',
            message: `Attempt ${numberOfConnectionAttempts.current}/${NUMBER_OF_ENGINE_RETRIES} failed`,
            metadata: { terminalConnectionError },
          })
          if (terminalConnectionError) {
            isConnecting.current = false
            numberOfConnectionAttempts.current = 0
            setShowManualConnect(true)
            return reject(terminalConnectionError)
          }
          engineCommandManager.tearDown({
            route: 'connection-attempt-failed',
            initiatedBy: 'client',
          })
          if (numberOfConnectionAttempts.current >= NUMBER_OF_ENGINE_RETRIES) {
            isConnecting.current = false
            numberOfConnectionAttempts.current = 0
            return reject(e)
          }
          attempt().catch(reportRejection)
        }
      }
      await attempt()
    })()
  })
  return connection
}
export const useTryConnect = ({
  geometryOnly = false,
}: {
  geometryOnly?: boolean
} = {}) => {
  const { kclManager } = useSingletons()
  const isConnecting = useRef(false)
  const numberOfConnectionAttempts = useRef(0)
  const abnormalCloseRetries = useRef(0)
  type TryConnectingArgs = Omit<
    Parameters<typeof tryConnecting>[0],
    | 'engineCommandManager'
    | 'kclManager'
    | 'rustContext'
    | 'abnormalCloseRetries'
    | 'geometryOnly'
  >

  // Reconnect callbacks can outlive a render. Read the requested mode when
  // starting a new attempt, while existing sessions keep their own mode.
  const modeRef = useRef(geometryOnly)
  modeRef.current = geometryOnly
  const connect = useCallback(
    (args: TryConnectingArgs) =>
      tryConnecting({
        ...args,
        geometryOnly: modeRef.current,
        engineCommandManager: kclManager.engineCommandManager,
        kclManager,
        rustContext: kclManager.rustContext,
        abnormalCloseRetries,
      }),
    [kclManager]
  )

  return {
    tryConnecting: connect,
    isConnecting,
    numberOfConnectionAttempts,
    abnormalCloseRetries,
  }
}
