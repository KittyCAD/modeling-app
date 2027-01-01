import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import {
  installEngineCassette,
  replaySession,
} from '@e2e/playwright/lib/engine-cassette'
import { encode } from '@msgpack/msgpack'
import type { Page, TestInfo } from '@playwright/test'
import { expect, it, vi } from 'vitest'

const a = '00000000-0000-4000-8000-000000000001'
const b = '00000000-0000-4000-8000-000000000002'
const frame = (from: 'engine' | 'client', value: object) => ({
  from,
  wire: JSON.stringify(value),
})

const adjacency = frame('client', {
  type: 'modeling_cmd_req',
  cmd_id: a,
  cmd: { type: 'solid3d_get_adjacency_info' },
})

it('rejects a truncated session before sending any replay frames', () => {
  const send = vi.fn()
  const unrelated = frame('engine', { request_id: b, success: true })
  expect(() => replaySession([unrelated, adjacency], send)).toThrow(
    `missing response to solid3d_get_adjacency_info (${a})`
  )
  expect(send).not.toHaveBeenCalled()
})

it('matches an export3d reply with a binary UUID to its string command ID', () => {
  const request = frame('client', {
    type: 'modeling_cmd_req',
    cmd_id: a,
    cmd: { type: 'export3d' },
  })
  const reply = encode({
    request_id: Buffer.from(a.replaceAll('-', ''), 'hex'),
    success: true,
  })
  const replay = replaySession(
    [
      request,
      {
        from: 'engine',
        binary: true,
        wire: Buffer.from(reply).toString('base64'),
      },
    ],
    vi.fn()
  )
  replay.receive(request)
  expect(replay.complete()).toBe(true)
})

it('replays a Zstd-compressed reply with the current request ID', () => {
  const reply = (id: string) => encode({ request_id: id, success: true })
  const send = vi.fn()
  const replay = replaySession(
    [
      adjacency,
      {
        from: 'engine',
        binary: true,
        wire: zstdCompressSync(reply(a)).toString('base64'),
      },
    ],
    send
  )
  replay.receive({ ...adjacency, wire: adjacency.wire.replace(a, b) })
  expect(send).toHaveBeenCalledWith(Buffer.from(reply(b)))
  expect(replay.complete()).toBe(true)
})

it('requires a batch reply only when requested and accepts binary errors', () => {
  const batch = (responses: boolean) =>
    frame('client', {
      type: 'modeling_cmd_batch_req',
      batch_id: b,
      requests: [JSON.parse(adjacency.wire)],
      responses,
    })
  expect(() => replaySession([batch(true)], vi.fn())).toThrow(
    'missing response to modeling_cmd_batch_req'
  )
  const reply = {
    from: 'engine' as const,
    binary: true as const,
    wire: Buffer.from(encode({ request_id: b, success: false })).toString(
      'base64'
    ),
  }
  const replay = replaySession([batch(true), reply, batch(false)], vi.fn())
  replay.receive(batch(true))
  replay.receive(batch(false))
  expect(replay.complete()).toBe(true)
})

it('waits through the gap before end_execution and never saves an unanswered request', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zds-cassette-test-'))
  vi.stubEnv('ZDS_VCR_DIR', directory)
  vi.stubEnv('ZDS_VCR_RECORDINGS', directory)
  vi.stubEnv('ZDS_VCR_LIVE', 'true')
  vi.stubEnv('ZDS_VCR_VERIFY', 'false')
  vi.useFakeTimers()
  try {
    const routeWebSocket = vi.fn()
    const page = { routeWebSocket } as unknown as Page
    const info = {
      tags: ['@vcr'],
      project: { name: 'chrome', testDir: directory },
      file: join(directory, 'sample.spec.ts'),
      title: 'sample',
      titlePath: ['sample'],
      status: 'passed',
    } as unknown as TestInfo
    const finish = await installEngineCassette(page, info)
    if (!finish) {
      throw new Error('Cassette recording was not installed')
    }
    const server = { onMessage: vi.fn(), send: vi.fn() }
    const socket = {
      onMessage: vi.fn(),
      send: vi.fn(),
      connectToServer: () => server,
    }
    routeWebSocket.mock.calls[0][1](socket)
    const request = socket.onMessage.mock.calls[0][0]
    const reply = server.onMessage.mock.calls[0][0]
    const begin = frame('client', {
      type: 'modeling_cmd_req',
      cmd_id: b,
      cmd: { type: 'begin_execution' },
    })
    const ack = frame('engine', { request_id: b, success: true })
    request(begin.wire)
    reply(ack.wire)
    request(adjacency.wire)
    const saving = finish(true)
    await vi.advanceTimersByTimeAsync(100)
    const response = frame('engine', { request_id: a, success: true })
    reply(response.wire)
    await vi.advanceTimersByTimeAsync(100)
    const end = frame('client', {
      type: 'modeling_cmd_req',
      cmd_id: b,
      cmd: { type: 'end_execution' },
    })
    request(end.wire)
    reply(ack.wire)
    await vi.advanceTimersByTimeAsync(100)
    await saving
    const [file] = await readdir(directory)
    const saved = await readFile(join(directory, file), 'utf8')
    expect(JSON.parse(saved)).toEqual([
      [begin, ack, adjacency, response, end, ack],
    ])

    const retry = await installEngineCassette(page, info)
    if (!retry) {
      throw new Error('Cassette recording was not installed')
    }
    routeWebSocket.mock.calls[1][1](socket)
    server.onMessage.mock.calls[1][0](ack.wire)
    socket.onMessage.mock.calls[1][0](adjacency.wire)
    const failed = expect(retry(true)).rejects.toThrow(
      'solid3d_get_adjacency_info'
    )
    await vi.runAllTimersAsync()
    await failed
    expect(await readFile(join(directory, file), 'utf8')).toBe(saved)

    vi.stubEnv('ZDS_VCR_LIVE', 'false')
    vi.stubEnv('ZDS_VCR_VERIFY', 'true')
    await writeFile(join(directory, file), JSON.stringify([[begin, ack]]))
    await expect(installEngineCassette(page, info)).rejects.toThrow(
      'missing end_execution'
    )
    expect(routeWebSocket).toHaveBeenCalledTimes(2)
  } finally {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    await rm(directory, { recursive: true })
  }
})

