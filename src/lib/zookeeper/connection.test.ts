import { heartbeat } from '@src/lib/zookeeper/connection'
import { expect, it, vi } from 'vitest'

it.each([
  ['stalled', 35000],
  ['slow', 125000],
] as const)(
  'bounds a %s upload even when incoming frames continue',
  (speed, deadline) => {
    vi.useFakeTimers()
    const lifetime = new AbortController()
    try {
      let bytes = 500
      const lost = vi.fn()
      const received = heartbeat(
        {
          get bufferedAmount() {
            return bytes
          },
        } as WebSocket,
        lifetime.signal,
        lost
      )
      for (let elapsed = 0; elapsed < deadline; elapsed += 5000) {
        expect(lost).not.toHaveBeenCalled()
        if (speed === 'slow') bytes--
        received()
        vi.advanceTimersByTime(5000)
      }
      expect(lost).toHaveBeenCalledOnce()
    } finally {
      lifetime.abort()
      vi.useRealTimers()
    }
  }
)
