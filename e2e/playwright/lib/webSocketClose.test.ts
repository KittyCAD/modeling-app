import { matchNativeWebSocketCloseBehavior } from '@e2e/playwright/lib/webSocketClose'
import { expect, it, vi } from 'vitest'

it('keeps page sends strict when only late incoming frames are discarded', () => {
  const { CONNECTING, OPEN, CLOSING, CLOSED } = WebSocket
  const receive = vi.fn()
  class MockSocket {
    static CLOSING = CLOSING
    readyState: number = CONNECTING
    _apiSendToPage(data: string) {
      receive(data)
    }
    send() {
      throw new Error('invalid page send')
    }
  }
  vi.stubGlobal('WebSocket', MockSocket)
  try {
    matchNativeWebSocketCloseBehavior({ incomingOnly: true })
    const socket = new MockSocket()
    socket._apiSendToPage('first')
    socket.readyState = OPEN
    socket._apiSendToPage('open')
    for (const state of [CLOSING, CLOSED]) {
      socket.readyState = state
      socket._apiSendToPage('late')
      expect(() => socket.send()).toThrow('invalid page send')
    }
    expect(receive.mock.calls).toEqual([['first'], ['open']])
  } finally {
    vi.unstubAllGlobals()
  }
})
