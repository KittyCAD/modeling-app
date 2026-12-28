import { signal } from '@preact/signals-core'
import {
  type CustomIconName,
  isCustomIconName,
} from '@src/components/CustomIcon'
import { Socket } from '@src/lib/socket'
import { isArray } from '@src/lib/utils'
import { withZookeeperWebSocketURL } from '@src/lib/withBaseURL'
import { decodeZookeeperSocketMessage } from '@src/lib/zookeeper/replayProtocol'

export type MlCopilotModeId = string

export interface MlCopilotModeOption {
  id: MlCopilotModeId
  label: string
  description: string
  icon: CustomIconName
  disabled: boolean
}

type MlCopilotModesResult = {
  defaultMode?: MlCopilotModeId
  modeOptions: MlCopilotModeOption[]
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function toMlCopilotModeOption(value: unknown): MlCopilotModeOption | null {
  if (typeof value !== 'object' || value === null) return null

  const candidate = value as {
    id?: unknown
    label?: unknown
    description?: unknown
    icon?: unknown
    disabled?: unknown
  }

  if (
    !isNonEmptyString(candidate.id) ||
    typeof candidate.label !== 'string' ||
    typeof candidate.description !== 'string'
  )
    return null

  if (!isCustomIconName(candidate.icon)) {
    console.warn(
      `Discarding ml copilot mode option with unrecognized icon: ${String(candidate.icon)}`
    )
    return null
  }

  return {
    id: candidate.id,
    label: candidate.label,
    description: candidate.description,
    icon: candidate.icon,
    disabled: candidate.disabled === true,
  }
}

export function parseMlCopilotModesResult(
  response: unknown
): MlCopilotModesResult | null {
  if (typeof response !== 'object' || response === null) return null

  const envelope = response as { modes_response?: unknown }
  const modesResponse = envelope.modes_response
  if (typeof modesResponse !== 'object' || modesResponse === null) return null

  const candidate = modesResponse as {
    default_mode?: unknown
    modes?: unknown
  }
  if (!isArray(candidate.modes)) return null

  const modeOptions = candidate.modes
    .map(toMlCopilotModeOption)
    .filter((option): option is MlCopilotModeOption => option !== null)

  if (modeOptions.length === 0) {
    console.warn(
      'modes_response contained no usable mode options; no mode selector will be shown'
    )
  }

  return {
    defaultMode: isNonEmptyString(candidate.default_mode)
      ? candidate.default_mode
      : undefined,
    modeOptions,
  }
}

const listModes = JSON.stringify({ type: 'list_modes' })
const timeoutMs = 10_000

export type ReasoningModes = ReturnType<typeof createReasoningModes>

/** One lookup per signed-in session. Project sockets stay owned by their actors. */
export function createReasoningModes() {
  const current = signal<MlCopilotModesResult>()
  const projects = new Set<WebSocket>()
  let pending: WebSocket | undefined
  let timeout: ReturnType<typeof setTimeout> | undefined
  let home: AbortController | undefined
  let disposed = false

  function requestFromProject() {
    if (home || pending || disposed || current.peek()) return
    for (const socket of projects) {
      if (socket.readyState !== WebSocket.OPEN) continue
      pending = socket
      // zds-performance-exception: network-deadline -- Try the next project socket if the mode request stalls.
      timeout = setTimeout(() => remove(socket), timeoutMs)
      socket.send(listModes)
      return
    }
  }

  function remove(socket: WebSocket) {
    projects.delete(socket)
    if (pending !== socket) return
    clearTimeout(timeout)
    pending = undefined
    requestFromProject()
  }

  function finish(result: MlCopilotModesResult) {
    clearTimeout(timeout)
    pending = undefined
    projects.clear()
    current.value = result
    home?.abort()
  }

  function loadFromHome(token: string) {
    if (!token || home || pending || disposed || current.peek()) return
    // list_modes is only available over the Zookeeper WebSocket.
    const abort = new AbortController()
    home = abort
    let socket: WebSocket | undefined
    // zds-performance-exception: network-deadline -- Abort a stalled Home mode lookup.
    const timer = setTimeout(() => abort.abort(), timeoutMs)
    abort.signal.addEventListener('abort', () => {
      clearTimeout(timer)
      socket?.close()
      home = undefined
      requestFromProject()
    })
    void Socket(WebSocket, withZookeeperWebSocketURL(), token, abort.signal)
      .then((ws) => {
        if (abort.signal.aborted) {
          ws.close()
          return
        }
        socket = ws
        ws.binaryType = 'arraybuffer'
        ws.addEventListener('close', () => abort.abort())
        ws.addEventListener('message', (event) => {
          if (abort.signal.aborted) return
          try {
            const message: unknown =
              typeof event.data === 'string'
                ? JSON.parse(event.data)
                : decodeZookeeperSocketMessage(new Uint8Array(event.data))
            const result = parseMlCopilotModesResult(message)
            if (result) finish(result)
          } catch {
            abort.abort()
          }
        })
        ws.send(listModes)
      })
      .catch(() => abort.abort())
  }

  return {
    current,
    loadFromHome,
    connectProject(ws: WebSocket) {
      if (disposed || current.peek()) return
      projects.add(ws)
      ws.addEventListener('close', () => remove(ws), { once: true })
      requestFromProject()
    },
    receive(ws: WebSocket, result: MlCopilotModesResult) {
      if (pending === ws) finish(result)
    },
    dispose() {
      disposed = true
      clearTimeout(timeout)
      pending = undefined
      projects.clear()
      home?.abort()
      current.value = undefined
    },
  }
}
