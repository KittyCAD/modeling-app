import { deepStrictEqual } from 'node:assert'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import type { WebSocketRequest, WebSocketResponse } from '@kittycad/lib'
import { decode, encode } from '@msgpack/msgpack'
import type { Page, TestInfo } from '@playwright/test'
import { binaryToUuid, isArray } from '@src/lib/utils'
import { decompress } from 'fzstd'

type Frame = { from: 'client' | 'engine'; wire: string; binary?: true }
type Session = Frame[]
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
const endpoint = '**/ws/modeling/commands**'

function unpack(frame: Frame): unknown {
  if (!frame.binary) {
    return JSON.parse(frame.wire)
  }
  const data = Buffer.from(frame.wire, 'base64')
  const compressed =
    frame.from === 'engine' &&
    data.length >= 4 &&
    data.readUInt32LE(0) === 0xfd2fb528
  return decode(compressed ? decompress(data) : data)
}

function pack(from: Frame['from'], data: string | Buffer): Frame {
  if (typeof data !== 'string') {
    return { from, binary: true, wire: data.toString('base64') }
  }
  const value = JSON.parse(data)
  return {
    from,
    wire: JSON.stringify(
      value.type === 'headers' ? { type: 'headers' } : value
    ),
  }
}

function payloadType(frame: Frame): string | undefined {
  if (frame.binary) {
    return undefined
  }
  const data = JSON.parse(frame.wire)
  return data.resp?.type ?? data.type
}

function previewRequestId(frame: Frame): string | undefined {
  if (frame.from !== 'client' || frame.binary) return undefined
  const { type, request_id } = JSON.parse(frame.wire)
  if (type === 'preview_export' && typeof request_id === 'string') {
    return request_id
  }
}

function previewUnavailable(id: string) {
  return JSON.stringify({
    success: false,
    request_id: id,
    errors: [
      {
        error_code: 'invalid_json',
        message: 'unknown variant `preview_export`',
      },
    ],
  })
}

class CassetteMismatch extends Error {}

// Keep the cursor across teardown checks so large geometry replies are decoded once.
function trackSession(frames: Session) {
  const pending = new Map<string, string>()
  let executing = false
  let index = 0
  return () => {
    while (index < frames.length) {
      const frame = frames[index++]
      if (frame.from === 'engine') {
        const reply = unpack(frame) as WebSocketResponse
        if (reply.request_id) {
          pending.delete(binaryToUuid(reply.request_id))
        }
        continue
      }
      const message = unpack(frame) as WebSocketRequest
      if (message.type === 'modeling_cmd_req') {
        const command = message.cmd.type
        pending.set(message.cmd_id, command)
        if (command === 'begin_execution') {
          executing = true
        }
        if (command === 'end_execution') {
          executing = false
        }
      } else if (
        message.type === 'modeling_cmd_batch_req' &&
        message.responses
      ) {
        pending.set(message.batch_id, message.type)
      }
    }
    for (const [id, command] of pending) {
      return `missing response to ${command} (${id})`
    }
    return executing ? 'missing end_execution' : undefined
  }
}

async function readIfPresent(filename: string) {
  return readFile(filename, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') {
      throw error
    }
    return undefined
  })
}

function rememberPlanes(planes: Set<string>, request: WebSocketRequest) {
  if (request.type !== 'modeling_cmd_batch_req') {
    return
  }
  for (const item of request.requests) {
    if (item.cmd.type === 'make_plane') {
      planes.add(item.cmd_id)
    }
  }
}

function planeVisibilityId(
  frame: Frame,
  isPlane: (id: string) => boolean
): string | undefined {
  if (frame.from !== 'client' || frame.binary) {
    return undefined
  }
  const data = JSON.parse(frame.wire)
  if (
    data.type === 'modeling_cmd_req' &&
    data.cmd?.type === 'object_visible' &&
    isPlane(data.cmd.object_id)
  ) {
    return data.cmd_id
  }
  if (
    data.type === 'modeling_cmd_batch_req' &&
    data.requests.length > 0 &&
    data.requests.every(
      (request: { cmd: { type: string; object_id: string } }) =>
        request.cmd.type === 'object_visible' && isPlane(request.cmd.object_id)
    )
  ) {
    return data.batch_id
  }
  return undefined
}

function isSelectionCommand(frame: Frame) {
  if (frame.from !== 'client' || frame.binary) {
    return false
  }
  const type = JSON.parse(frame.wire).cmd?.type
  return (
    type === 'select_clear' ||
    type === 'select_add' ||
    type === 'select_get' ||
    type === 'set_selection_filter'
  )
}

