import { encode } from '@msgpack/msgpack'
import { signal } from '@preact/signals-core'
import { isRecord, uuidv4 } from '@src/lib/utils'
import type { TessellationResponse } from '@src/clientSideScene/localRenderer/nativeBrep/protocol'

type Frame = {
  request_id: number
  path: string
  code: string
  snapshot?: Uint8Array
  error?: string
  progressive?: boolean
}
export type Display = Omit<Frame, 'snapshot' | 'request_id'> & {
  mesh: Exclude<TessellationResponse, { error: string }>
}
/** Owned by a single project controller. Each prompt gets its own feed and worker. */
export function createFollowSession() {
  const available = signal<WebSocket>()
  const following = signal(true)
  const running = signal(false)
  const stopping = signal(false)
  const handingOff = signal(false)
  const display = signal<Display | null>(null)
  const notice = signal('')
  let turn:
    | {
        socket: WebSocket
        id: string
        dispose: () => void
      }
    | undefined
  let worker: Worker | undefined
  let revision = 0
  let meshing = false
  let workerFailed = false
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
    workerFailed = false
    requested = undefined
    display.value = null
    notice.value = ''
  }

  function requestPreview(action: 'latest' | 'next') {
    if (
      !following.peek() ||
      stopping.peek() ||
      meshing ||
      requested !== undefined ||
      turn?.socket.readyState !== WebSocket.OPEN
    )
      return

    requested = ++nextRequestId
    console.info('[Follow preview] requested', action, requested)
    sendControl(action, requested)
  }

  function sendControl(action: string, requestId?: number) {
    if (turn?.socket.readyState !== WebSocket.OPEN) return
    turn.socket.send(
      encode({
        type: 'follow_preview',
        turn_id: turn.id,
        action,
        request_id: requestId,
      })
    )
  }

  function setFollow(value: boolean) {
    following.value = value
    if (value) {
      requestPreview('latest')
    } else {
      clear()
      sendControl('pause')
    }
  }

  function requestStop(socket: WebSocket) {
    if (turn?.socket !== socket || stopping.peek()) return
    stopping.value = true
    clear()
    sendControl('pause')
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
    stopping.value = false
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
    const workerFailedToRun = () => {
      if (id !== revision) return
      revision++
      notice.value = 'Could not load preview worker'
      worker?.terminate()
      worker = undefined
      meshing = false
      if (!workerFailed) {
        workerFailed = true
        requestPreview('next')
      } else {
        sendControl('pause')
      }
    }
    try {
      worker ??= new Worker(
        new URL(
          '../../clientSideScene/localRenderer/nativeBrep/worker.ts',
          import.meta.url
        ),
        { type: 'module' }
      )
    } catch {
      workerFailedToRun()
      return
    }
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
      workerFailed = false
      if (!('error' in data) && frame.progressive === false) {
        // Let the completed module and its camera fit reach the screen.
        nextPreviewTimer = setTimeout(() => requestPreview('next'), 350)
      } else {
        requestPreview('next')
      }
    }
    worker.onerror = workerFailedToRun
    meshing = true
    try {
      worker.postMessage({ id, snapshot, refinement: 0 })
    } catch {
      workerFailedToRun()
    }
  }
  function start(socket: WebSocket) {
    if (available.peek() !== socket || socket.readyState !== WebSocket.OPEN)
      return
    finish()
    handingOff.value = false
    const id = uuidv4()
    const stop = () => {
      if (turn?.id === id) finish(socket)
    }
    let releaseWrites: () => void = () => {}
    writesReady = new Promise<void>((resolve) => {
      releaseWrites = resolve
    })
    turn = {
      socket,
      id,
      dispose() {
        socket.removeEventListener('close', stop)
        releaseWrites()
      },
    }
    socket.addEventListener('close', stop, { once: true })
    running.value = true
    return { follow_preview: id }
  }

  function handleMessage(socket: WebSocket, message: unknown) {
    if (!isRecord(message)) return false
    if (message.type === 'follow_preview_available') {
      available.value = socket
      socket.addEventListener(
        'close',
        () => {
          if (available.peek() === socket) available.value = undefined
        },
        { once: true }
      )
      return true
    }
    if (!isRecord(message.follow_preview)) return false
    const frame = message.follow_preview
    if (
      turn?.socket === socket &&
      frame.turn_id === turn.id &&
      following.peek() &&
      typeof frame.request_id === 'number' &&
      typeof frame.path === 'string' &&
      (frame.code === undefined || typeof frame.code === 'string') &&
      (frame.snapshot === undefined || frame.snapshot instanceof Uint8Array)
    ) {
      receive({
        request_id: frame.request_id,
        path: frame.path,
        code: typeof frame.code === 'string' ? frame.code : '',
        snapshot: frame.snapshot,
        error: typeof frame.error === 'string' ? frame.error : undefined,
        progressive: frame.progressive === true,
      })
    }
    return true
  }

  return {
    available,
    following,
    running,
    stopping,
    handingOff,
    display,
    notice,
    setFollow,
    start,
    handleMessage,
    requestFirst: () => requestPreview('latest'),
    finish,
    requestStop,
    waitForWrites: () => writesReady,
  }
}

export type FollowSession = ReturnType<typeof createFollowSession>
