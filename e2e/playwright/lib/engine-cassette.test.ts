import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  installEngineCassette,
  replaySession,
} from '@e2e/playwright/lib/engine-cassette'
import type { Page, TestInfo } from '@playwright/test'
import { expect, it, vi } from 'vitest'

const a = '00000000-0000-4000-8000-000000000001'
const b = '00000000-0000-4000-8000-000000000002'
const frame = (from: 'engine' | 'client', value: object) => ({
  from,
  wire: JSON.stringify(value),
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