function commandName(frame: Frame): string {
  const message = unpack(frame) as { type?: string; cmd?: { type: string } }
  return message.cmd?.type ?? message.type ?? 'unknown'
}

type EmptySelectionCommand = 'select_clear' | 'select_add' | 'select_get'

function filterRequest(frame: Frame) {
  if (frame.from !== 'client' || frame.binary) return undefined
  const { cmd_id: id, ...request } = JSON.parse(frame.wire)
  if (
    request.type !== 'modeling_cmd_req' ||
    request.cmd?.type !== 'set_selection_filter' ||
    !isArray(request.cmd.filter) ||
    typeof id !== 'string' ||
    !uuid.test(id)
  )
    return undefined
  return { id, key: JSON.stringify(request) }
}

function emptySelectionRequest(frame: Frame) {
  if (frame.from !== 'client' || frame.binary) {
    return undefined
  }
  const { type, cmd_id: id, cmd } = JSON.parse(frame.wire)
  if (
    type !== 'modeling_cmd_req' ||
    typeof id !== 'string' ||
    !uuid.test(id) ||
    !cmd
  ) {
    return undefined
  }
  if (
    ((cmd.type === 'select_clear' || cmd.type === 'select_get') &&
      Object.keys(cmd).length === 1) ||
    (cmd.type === 'select_add' &&
      Object.keys(cmd).length === 2 &&
      isArray(cmd.entities) &&
      cmd.entities.length === 0)
  ) {
    return { id, type: cmd.type as EmptySelectionCommand }
  }
  return undefined
}

function selectionReply(
  type: EmptySelectionCommand | 'set_selection_filter',
  id: string
) {
  return {
    success: true,
    request_id: id,
    resp: {
      type: 'modeling',
      data: {
        modeling_response: {
          type,
          data: type === 'select_get' ? { entity_ids: [] } : {},
        },
      },
    },
  }
}

// An initially empty scene can synchronize its empty selection after its first
// execution. Leaving that exchange in the transcript makes the next execution
// depend on whether CodeMirror emitted a selection update during setup.
function emptyStartupSelection(frames: Session) {
  const requests = new Map<
    string,
    { index: number; type: EmptySelectionCommand | 'set_selection_filter' }
  >()
  // The same filter sometimes arrives twice before the second execution. Keep the
  // first exchange mandatory and only fold repeats with a successful reply.
  let startupFilter: string | undefined
  let opened = false
  let finishedEmptyExecution = false
  let end = 0

  for (const [index, frame] of frames.entries()) {
    if (frame.from !== 'client') {
      continue
    }
    if (frame.binary) {
      break
    }
    const message = JSON.parse(frame.wire)
    const type = message.cmd?.type ?? message.type
    switch (type) {
      case 'headers':
      case 'ping':
        break
      case 'begin_execution':
        if (opened) {
          end = index
        }
        opened = true
        break
      case 'end_execution':
        if (opened) {
          finishedEmptyExecution = true
        }
        break
      case 'set_kcl_version':
      case 'set_default_system_properties':
      case 'object_visible':
        break
      case 'set_selection_filter': {
        if (!finishedEmptyExecution) break
        const filter = filterRequest(frame)
        if (!filter) return undefined
        if (startupFilter === undefined) startupFilter = filter.key
        else if (startupFilter !== filter.key) return undefined
        else requests.set(filter.id, { index, type: 'set_selection_filter' })
        break
      }
      case 'modeling_cmd_batch_req':
        if (
          !message.requests.every(
            (item: { cmd: { type: string } }) =>
              item.cmd.type === 'make_plane' ||
              item.cmd.type === 'object_visible'
          )
        ) {
          return undefined
        }
        break
      default: {
        const request = finishedEmptyExecution && emptySelectionRequest(frame)
        if (!request) {
          return undefined
        }
        requests.set(request.id, { index, type: request.type })
      }
    }
    if (end) {
      break
    }
  }
  if (!end || !finishedEmptyExecution) {
    return undefined
  }

  const indices = new Set([...requests.values()].map(({ index }) => index))
  for (const [index, frame] of frames.entries()) {
    if (frame.from !== 'engine' || frame.binary) {
      continue
    }
    const reply = JSON.parse(frame.wire)
    const request = requests.get(reply.request_id)
    if (!request) {
      continue
    }
    try {
      deepStrictEqual(reply, selectionReply(request.type, reply.request_id))
    } catch {
      return undefined
    }
    indices.add(index)
    requests.delete(reply.request_id)
  }
  return requests.size === 0 ? { indices, end, startupFilter } : undefined
}

