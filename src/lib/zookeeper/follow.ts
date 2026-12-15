import { decode } from '@msgpack/msgpack'
import { signal } from '@preact/signals-core'
import type { TessellationResponse } from '@src/clientSideScene/localRenderer/nativeBrep/protocol'

type View = {
  up: number[]
  center: number[]
  vantage: number[]
  fit?: boolean
}
type Frame = {
  request_id: number
  path: string
  code: string
  camera?: View
  snapshot?: Uint8Array
  error?: string
  progressive?: boolean
}
export type Display = Omit<Frame, 'snapshot' | 'request_id'> & {
  mesh: Exclude<TessellationResponse, { error: string }>
}
/** Owned by a single project controller. Each prompt gets its own feed and worker. */
export function createFollowSession() {
  const following = signal(true)
  const cameraFollow = signal(true)
  const delaySeconds = signal(15)
  const running = signal(false)
  const handingOff = signal(false)
  const display = signal<Display | null>(null)
  const notice = signal('')
  let turn:
    | {
        socket: WebSocket
        feed: WebSocket
        dispose: () => void
      }
    | undefined
  let worker: Worker | undefined
  let revision = 0
  let meshing = false
  let nextPreviewTimer: ReturnType<typeof setTimeout> | undefined
  let nextRequestId = 0
  let requested: number | undefined
  let writesReady = Promise.resolve()

  function clear() {
    clearTimeout(nextPreviewTimer)
    nextPreviewTimer = undefined
    revision++
    worker?.terminate()
    worker = undefined
    meshing = false
    requested = undefined
    display.value = null
    notice.value = ''
  }

  function requestPreview(action: 'latest' | 'next') {
    if (
      !following.peek() ||
      meshing ||
      requested !== undefined ||
      turn?.feed.readyState !== WebSocket.OPEN
    )
      return

    requested = ++nextRequestId
    console.info('[Follow preview] requested', action, requested)
    turn.feed.send(`${action}:${requested}`)
  }

  function setFollow(value: boolean) {
    following.value = value
    if (value) {
      requestPreview('latest')
    } else {
      clear()
      if (turn?.feed.readyState === WebSocket.OPEN) turn.feed.send('pause')
    }
  }

  function finish(socket?: WebSocket, keepPreview = false) {
    if (!turn || (socket && turn.socket !== socket)) return
    const previous = turn
    turn = undefined
    previous.dispose()
    handingOff.value =
      keepPreview && following.peek() && display.peek() !== null
    console.info('[Follow preview] turn ended', {
      keepPreview: handingOff.peek(),
    })
    running.value = false
    clear()
  }

  function receive(frame: Frame) {
    const { request_id, snapshot, ...details } = frame
    if (request_id !== requested) return
    requested = undefined
    notice.value = frame.error ? `${frame.path} · ${frame.error}` : ''
    if (!snapshot) {
      requestPreview('next')
      return
    }
    const started = performance.now()
    console.info(
      '[Follow preview] meshing',
      details.path,
      request_id,
      snapshot.byteLength
    )
    const id = ++revision
    worker ??= new Worker(
      new URL(
        '../../clientSideScene/localRenderer/nativeBrep/worker.ts',
        import.meta.url
      ),
      { type: 'module' }
    )
    worker.onmessage = ({ data }: MessageEvent<TessellationResponse>) => {
      if (id !== revision || data.id !== id) {
        return
      }
      console.info(
        '[Follow preview] meshed',
        frame.path,
        request_id,
        Math.round(performance.now() - started),
        'error' in data ? data.error : data.positions.length / 9
      )
      if ('error' in data) {
        notice.value = `${frame.path} · ${data.error}`
      } else {
        display.value = { ...details, mesh: data }
      }
      meshing = false
      if (!('error' in data) && frame.progressive === false) {
        // Let the completed module and its camera fit reach the screen.
        nextPreviewTimer = setTimeout(() => requestPreview('next'), 350)
      } else {
        requestPreview('next')
      }
    }
    worker.onerror = () => {
      if (id !== revision) return
      notice.value = 'Could not load preview worker'
      worker?.terminate()
      worker = undefined
      meshing = false
    }
    meshing = true
    worker.postMessage({ id, snapshot, refinement: 0 })
  }
  async function start(socket: WebSocket, signal?: AbortSignal) {
    if (
      !import.meta.env.DEV ||
      signal?.aborted ||
      socket.readyState !== WebSocket.OPEN ||
      !socket.url ||
      !['127.0.0.1', 'localhost'].includes(new URL(socket.url).hostname)
    ) {
      return {}
    }
    finish()
    handingOff.value = false
    const feed = new WebSocket(new URL('/ws/ml/follow', socket.url))
    feed.binaryType = 'arraybuffer'
    let releaseWrites: () => void = () => {}
    let settleHandshake: (key?: string) => void = () => {}
    const stop = () => {
      if (turn === next) finish()
    }
    const next = {
      socket,
      feed,
      dispose() {
        socket.removeEventListener('close', stop)
        signal?.removeEventListener('abort', stop)
        feed.onmessage = null
        feed.onerror = null
        feed.onclose = null
        feed.close()
        settleHandshake()
        releaseWrites()
      },
    }
    turn = next
    socket.addEventListener('close', stop, { once: true })
    signal?.addEventListener('abort', stop, { once: true })
    feed.onclose = stop

    const key = await new Promise<string | undefined>((resolve) => {
      const timeout = setTimeout(stop, 2500)
      settleHandshake = (key) => {
        clearTimeout(timeout)
        resolve(key)
      }
      feed.onmessage = ({ data }) => {
        if (typeof data === 'string') settleHandshake(data)
      }
      feed.onerror = stop
    })
    signal?.removeEventListener('abort', stop)
    if (turn !== next) return {}
    if (!key || signal?.aborted || socket.readyState !== WebSocket.OPEN) {
      stop()
      return {}
    }
    writesReady = new Promise<void>((resolve) => {
      releaseWrites = resolve
    })
    running.value = true
    feed.onmessage = ({ data }) => {
      if (turn === next && following.value) {
        receive(decode(new Uint8Array(data)) as Frame)
      }
    }
    setFollow(following.value)
    return { follow_id: key }
  }

  return {
    following,
    cameraFollow,
    delaySeconds,
    running,
    handingOff,
    display,
    notice,
    setFollow,
    start,
    finish,
    waitForWrites: () => writesReady,
  }
}

export type FollowSession = ReturnType<typeof createFollowSession>
