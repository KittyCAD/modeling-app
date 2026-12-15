import { effect } from '@preact/signals-core'
import { useEffect, useMemo, useState } from 'react'
import {
  observeEngineHealth,
  type EngineHealth,
  type EngineHealthSource,
  NetworkHealthState,
} from '@src/lib/engineConnection/health'
import {
  initialConnectingTypeGroupState,
  EngineConnectionStateType,
} from '@src/lib/engineConnection/utils'
export { NetworkHealthState } from '@src/lib/engineConnection/health'
export interface NetworkStatus extends Omit<EngineHealth, 'ping'> {
  setHasCopied: (copied: boolean) => void
  hasCopied: boolean
}

/** Legacy Router adapter; new scenes own the same observer for their connection lifetime. */
export function useNetworkStatus(manager?: EngineHealthSource) {
  const [state, setState] = useState<EngineHealth>({
    immediateState: { type: EngineConnectionStateType.Disconnected },
    hasIssues: undefined,
    overallState: NetworkHealthState.Disconnected,
    internetConnected: true,
    steps: structuredClone(initialConnectingTypeGroupState),
    issues: { WebSocket: undefined, ICE: undefined, WebRTC: undefined },
    error: undefined,
    ping: undefined,
  })
  const [hasCopied, setHasCopied] = useState(false)
  useEffect(() => {
    if (!manager) return
    const observer = observeEngineHealth(manager)
    const stop = effect(() => setState(observer.state.value))
    return () => {
      stop()
      observer.dispose()
    }
  }, [manager])
  const {
    immediateState,
    hasIssues,
    overallState,
    internetConnected,
    steps,
    error,
  } = state
  const { WebSocket, ICE, WebRTC } = state.issues
  // Ping has its own context. Preserve this value while only latency changes,
  // so Modeling consumers do not rerender on every heartbeat.
  const status = useMemo<NetworkStatus>(
    () => ({
      immediateState,
      hasIssues,
      overallState,
      internetConnected,
      steps,
      issues: { WebSocket, ICE, WebRTC },
      error,
      hasCopied,
      setHasCopied,
    }),
    [
      immediateState,
      hasIssues,
      overallState,
      internetConnected,
      steps,
      WebSocket,
      ICE,
      WebRTC,
      error,
      hasCopied,
    ]
  )
  return { status, ping: state.ping }
}
