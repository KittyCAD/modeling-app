import { signal } from '@preact/signals-core'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import type {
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

export enum NetworkHealthState {
  Ok,
  Weak,
  Issue,
  Disconnected,
}

export interface EngineHealth {
  immediateState: EngineConnectionState
  hasIssues: boolean | undefined
  overallState: NetworkHealthState
  internetConnected: boolean
  steps: typeof initialConnectingTypeGroupState
  issues: Record<ConnectingTypeGroup, boolean | undefined>
  error: IErrorType | undefined
  ping: undefined | number
}

/** Only diagnostics are observed; this observer cannot send commands or close a connection. */
export type EngineHealthSource = Pick<
  ConnectionManager,
  'addEventListener' | 'removeEventListener' | 'isReady'
> & {
  readonly connection:
    | (EventTarget & { readonly webrtc: boolean; readonly connected: boolean })
    | undefined
}

/** Tracks one manager, detaching from its old connection whenever it opens another. */
export function observeEngineHealth(source: EngineHealthSource) {
  let steps = structuredClone(initialConnectingTypeGroupState)
  let immediateState: EngineConnectionState = {
    type: EngineConnectionStateType.Disconnected,
  }
  let internetConnected = true
  let webrtc = true
  let ping: number | undefined
  let error: IErrorType | undefined
  const state = signal<EngineHealth>({
    immediateState,
    internetConnected,
    steps,
    issues: { WebSocket: undefined, ICE: undefined, WebRTC: undefined },
    hasIssues: undefined,
    overallState: NetworkHealthState.Disconnected,
    error,
    ping,
  })
  const publish = () => {
    const groupIssue = (group: ConnectingTypeGroup) =>
      steps[group].reduce<boolean | undefined>(
        (issue, [, success]) =>
          issue === true || issue === undefined
            ? issue
            : success === undefined
              ? undefined
              : !success,
        false
      )
    const issues = {
      [ConnectingTypeGroup.WebSocket]: groupIssue(
        ConnectingTypeGroup.WebSocket
      ),
      [ConnectingTypeGroup.ICE]: webrtc
        ? groupIssue(ConnectingTypeGroup.ICE)
        : false,
      [ConnectingTypeGroup.WebRTC]: webrtc
        ? groupIssue(ConnectingTypeGroup.WebRTC)
        : false,
    }
    const hasIssues = issues.WebSocket || issues.ICE || issues.WebRTC
    let overallState = NetworkHealthState.Ok
    if (
      !internetConnected ||
      immediateState.type === EngineConnectionStateType.Disconnected
    )
      overallState = NetworkHealthState.Disconnected
    else if (
      immediateState.type === EngineConnectionStateType.Disconnecting ||
      hasIssues !== false
    )
      overallState = NetworkHealthState.Issue
    // Keep the legacy threshold: a smoothed round trip longer than roughly three frames is weak.
    else if (ping !== undefined && ping > ((16.6 * 3 + 16.6 * 2) / 2) * 1.25)
      overallState = NetworkHealthState.Weak
    state.value = {
      immediateState,
      internetConnected,
      steps,
      issues,
      hasIssues,
      error,
      ping: ping === undefined ? undefined : Math.trunc(ping),
      overallState,
    }
  }
  const onState = (event: Event) => {
    if (!(event instanceof CustomEvent)) return
    const next: EngineConnectionState = event.detail
    immediateState = next
    steps = structuredClone(steps)
    if (next.type === EngineConnectionStateType.Connecting) {
      internetConnected = true
      for (const group of Object.values(steps))
        for (const step of group)
          if (step[0] === next.value.type) step[1] = true
    } else if (next.type === EngineConnectionStateType.ConnectionEstablished) {
      internetConnected = true
      for (const group of Object.values(steps))
        for (const step of group) step[1] = true
      error = undefined
    } else if (next.type === EngineConnectionStateType.Disconnecting) {
      ping = undefined
      if (next.value.type === DisconnectingType.Error) {
        error = next.value.value
        for (const group of Object.values(steps))
          for (const step of group)
            if (step[0] === error.lastConnectingValue?.type) step[1] = false
      } else steps = structuredClone(initialConnectingTypeGroupState)
    } else if (next.type === EngineConnectionStateType.Disconnected) {
      steps = structuredClone(initialConnectingTypeGroupState)
      ping = undefined
    }
    publish()
  }
  const onPing = (event: Event) => {
    if (!(event instanceof CustomEvent) || typeof event.detail !== 'number')
      return
    // Retain the legacy smoothing so one slow reply does not flash a warning.
    const previous = ping ?? 0
    ping = ((previous + event.detail) / 2) * (2 / 11) + previous * (1 - 2 / 11)
    publish()
  }
  const onClosed = () =>
    onState(
      new CustomEvent('state', {
        detail: { type: EngineConnectionStateType.Disconnected },
      })
    )
  let detachConnection = () => {}
  const attach = () => {
    detachConnection()
    steps = structuredClone(initialConnectingTypeGroupState)
    ping = undefined
    error = undefined
    const connection = source.connection
    if (!connection) {
      onClosed()
      return
    }
    webrtc = connection.webrtc
    connection.addEventListener(
      EngineConnectionEvents.ConnectionStateChanged,
      onState
    )
    connection.addEventListener(EngineConnectionEvents.PingPongChanged, onPing)
    connection.addEventListener(EngineConnectionEvents.Closed, onClosed)
    detachConnection = () => {
      connection.removeEventListener(
        EngineConnectionEvents.ConnectionStateChanged,
        onState
      )
      connection.removeEventListener(
        EngineConnectionEvents.PingPongChanged,
        onPing
      )
      connection.removeEventListener(EngineConnectionEvents.Closed, onClosed)
    }
    onState(
      new CustomEvent('state', {
        detail: {
          type:
            source.isReady && connection.connected
              ? EngineConnectionStateType.ConnectionEstablished
              : EngineConnectionStateType.Fresh,
        },
      })
    )
  }
  const offline = () => {
    internetConnected = false
    onClosed()
  }
  source.addEventListener(EngineConnectionManagerEvents.EngineAvailable, attach)
  source.addEventListener(EngineConnectionManagerEvents.Offline, offline)
  attach()
  return {
    state,
    dispose: () => {
      detachConnection()
      source.removeEventListener(
        EngineConnectionManagerEvents.EngineAvailable,
        attach
      )
      source.removeEventListener(EngineConnectionManagerEvents.Offline, offline)
    },
  }
}