function prepareReplay(frames: Session) {
  const incomplete = trackSession(frames)()
  if (incomplete) {
    throw new CassetteMismatch(`Incomplete engine cassette: ${incomplete}`)
  }
  return (send: (data: string | Buffer) => void) => startReplay(frames, send)
}

export function replaySession(
  frames: Session,
  send: (data: string | Buffer) => void
) {
  return prepareReplay(frames)(send)
}

function startReplay(frames: Session, send: (data: string | Buffer) => void) {
  const ids = new Map<string, string>()
  const assigned = new Set<string>()
  // Plane visibility updates can race with selection. Keep each request and its
  // acknowledgement together while preserving the order of selection commands.
  const planes = new Set<string>()
  const visibility = new Map<
    string,
    { request: Frame; reply?: Frame; boundary: number }
  >()
  let boundary = 0
  const startup = emptyStartupSelection(frames)
  let matchedStartupFilter = false
  let optionalSelectionStart = -1
  let optionalSelectionEnd = -1
  const ordered = frames.filter((frame, i) => {
    if (startup && i === startup.end) {
      optionalSelectionEnd = boundary
    }
    if (startup?.indices.has(i)) {
      return false
    }
    const id = planeVisibilityId(frame, (id) => planes.has(id))
    if (id) {
      visibility.set(id, { request: frame, boundary })
      return false
    }
    if (frame.from === 'client' && !frame.binary) {
      rememberPlanes(planes, JSON.parse(frame.wire))
    }
    if (frame.from === 'client' && !isSelectionCommand(frame)) {
      boundary++
      if (
        startup &&
        i < startup.end &&
        commandName(frame) === 'end_execution'
      ) {
        optionalSelectionStart = boundary
      }
    }
    if (frame.from === 'engine' && !frame.binary) {
      const reply = JSON.parse(frame.wire)
      const batch = visibility.get(reply.request_id)
      if (
        batch &&
        (!reply.success ||
          reply.resp?.type === 'modeling_batch' ||
          reply.resp?.data?.modeling_response?.type === 'object_visible')
      ) {
        batch.reply = frame
        return false
      }
    }
    return true
  })
  // Project execution can return IDs reused by a later make_plane batch.
  // Only move visibility across selection after replay reaches that batch.
  const replayPlanes = new Set<string>()
  const batches = visibility.values()
  let nextBatch = batches.next().value
  boundary = 0
  let index = 0
  // Older recordings omit the initial ping and pong along with heartbeats.
  let awaitingFirstPong = frames.some(
    (frame) => frame.from === 'client' && payloadType(frame) === 'ping'
  )

  function mapResponseId(value: string): string {
    if (!ids.has(value) && uuid.test(value)) {
      if (assigned.has(value)) {
        throw new CassetteMismatch('Engine entity ID collides with a client ID')
      }
      ids.set(value, value)
      assigned.add(value)
    }
    return ids.get(value) ?? value
  }

  function match(recorded: unknown, current: unknown): void {
    if (
      typeof recorded === 'string' &&
      uuid.test(recorded) &&
      typeof current === 'string' &&
      uuid.test(current)
    ) {
      if (!ids.has(recorded)) {
        deepStrictEqual(assigned.has(current), false, 'Engine UUID reused')
        ids.set(recorded, current)
        assigned.add(current)
      }
      deepStrictEqual(current, ids.get(recorded))
    } else if (isArray(recorded) && isArray(current)) {
      deepStrictEqual(current.length, recorded.length)
      recorded.forEach((item, i) => {
        match(item, current[i])
      })
    } else if (
      recorded &&
      current &&
      typeof recorded === 'object' &&
      typeof current === 'object' &&
      !isArray(recorded) &&
      !isArray(current)
    ) {
      const r = recorded as Record<string, unknown>
      const c = current as Record<string, unknown>
      deepStrictEqual(Object.keys(c).sort(), Object.keys(r).sort())
      for (const key of Object.keys(r)) {
        match(r[key], c[key])
      }
    } else {
      deepStrictEqual(current, recorded)
    }
  }

  function replace(value: unknown): unknown {
    if (typeof value === 'string') {
      return mapResponseId(value)
    }
    if (value instanceof Uint8Array) {
      if (value.length !== 16) {
        return value
      }
      const hex = Buffer.from(value).toString('hex')
      const id = hex.replace(
        /^(........)(....)(....)(....)(............)$/,
        '$1-$2-$3-$4-$5'
      )
      const actual = mapResponseId(id)
      return actual !== id
        ? new Uint8Array(Buffer.from(actual.replaceAll('-', ''), 'hex'))
        : value
    }
    if (isArray(value)) {
      return value.map(replace)
    }
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          mapResponseId(key),
          replace(item),
        ])
      )
    }
    return value
  }

  function sendFrame(frame: Frame) {
    if (awaitingFirstPong && payloadType(frame) === 'pong') {
      awaitingFirstPong = false
    }
    const value = replace(unpack(frame))
    send(frame.binary ? Buffer.from(encode(value)) : JSON.stringify(value))
  }

  function drain() {
    while (ordered[index]?.from === 'engine') {
      sendFrame(ordered[index++])
    }
  }

  drain()
  return {
    receive(frame: Frame) {
      const previewId = previewRequestId(frame)
      if (previewId !== undefined) {
        send(previewUnavailable(previewId))
        return
      }
      if (!awaitingFirstPong && payloadType(frame) === 'ping') {
        send(JSON.stringify({ success: true, resp: { type: 'pong' } }))
        return
      }
      if (planeVisibilityId(frame, (id) => replayPlanes.has(id))) {
        const batch = nextBatch
        if (!batch || boundary !== batch.boundary) {
          throw new CassetteMismatch('Unexpected visibility batch')
        }
        try {
          match(unpack(batch.request), unpack(frame))
        } catch (error) {
          throw new CassetteMismatch(
            'Engine cassette visibility batch mismatch',
            { cause: error }
          )
        }
        nextBatch = batches.next().value
        if (batch.reply) {
          sendFrame(batch.reply)
        }
        return
      }
      if (
        boundary >= optionalSelectionStart &&
        optionalSelectionStart >= 0 &&
        boundary <= optionalSelectionEnd
      ) {
        const filter = filterRequest(frame)
        if (
          matchedStartupFilter &&
          filter &&
          filter.key === startup?.startupFilter
        ) {
          send(
            JSON.stringify(selectionReply('set_selection_filter', filter.id))
          )
          return
        }
        const optional = emptySelectionRequest(frame)
        if (optional) {
          send(JSON.stringify(selectionReply(optional.type, optional.id)))
          return
        }
      }
      const expected = ordered[index]
      if (expected?.from !== 'client') {
        throw new CassetteMismatch(
          `Unexpected engine command at frame ${index}`
        )
      }
      try {
        const request = unpack(frame) as WebSocketRequest
        match(unpack(expected), request)
        if (!frame.binary) {
          rememberPlanes(replayPlanes, request)
        }
        if (
          startup?.startupFilter &&
          boundary === optionalSelectionStart &&
          filterRequest(frame)?.key === startup.startupFilter
        ) {
          matchedStartupFilter = true
        }
      } catch (error) {
        throw new CassetteMismatch(
          `Engine cassette mismatch at frame ${index}: expected ${commandName(expected)}, received ${commandName(frame)}. Use run-live-engine to refresh the cassette.`,
          { cause: error }
        )
      }
      if (!isSelectionCommand(frame)) {
        if (nextBatch?.boundary === boundary) {
          throw new CassetteMismatch(
            'Missing plane visibility batch before the next modeling command'
          )
        }
        boundary++
      }
      index++
      drain()
    },
    complete: () => index === ordered.length && !nextBatch,
  }
}