it('rejects a selection of a different entity supplied by the engine', () => {
  const reply = vi.fn()
  const session = replaySession(
    [
      frame('engine', { entities: [a, b] }),
      frame('client', { cmd: { type: 'select_add', entity_id: a } }),
      frame('engine', { selection: [a] }),
    ],
    reply
  )
  expect(() =>
    session.receive(
      frame('client', { cmd: { type: 'select_add', entity_id: b } })
    )
  ).toThrow('Engine cassette mismatch')
  expect(reply).toHaveBeenCalledTimes(1)
})

it('keeps project visibility ordered until the same plane ID is created by a command', () => {
  const project = frame('client', { type: 'exec_kcl_project', request_id: b })
  const reply = frame('engine', {
    request_id: b,
    success: true,
    resp: { type: 'exec_kcl_project', data: { default_planes: { xy: a } } },
  })
  const hide = frame('client', {
    type: 'modeling_cmd_batch_req',
    batch_id: b,
    requests: [{ cmd: { type: 'object_visible', object_id: a, hidden: true } }],
  })
  const create = frame('client', {
    type: 'modeling_cmd_batch_req',
    requests: [{ cmd_id: a, cmd: { type: 'make_plane' } }],
  })
  const select = frame('client', { cmd: { type: 'select_clear' } })
  const frames = [project, reply, hide, create, hide, select]
  const session = replaySession(frames, vi.fn())
  for (const request of [project, hide, create, select, hide]) {
    session.receive(request)
  }
  expect(session.complete()).toBe(true)
  const missing = replaySession(frames, vi.fn())
  missing.receive(project)
  expect(() => missing.receive(create)).toThrow('Engine cassette mismatch')
})

it('moves only the plane visibility exchange across selection', () => {
  const makePlane = frame('client', {
    type: 'modeling_cmd_batch_req',
    batch_id: b,
    requests: [{ cmd_id: a, cmd: { type: 'make_plane' } }],
  })
  const hidePlane = frame('client', {
    type: 'modeling_cmd_batch_req',
    batch_id: a,
    requests: [{ cmd: { type: 'object_visible', object_id: a } }],
  })
  const hideReply = frame('engine', {
    success: true,
    request_id: a,
    resp: { type: 'modeling_batch' },
  })
  const select = frame('client', { cmd: { type: 'select_clear' } })
  const selectReply = frame('engine', { selected: [] })
  const next = frame('client', { cmd: { type: 'begin_execution' } })
  const frames = [makePlane, hidePlane, hideReply, select, selectReply, next]
  const send = vi.fn()
  const session = replaySession(frames, send)
  session.receive(makePlane)
  session.receive(select)
  expect(send.mock.calls).toEqual([[selectReply.wire]])
  session.receive(hidePlane)
  session.receive(next)
  expect(send.mock.calls).toEqual([[selectReply.wire], [hideReply.wire]])
  expect(session.complete()).toBe(true)

  const missingBatch = replaySession(frames, vi.fn())
  missingBatch.receive(makePlane)
  missingBatch.receive(select)
  expect(() => missingBatch.receive(next)).toThrow(
    'Missing plane visibility batch'
  )
})

