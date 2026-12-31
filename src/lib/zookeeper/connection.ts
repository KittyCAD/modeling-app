import { isOffline } from '@src/lib/networkStatus'

/** Any incoming frame proves liveness. Give a large upload time to drain
 * before expecting the server to answer a ping. */
export function heartbeat(
  socket: WebSocket,
  signal: AbortSignal,
  lost: (error: Error) => void
) {
  let last = Date.now()
  let queued = 0
  let drainedAt = last
  let startedAt = last
  const timer = setInterval(() => {
    const amount = socket.bufferedAmount
    if (amount && !queued) startedAt = Date.now()
    if (amount < queued || (!queued && amount)) drainedAt = last = Date.now()
    if (
      amount &&
      (Date.now() - drainedAt >= 30000 || Date.now() - startedAt >= 120000)
    ) {
      lost(
        new Error(
          'Upload timed out. Check the last reply before sending again.'
        )
      )
      return
    }
    queued = amount
    if (Date.now() - last >= 30000) {
      lost(
        new Error('Connection timed out. Reconnect to check the last reply.')
      )
      return
    }
    if (!amount && socket.readyState === 1) {
      try {
        socket.send(JSON.stringify({ type: 'ping' }))
      } catch {
        lost(new Error('Connection interrupted.'))
      }
    }
  }, 5000)
  signal.addEventListener('abort', () => clearInterval(timer), { once: true })
  return () => {
    last = Date.now()
  }
}

/** Only reconnect to read an existing conversation. A short-lived successful
 * handshake shouldn't let a flapping connection retry indefinitely. */
export function historyRecovery(reopen: (signal: AbortSignal) => void) {
  const delays = [2000, 5000, 15000]
  let attempts = 0
  let readyAt: number | undefined
  let waiting: AbortController | undefined
  function cancel() {
    waiting?.abort()
    waiting = undefined
  }
  return {
    reset() {
      cancel()
      attempts = 0
      readyAt = undefined
    },
    ready() {
      readyAt = Date.now()
    },
    schedule() {
      cancel()
      if (readyAt !== undefined && Date.now() - readyAt >= 30000) attempts = 0
      readyAt = undefined
      const delay = delays[attempts]
      if (delay === undefined) return
      waiting = new AbortController()
      const { signal } = waiting
      function retry() {
        if (signal.aborted) return
        if (isOffline()) {
          window.addEventListener('online', retry, { once: true, signal })
          return
        }
        attempts++
        reopen(signal)
      }
      const timer = setTimeout(retry, delay)
      signal.addEventListener('abort', () => clearTimeout(timer), {
        once: true,
      })
    },
    cancel,
  }
}
