import { expect, it } from 'vitest'
import {
  observeEngineHealth,
  NetworkHealthState,
} from '@src/lib/engineConnection/health'
import {
  ConnectingType,
  ConnectionError,
  DisconnectingType,
  initialConnectingTypeGroupState,
  EngineConnectionEvents,
  EngineConnectionManagerEvents,
  EngineConnectionStateType,
} from '@src/lib/engineConnection/utils'

function engine(webrtc = true) {
  const connection = Object.assign(new EventTarget(), {
    webrtc,
    connected: true,
  })
  const source = Object.assign(new EventTarget(), { connection, isReady: true })
  const observer = observeEngineHealth(source)
  const state = (type: EngineConnectionStateType) =>
    connection.dispatchEvent(
      new CustomEvent(EngineConnectionEvents.ConnectionStateChanged, {
        detail: { type },
      })
    )
  return { source, connection, ...observer, changeState: state }
}
it.each([true, false])(
  'recognizes an already-open engine (WebRTC: %s) without waiting for startup events',
  (webrtc) => {
    const health = engine(webrtc)
    expect(health.state.value.overallState).toBe(NetworkHealthState.Ok)
    expect(health.state.value.issues.WebSocket).toBe(false)
    health.dispose()
  }
)
it('keeps separate views independent and ignores events from replaced and disposed connections', () => {
  const first = engine()
  const sibling = engine(false)
  first.changeState(EngineConnectionStateType.Disconnected)
  expect(first.state.value.overallState).toBe(NetworkHealthState.Disconnected)
  expect(sibling.state.value.overallState).toBe(NetworkHealthState.Ok)
  first.source.connection = Object.assign(new EventTarget(), {
    webrtc: false,
    connected: true,
  })
  first.source.dispatchEvent(
    new Event(EngineConnectionManagerEvents.EngineAvailable)
  )
  expect(first.state.value.overallState).toBe(NetworkHealthState.Ok)
  first.changeState(EngineConnectionStateType.Disconnected)
  expect(first.state.value.overallState).toBe(NetworkHealthState.Ok)
  first.dispose()
  first.source.connection.dispatchEvent(
    new Event(EngineConnectionEvents.Closed)
  )
  expect(first.state.value.overallState).toBe(NetworkHealthState.Ok)
  sibling.dispose()
})
it('clears latency when a connection closes and starts fresh after reconnect', () => {
  const health = engine()
  for (let i = 0; i < 40; i++)
    health.connection.dispatchEvent(
      new CustomEvent(EngineConnectionEvents.PingPongChanged, { detail: 300 })
    )
  expect(health.state.value.overallState).toBe(NetworkHealthState.Weak)
  health.connection.dispatchEvent(new Event(EngineConnectionEvents.Closed))
  expect(health.state.value.ping).toBeUndefined()
  expect(health.state.value.overallState).toBe(NetworkHealthState.Disconnected)
  health.source.dispatchEvent(
    new Event(EngineConnectionManagerEvents.EngineAvailable)
  )
  expect(health.state.value.overallState).toBe(NetworkHealthState.Ok)
  health.dispose()
})

it('tracks streamed startup steps and reports an engine error independently of internet availability', () => {
  const connection = Object.assign(new EventTarget(), {
    webrtc: true,
    connected: false,
  })
  const source = Object.assign(new EventTarget(), {
    connection,
    isReady: false,
  })
  const health = observeEngineHealth(source)
  const change = (detail: unknown) =>
    connection.dispatchEvent(
      new CustomEvent(EngineConnectionEvents.ConnectionStateChanged, { detail })
    )
  try {
    expect(health.state.value.overallState).toBe(NetworkHealthState.Issue)
    // Streaming startup emits individual steps rather than an aggregate established event.
    for (const group of Object.values(initialConnectingTypeGroupState))
      for (const [type] of group)
        change({ type: EngineConnectionStateType.Connecting, value: { type } })
    expect(health.state.value.overallState).toBe(NetworkHealthState.Ok)
    change({
      type: EngineConnectionStateType.Disconnecting,
      value: {
        type: DisconnectingType.Error,
        value: {
          error: ConnectionError.DataChannelError,
          lastConnectingValue: { type: ConnectingType.DataChannelEstablished },
        },
      },
    })
    expect(health.state.value.overallState).toBe(NetworkHealthState.Issue)
    expect(health.state.value.issues.WebRTC).toBe(true)
    expect(health.state.value.error?.error).toBe(
      ConnectionError.DataChannelError
    )
    expect(health.state.value.internetConnected).toBe(true)
    source.dispatchEvent(new Event(EngineConnectionManagerEvents.Offline))
    expect(health.state.value.overallState).toBe(
      NetworkHealthState.Disconnected
    )
  } finally {
    health.dispose()
  }
})