it('keeps preview exports out of recording and replay without consuming modeling frames', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zds-cassette-test-'))
  vi.stubEnv('ZDS_VCR_DIR', directory)
  vi.stubEnv('ZDS_VCR_RECORDINGS', directory)
  vi.stubEnv('ZDS_VCR_LIVE', 'false')
  vi.stubEnv('ZDS_VCR_VERIFY', 'false')
  const routeWebSocket = vi.fn()
  const page = { routeWebSocket } as unknown as Page
  const info = {
    tags: ['@vcr'],
    project: { name: 'chrome', testDir: directory },
    file: join(directory, 'sample.spec.ts'),
    titlePath: ['sample'],
    status: 'passed',
  } as unknown as TestInfo
  const server = { onMessage: vi.fn(), send: vi.fn() }
  const socket = {
    connectToServer: vi.fn(() => server),
    onMessage: vi.fn(),
    send: vi.fn(),
  }
  const preview = frame('client', { type: 'preview_export', request_id: a })
  const model = frame('client', {
    type: 'modeling_cmd_req',
    cmd_id: b,
    cmd: { type: 'end_execution' },
  })
  const reply = frame('engine', { success: true, request_id: b })
  const ping = frame('client', { type: 'ping' })
  const pong = frame('engine', { success: true, resp: { type: 'pong' } })
  try {
    const finish = await installEngineCassette(page, info)
    routeWebSocket.mock.lastCall?.[1](socket)
    socket.onMessage.mock.lastCall?.[0](ping.wire)
    server.onMessage.mock.lastCall?.[0](pong.wire)
    socket.onMessage.mock.lastCall?.[0](preview.wire)
    socket.onMessage.mock.lastCall?.[0](model.wire)
    server.onMessage.mock.lastCall?.[0](reply.wire)
    socket.onMessage.mock.lastCall?.[0](ping.wire)
    server.onMessage.mock.lastCall?.[0](pong.wire)
    await finish?.(true)
    expect(server.send.mock.calls).toEqual([
      [ping.wire],
      [model.wire],
      [ping.wire],
    ])
    const previewReply = JSON.parse(socket.send.mock.calls[1][0])
    expect(previewReply).toMatchObject({
      success: false,
      request_id: a,
      errors: [{ error_code: 'invalid_json' }],
    })

    const [filename] = await readdir(directory)
    const path = join(directory, filename)
    const [recorded] = JSON.parse(await readFile(path, 'utf8'))
    expect(recorded).toEqual([ping, pong, model, reply])
    const send = vi.fn()
    const replay = replaySession(recorded, send)
    replay.receive(ping)
    replay.receive(model)
    replay.receive(preview)
    expect(send.mock.calls).toEqual([
      [pong.wire],
      [reply.wire],
      [JSON.stringify(previewReply)],
    ])
    expect(replay.complete()).toBe(true)

    await writeFile(path, JSON.stringify([[preview, model, reply]]))
    socket.connectToServer.mockClear()
    await installEngineCassette(page, info)
    routeWebSocket.mock.lastCall?.[1](socket)
    expect(socket.connectToServer).toHaveBeenCalledOnce()
  } finally {
    vi.unstubAllEnvs()
    await rm(directory, { recursive: true })
  }
})

it('replays the recorded handshake before synthesizing heartbeat replies', () => {
  const ping = frame('client', { type: 'ping' })
  const sessionData = frame('engine', {
    success: true,
    resp: { type: 'modeling_session_data' },
  })
  const pong = frame('engine', { success: true, resp: { type: 'pong' } })
  const send = vi.fn()
  const replay = replaySession([ping, sessionData, pong], send)

  expect(send).not.toHaveBeenCalled()
  replay.receive(ping)
  expect(send.mock.calls).toEqual([[sessionData.wire], [pong.wire]])
  expect(replay.complete()).toBe(true)

  replay.receive(ping)
  expect(send.mock.lastCall).toEqual([pong.wire])
  expect(send).toHaveBeenCalledTimes(3)
  expect(replay.complete()).toBe(true)
})

it('skips verification for a tagged test with no fresh recording on the shard', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zds-cassette-test-'))
  const routeWebSocket = vi.fn()
  const skipped = new Error('Playwright skip')
  const skip = vi.fn(() => {
    throw skipped
  })
  vi.stubEnv('ZDS_VCR_DIR', directory)
  vi.stubEnv('ZDS_VCR_VERIFY', 'true')
  vi.stubEnv('ZDS_VCR_LIVE', 'false')
  try {
    await expect(
      installEngineCassette(
        { routeWebSocket } as unknown as Page,
        {
          tags: ['@vcr'],
          repeatEachIndex: 0,
          project: { name: 'chrome', testDir: directory },
          file: join(directory, 'sample.spec.ts'),
          titlePath: ['sample'],
          skip,
        } as unknown as TestInfo
      )
    ).rejects.toBe(skipped)
    expect(skip).toHaveBeenCalledWith(
      true,
      'This test did not produce a fresh cassette on this shard'
    )
    expect(routeWebSocket).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllEnvs()
    await rm(directory, { recursive: true })
  }
})

