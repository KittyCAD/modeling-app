import type { Connection } from '@src/lib/engineConnection/connection'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import type {
  ConnectingType,
  EngineConnectionState,
  IErrorType,
} from '@src/lib/engineConnection/utils'
import {
  ConnectingTypeGroup,
  DisconnectingType,
  EngineConnectionEvents,
  EngineConnectionManagerEvents,
  EngineConnectionStateType,
  initialConnectingTypeGroupState,
} from '@src/lib/engineConnection/utils'
import { useEffect, useMemo, useState } from 'react'

const PING_SMOOTHING_FACTOR = 1 / 11

export enum NetworkHealthState {
  Ok,
  Weak,
  Issue,
  Disconnected,
}

export interface NetworkStatus {
  immediateState: EngineConnectionState
  hasIssues: boolean | undefined
  overallState: NetworkHealthState
  engineOnline: boolean
  browserOnline: boolean
  engineIdle: boolean
  webrtcEnabled: boolean
  steps: typeof initialConnectingTypeGroupState
  issues: Record<ConnectingTypeGroup, boolean | undefined>
  error: IErrorType | undefined
  setHasCopied: (b: boolean) => void
  hasCopied: boolean
}

// Must be called from one place in the application.
// We've chosen the <NetworkStatusProvider /> component for this.
export function useNetworkStatus(engineCommandManager?: ConnectionManager) {
  const [immediateState, setImmediateState] = useState<EngineConnectionState>({
    type: EngineConnectionStateType.Disconnected,
  })
  const [steps, setSteps] = useState(
    structuredClone(initialConnectingTypeGroupState)
  )
  const [engineOnline, setEngineOnline] = useState<boolean>(true)
  const [browserOnline, setBrowserOnline] = useState(() => navigator.onLine)
  const [engineIdle, setEngineIdle] = useState(
    () => engineCommandManager?.localSceneDisconnected.peek() ?? false
  )
  const [webrtcEnabled, setWebrtcEnabled] = useState(true)
  const [overallState, setOverallState] = useState<NetworkHealthState>(
    NetworkHealthState.Disconnected
  )
  const [pingEMA, setPingEMA] = useState<undefined | number>(undefined)
  const [hasCopied, setHasCopied] = useState<boolean>(false)

  const [error, setError] = useState<IErrorType | undefined>(undefined)

  const hasIssue = (i: [ConnectingType, boolean | undefined]) =>
    i[1] === undefined ? i[1] : !i[1]

  const [issues, setIssues] = useState<
    Record<ConnectingTypeGroup, boolean | undefined>
  >({
    [ConnectingTypeGroup.WebSocket]: undefined,
    [ConnectingTypeGroup.ICE]: undefined,
    [ConnectingTypeGroup.WebRTC]: undefined,
  })

  const [hasIssues, setHasIssues] = useState<boolean | undefined>(undefined)

  useEffect(() => {
    // We consider ping longer than 3 frames as weak
    const WEAK_PING = 16.6 * 3
    const OK_PING = 16.6 * 2

    // A is used in the literature to specify the "window" of switching
    const A = 1.25

    const CENTER = (WEAK_PING + OK_PING) / 2
    const THRESHOLD_GOOD = CENTER / A // Lower bound
    const THRESHOLD_WEAK = CENTER * A // Upper bound

    let nextOverallState = overallState

    if (!engineOnline) {
      nextOverallState = NetworkHealthState.Disconnected
    } else if (hasIssues || hasIssues === undefined) {
      nextOverallState = NetworkHealthState.Issue
    } else if (pingEMA && pingEMA < THRESHOLD_GOOD) {
      nextOverallState = NetworkHealthState.Ok
    } else if (pingEMA && pingEMA > THRESHOLD_WEAK) {
      nextOverallState = NetworkHealthState.Weak
    } else {
      nextOverallState = NetworkHealthState.Ok
    }

    if (nextOverallState === overallState) return

    setOverallState(nextOverallState)
  }, [hasIssues, engineOnline, pingEMA, overallState])

  useEffect(() => {
    const updateBrowserOnline = () => setBrowserOnline(navigator.onLine)
    window.addEventListener('online', updateBrowserOnline)
    window.addEventListener('offline', updateBrowserOnline)
    updateBrowserOnline()
    return () => {
      window.removeEventListener('online', updateBrowserOnline)
      window.removeEventListener('offline', updateBrowserOnline)
    }
  }, [])

  useEffect(() => {
    const offlineCallback = () => {
      setEngineOnline(false)
      setSteps(structuredClone(initialConnectingTypeGroupState))
      setPingEMA(undefined)
    }
    engineCommandManager?.addEventListener(
      EngineConnectionManagerEvents.Offline,
      offlineCallback
    )
    return () => {
      engineCommandManager?.removeEventListener(
        EngineConnectionManagerEvents.Offline,
        offlineCallback
      )
    }
  }, [engineCommandManager])

  useEffect(() => {
    const issues = {
      [ConnectingTypeGroup.WebSocket]: steps[
        ConnectingTypeGroup.WebSocket
      ].reduce(
        (acc: boolean | undefined, a) =>
          acc === true || acc === undefined ? acc : hasIssue(a),
        false
      ),
      [ConnectingTypeGroup.ICE]: webrtcEnabled
        ? steps[ConnectingTypeGroup.ICE].reduce(
            (acc: boolean | undefined, a) =>
              acc === true || acc === undefined ? acc : hasIssue(a),
            false
          )
        : false,
      [ConnectingTypeGroup.WebRTC]: webrtcEnabled
        ? steps[ConnectingTypeGroup.WebRTC].reduce(
            (acc: boolean | undefined, a) =>
              acc === true || acc === undefined ? acc : hasIssue(a),
            false
          )
        : false,
    }
    setIssues(issues)
  }, [steps, webrtcEnabled])

  useEffect(() => {
    setHasIssues(
      issues[ConnectingTypeGroup.WebSocket] ||
        issues[ConnectingTypeGroup.ICE] ||
        issues[ConnectingTypeGroup.WebRTC]
    )
  }, [issues])

  useEffect(() => {
    let observedConnection: Connection | undefined
    const onPingPongChange = ({ detail: pingMs }: CustomEvent<number>) => {
      if (!pingMs) return
      setPingEMA(
        (previous = 0) => previous + PING_SMOOTHING_FACTOR * (pingMs - previous)
      )
    }

    const onConnectionStateChange = ({
      detail: engineConnectionState,
    }: CustomEvent) => {
      setImmediateState(engineConnectionState)
      if (
        engineConnectionState.type === EngineConnectionStateType.Disconnecting
      ) {
        setPingEMA(undefined)
      }
      setSteps((steps) => {
        const nextSteps = structuredClone(steps)
        if (
          engineConnectionState.type === EngineConnectionStateType.Connecting
        ) {
          setEngineOnline(true)

          const groups = Object.values(nextSteps)
          for (const group of groups) {
            for (const step of group) {
              if (step[0] !== engineConnectionState.value.type) continue
              step[1] = true
            }
          }
        }

        if (
          engineConnectionState.type === EngineConnectionStateType.Disconnecting
        ) {
          const groups = Object.values(nextSteps)
          for (const group of groups) {
            for (const step of group) {
              if (
                engineConnectionState.value.type === DisconnectingType.Error
              ) {
                if (
                  engineConnectionState.value.value.lastConnectingValue
                    ?.type === step[0]
                ) {
                  step[1] = false
                }
              }
            }

            if (engineConnectionState.value.type === DisconnectingType.Error) {
              setError(engineConnectionState.value.value)
            } else if (
              engineConnectionState.value.type === DisconnectingType.Quit
            ) {
              return structuredClone(initialConnectingTypeGroupState)
            }
          }
        }

        // Reset the state of all steps if we have disconnected.
        if (
          engineConnectionState.type === EngineConnectionStateType.Disconnected
        ) {
          return structuredClone(initialConnectingTypeGroupState)
        }

        return nextSteps
      })
    }

    const unobserveConnection = () => {
      observedConnection?.removeEventListener(
        EngineConnectionEvents.PingPongChanged,
        onPingPongChange as EventListener
      )
      observedConnection?.removeEventListener(
        EngineConnectionEvents.ConnectionStateChanged,
        onConnectionStateChange as EventListener
      )
      observedConnection = undefined
    }

    const unsubscribeIdle =
      engineCommandManager?.localSceneDisconnected.subscribe((idle) => {
        setEngineIdle(idle)
        if (!idle) return
        unobserveConnection()
        setPingEMA(undefined)
      })

    const onEngineAvailable = ({
      detail: connection,
    }: CustomEvent<Connection>) => {
      unobserveConnection()
      observedConnection = connection
      setEngineIdle(false)
      setWebrtcEnabled(connection.webrtc)
      setSteps(structuredClone(initialConnectingTypeGroupState))
      connection.addEventListener(
        EngineConnectionEvents.PingPongChanged,
        onPingPongChange as EventListener
      )
      connection.addEventListener(
        EngineConnectionEvents.ConnectionStateChanged,
        onConnectionStateChange as EventListener
      )
    }

    engineCommandManager?.addEventListener(
      EngineConnectionManagerEvents.EngineAvailable,
      onEngineAvailable as EventListener
    )

    return () => {
      engineCommandManager?.removeEventListener(
        EngineConnectionManagerEvents.EngineAvailable,
        onEngineAvailable as EventListener
      )

      unsubscribeIdle?.()
      unobserveConnection()
    }
  }, [engineCommandManager])

  const status = useMemo<NetworkStatus>(
    () => ({
      immediateState,
      hasIssues,
      overallState,
      engineOnline,
      browserOnline,
      engineIdle,
      webrtcEnabled,
      steps,
      issues,
      error,
      setHasCopied,
      hasCopied,
    }),
    [
      immediateState,
      hasIssues,
      overallState,
      engineOnline,
      browserOnline,
      engineIdle,
      webrtcEnabled,
      steps,
      issues,
      error,
      hasCopied,
    ]
  )

  return {
    status,
    ping:
      browserOnline && !engineIdle && pingEMA !== undefined
        ? Math.trunc(pingEMA)
        : undefined,
  }
}
