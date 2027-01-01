export function matchNativeWebSocketCloseBehavior({
  incomingOnly = false,
} = {}) {
  function patchMock(constructor: typeof WebSocket) {
    const prototype = constructor.prototype as WebSocket & {
      _apiSendToPage?: WebSocket['send']
    }
    const sendToPage = prototype._apiSendToPage
    if (!sendToPage) return false

    // Playwright 1.60 throws for late traffic that native WebSockets discard.
    function discardLateFrames(forward: WebSocket['send']): WebSocket['send'] {
      return function (this: WebSocket, data) {
        if (this.readyState < WebSocket.CLOSING) forward.call(this, data)
      }
    }
    if (!incomingOnly) {
      // eslint-disable-next-line @typescript-eslint/unbound-method -- The wrapper calls send with the socket as its receiver.
      prototype.send = discardLateFrames(prototype.send)
    }
    prototype._apiSendToPage = discardLateFrames(sendToPage)
    return true
  }

  const constructor = window.WebSocket
  if (patchMock(constructor)) return

  // Playwright may inject its replacement after this init script runs.
  Object.defineProperty(window, 'WebSocket', {
    configurable: true,
    get: () => constructor,
    set(replacement: typeof WebSocket) {
      patchMock(replacement)
      Object.defineProperty(window, 'WebSocket', {
        configurable: true,
        writable: true,
        value: replacement,
      })
    },
  })
}