it('replays startup with or without an empty selection sync', () => {
  const begin = frame('client', {
    cmd: { type: 'begin_execution', enable_render: true },
  })
  const end = frame('client', { cmd: { type: 'end_execution' } })
  const selectGet = frame('client', {
    type: 'modeling_cmd_req',
    cmd_id: a,
    cmd: { type: 'select_get' },
  })
  const emptyReply = frame('engine', {
    success: true,
    request_id: a,
    resp: {
      type: 'modeling',
      data: {
        modeling_response: { type: 'select_get', data: { entity_ids: [] } },
      },
    },
  })

  const skip = replaySession(
    [begin, end, selectGet, emptyReply, begin],
    vi.fn()
  )
  for (const request of [begin, end, begin]) {
    skip.receive(request)
  }
  expect(skip.complete()).toBe(true)

  const send = vi.fn()
  const insert = replaySession([begin, end, begin], send)
  for (const request of [begin, end, selectGet, begin]) {
    insert.receive(request)
  }
  expect(JSON.parse(send.mock.calls[0][0])).toEqual(JSON.parse(emptyReply.wire))
  expect(insert.complete()).toBe(true)

  const strict = replaySession([begin, end, begin], vi.fn())
  strict.receive(begin)
  strict.receive(end)
  const selectEntity = frame('client', {
    type: 'modeling_cmd_req',
    cmd_id: a,
    cmd: { type: 'select_add', entities: [b] },
  })
  expect(() => strict.receive(selectEntity)).toThrow(
    'expected begin_execution, received select_add'
  )

  const afterStartup = replaySession([begin, end, begin], vi.fn())
  for (const request of [begin, end, begin]) {
    afterStartup.receive(request)
  }
  expect(() => afterStartup.receive(selectGet)).toThrow(
    'Unexpected engine command'
  )
})

it('requires the first startup filter but allows an identical repeat before the next execution', () => {
  const begin = frame('client', { cmd: { type: 'begin_execution' } })
  const end = frame('client', { cmd: { type: 'end_execution' } })
  const filter = (id: string, entity = 'face') =>
    frame('client', {
      type: 'modeling_cmd_req',
      cmd_id: id,
      cmd: { type: 'set_selection_filter', filter: [entity] },
    })
  const ack = (id: string) =>
    frame('engine', {
      success: true,
      request_id: id,
      resp: {
        type: 'modeling',
        data: { modeling_response: { type: 'set_selection_filter', data: {} } },
      },
    })
  const start = [begin, end, filter(a), ack(a)]
  const once = replaySession([...start, filter(b), begin, ack(b)], vi.fn())
  for (const request of [begin, end, filter(a), begin]) once.receive(request)
  expect(once.complete()).toBe(true)

  const send = vi.fn()
  const twice = replaySession([...start, begin], send)
  for (const request of [begin, end, filter(a), filter(b), begin])
    twice.receive(request)
  expect(send.mock.calls).toEqual([[ack(a).wire], [ack(b).wire]])
  expect(() => twice.receive(filter(b))).toThrow('Unexpected engine command')

  for (const unexpected of [
    [begin, end, begin],
    [begin, end, filter(a), filter(b, 'edge')],
  ]) {
    const session = replaySession([...start, begin], vi.fn())
    expect(() => {
      for (const request of unexpected) session.receive(request)
    }).toThrow('Engine cassette mismatch')
  }
})

it('allows a selection filter before a recorded plane visibility request, but still requires that request', () => {
  const planes = frame('client', {
    type: 'modeling_cmd_batch_req',
    requests: [{ cmd_id: a, cmd: { type: 'make_plane' } }],
  })
  const hide = frame('client', {
    type: 'modeling_cmd_req',
    cmd_id: b,
    cmd: { type: 'object_visible', object_id: a, hidden: true },
  })
  const reply = frame('engine', {
    success: true,
    request_id: b,
    resp: {
      type: 'modeling',
      data: { modeling_response: { type: 'object_visible', data: {} } },
    },
  })
  const filter = frame('client', {
    cmd: { type: 'set_selection_filter', filter: ['face'] },
  })
  const send = vi.fn()
  const session = replaySession([planes, hide, reply, filter], send)
  session.receive(planes)
  session.receive(filter)
  expect(send).not.toHaveBeenCalled()
  expect(session.complete()).toBe(false)
  session.receive(hide)
  expect(send).toHaveBeenCalledExactlyOnceWith(reply.wire)
  expect(session.complete()).toBe(true)
})
