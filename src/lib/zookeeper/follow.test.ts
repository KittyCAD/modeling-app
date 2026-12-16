import { decode } from '@msgpack/msgpack'
import { createFollowSession } from '@src/lib/zookeeper/follow'
import { expect, it, vi } from 'vitest'

it('requests another preview after a worker crashes', () => {
  const worker = {
    postMessage: vi.fn(),
    terminate: vi.fn(),
    onerror: undefined as (() => void) | undefined,
  }
  vi.stubGlobal(
    'Worker',
    vi.fn(function () {
      return worker
    })
  )
  const connection = new EventTarget()
  const send = vi.fn()
  const socket = Object.assign(connection, {
    readyState: WebSocket.OPEN,
    send,
  }) as unknown as WebSocket
  const follow = createFollowSession()
  try {
    follow.handleMessage(socket, { type: 'follow_preview_available' })
    const turn = follow.start(socket)
    follow.requestFirst()
    follow.handleMessage(socket, {
      follow_preview: {
        turn_id: turn?.follow_preview,
        request_id: 1,
        path: 'main.kcl',
        code: '',
        snapshot: new Uint8Array([1]),
      },
    })
    worker.onerror?.()
    expect(worker.terminate).toHaveBeenCalledOnce()
    expect(send).toHaveBeenCalledTimes(2)
    expect(decode(send.mock.calls[1][0])).toMatchObject({
      action: 'next',
      request_id: 2,
    })
  } finally {
    follow.finish()
    vi.unstubAllGlobals()
  }
})
