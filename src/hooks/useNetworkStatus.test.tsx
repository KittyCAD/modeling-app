import { act, renderHook } from '@testing-library/react'
import { expect, it } from 'vitest'
import { useNetworkStatus } from '@src/hooks/useNetworkStatus'
import {
  EngineConnectionEvents,
  EngineConnectionManagerEvents,
} from '@src/lib/engineConnection/utils'

it('updates ping independently while retaining the wider network context until its status changes', () => {
  const connection = Object.assign(new EventTarget(), {
    connected: true,
    webrtc: false,
  })
  const source = Object.assign(new EventTarget(), {
    connection,
    isReady: true,
  })
  const { result, unmount } = renderHook(() => useNetworkStatus(source))
  const connected = result.current.status
  expect(result.current.ping).toBeUndefined()
  act(() => {
    connection.dispatchEvent(
      new CustomEvent(EngineConnectionEvents.PingPongChanged, { detail: 22 })
    )
  })
  expect(result.current.ping).toBeGreaterThan(0)
  expect(result.current.status).toBe(connected)
  act(() => {
    source.dispatchEvent(new Event(EngineConnectionManagerEvents.Offline))
  })
  expect(result.current.status).not.toBe(connected)
  expect(result.current.status.internetConnected).toBe(false)
  unmount()
})