export async function installEngineCassette(page: Page, info: TestInfo) {
  const directory = process.env.ZDS_VCR_DIR
  if (!directory || !info.tags.includes('@vcr')) {
    return undefined
  }
  const key = createHash('sha256')
    .update(
      JSON.stringify([
        info.project.name,
        relative(info.project.testDir, info.file),
        ...info.titlePath,
      ])
    )
    .digest('hex')
  const filename = `${key}.json`
  const verifying = process.env.ZDS_VCR_VERIFY === 'true'
  const state = process.env.ZDS_VCR_STATE
  const marker = state && join(state, `${key}-${info.repeatEachIndex}.retry`)
  const forcedLive = process.env.ZDS_VCR_LIVE === 'true'
  const liveAttempt =
    marker && !verifying && !forcedLive
      ? await readIfPresent(marker)
      : undefined
  if (liveAttempt !== undefined && info.retry > Number(liveAttempt)) {
    throw new Error('The automatic live engine attempt already failed')
  }
  if (liveAttempt !== undefined) {
    info.annotations.push({
      type: 'engine-cassette',
      description: 'Live retry after cassette mismatch',
    })
  }

  const content =
    forcedLive || liveAttempt !== undefined
      ? undefined
      : await readIfPresent(join(directory, filename))
  const existing: Session[] | undefined =
    content === undefined ? undefined : JSON.parse(content)
  // Re-record older tapes that include snapshots and their replies.
  const replayable = existing?.some((session) =>
    session.some((frame) => previewRequestId(frame) !== undefined)
  )
    ? undefined
    : existing
  if (verifying && replayable === undefined) {
    info.skip(true, 'This test did not produce a fresh cassette on this shard')
  }

  async function failReplay(mismatch: Error): Promise<never> {
    if (
      mismatch instanceof CassetteMismatch &&
      marker &&
      !verifying &&
      info.retry < info.project.retries
    ) {
      await writeFile(marker, String(info.retry + 1))
      info.annotations.push({
        type: 'engine-cassette',
        description: mismatch.message,
      })
      console.log(`Engine cassette: ${mismatch.message}. Retrying live.`)
    }
    throw mismatch
  }

  // Fail before app setup can block on a connection with missing replies.
  let recorded: ReturnType<typeof prepareReplay>[] | undefined
  if (replayable !== undefined) {
    try {
      recorded = replayable.map(prepareReplay)
    } catch (error) {
      if (error instanceof CassetteMismatch) {
        return failReplay(error)
      }
      throw error
    }
  }

  const sessions: Session[] = []
  const checks: ReturnType<typeof trackSession>[] = []
  const replays: ReturnType<typeof replaySession>[] = []
  let failure: Error | undefined
  console.log(
    `Engine cassette: ${recorded ? 'replay' : 'record'} (${info.title})`
  )
  await page.routeWebSocket(endpoint, (socket) => {
    if (recorded) {
      try {
        const start = recorded[replays.length]
        if (!start) {
          throw new CassetteMismatch(
            'Unexpected engine connection during cassette replay'
          )
        }
        const replay = start((data) => socket.send(data))
        replays.push(replay)
        socket.onMessage((data) => {
          try {
            replay.receive(pack('client', data))
          } catch (error) {
            failure ??=
              error instanceof Error ? error : new Error(String(error))
            void socket.close()
          }
        })
      } catch (error) {
        failure ??= error instanceof Error ? error : new Error(String(error))
        void socket.close()
      }
      return
    }
    const frames: Session = []
    sessions.push(frames)
    checks.push(trackSession(frames))
    const server = socket.connectToServer()
    let recordedHandshakePing = false
    let recordedHandshakePong = false
    socket.onMessage((data) => {
      const frame = pack('client', data)
      const previewId = previewRequestId(frame)
      if (previewId !== undefined) {
        socket.send(previewUnavailable(previewId))
        return
      }
      if (payloadType(frame) !== 'ping') {
        frames.push(frame)
      } else if (!recordedHandshakePing) {
        recordedHandshakePing = true
        frames.push(frame)
      }
      server.send(data)
    })
    server.onMessage((data) => {
      const frame = pack('engine', data)
      if (payloadType(frame) !== 'pong') {
        frames.push(frame)
      } else if (!recordedHandshakePong) {
        // This pong establishes a WebSocket-only engine connection.
        recordedHandshakePong = true
        frames.push(frame)
      }
      socket.send(data)
    })
  })
  return async (setupComplete: boolean) => {
    const mismatch =
      failure ??
      (setupComplete &&
      info.status === 'passed' &&
      recorded &&
      (recorded.length !== replays.length ||
        replays.some((replay) => !replay.complete()))
        ? new CassetteMismatch('Unused engine cassette frames or connections')
        : undefined)
    if (mismatch) {
      return failReplay(mismatch)
    }
    if (!setupComplete || info.status !== 'passed') {
      return
    }
    if (verifying && recorded) {
      await writeFile(join(directory, `${filename}.verified`), '')
      console.log(`Verified engine cassette ${filename} (${info.title})`)
    }
    if (!recorded) {
      const deadline = Date.now() + 5000
      while (true) {
        const incomplete = checks.map((check) => check()).find(Boolean)
        if (!incomplete) {
          break
        }
        if (Date.now() >= deadline) {
          throw new Error(`Incomplete engine recording: ${incomplete}`)
        }
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      if (
        !sessions.some((frames) =>
          frames.some((frame) => frame.from === 'engine')
        )
      ) {
        throw new Error('No engine responses captured')
      }
      const recording = `${JSON.stringify(sessions, null, 2)}\n`
      const output = process.env.ZDS_VCR_RECORDINGS ?? directory
      await mkdir(output, { recursive: true })
      const temporary = join(output, `${key}.${randomUUID()}.tmp`)
      await writeFile(temporary, recording)
      await rename(temporary, join(output, filename))
    }
  }
}
