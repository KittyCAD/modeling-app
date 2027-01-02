import { attachments } from '@src/lib/zookeeper/attachments'
import fc from 'fast-check'
import { decode } from '@msgpack/msgpack'
import { signal } from '@preact/signals-core'
import { expect, it, vi } from 'vitest'

import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'

import { changes } from '@src/lib/zookeeper/turnEdits'
import { conversation } from '@src/lib/zookeeper/conversation'
import { chats, recentChats } from '@src/lib/zookeeper/chats'

const answer = { end_of_stream: { whole_response: 'Here it is.' } }
const edit = {
  type: 'edit_kcl_code',
  status_code: 200,
  outputs: { 'main.kcl': 'width = 2', 'other.kcl': 'ignored' },
  zookeeper_edit_patch: {
    changed_files: [{ status: 'modified', path: 'main.kcl' }],
  },
}
const tool = { tool_output: { result: edit } }
const hello = { conversation_id: { conversation_id: 'chat-a' } }
function fixture() {
  const send = vi.fn()
  const close = vi.fn()
  const ws = { readyState: 1, send, close } as unknown as WebSocket
  const finish = vi.fn()
  const inputs = {
    replyFinished: vi.fn(),
    revision: vi.fn<() => string | undefined>(),
    capture: vi.fn(async () => ({
      project_name: 'test',
      project_id: 'local:abc',
      current_files: { 'main.kcl': [65] },
    })),
    connect: vi.fn(async () => ws),
    begin: () => ({ applyEdits: vi.fn(), finish }),
    remember: vi.fn(async () => {}),
    apply: vi.fn(async () => {}),
  }
  const frame = (packet: unknown) =>
    ws.onmessage?.(
      new MessageEvent('message', { data: JSON.stringify(packet) })
    )
  const chat = conversation(inputs)
  async function start() {
    chat.draft.value = 'make a part'
    chat.send()
    await vi.waitFor(() => expect(ws.onmessage).toBeTruthy())
    frame(hello)
    await Promise.resolve()
  }
  return { chat, inputs, ws, send, close, finish, frame, start }
}
it('ignores a prepared prompt delivered after the conversation owner signs out', () => {
  const { chat, inputs } = fixture()
  chat.draft.value = 'private draft'
  chat.dispose()
  chat.send(undefined, [], 'prepared private draft')
  expect(inputs.connect).not.toHaveBeenCalled()
  expect(chat.draft.peek()).toBe('private draft')
})

it('never reopens a retired conversation through delayed callbacks', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(
        fc.constantFrom('send', 'reconnect', 'select', 'new', 'cancel'),
        { minLength: 1, maxLength: 12 }
      ),
      async (actions) => {
        const { inputs } = fixture()
        const selected = vi.fn(async () => {})
        const chat = conversation({ ...inputs, selected })
        chat.select('original')
        chat.dispose()
        inputs.connect.mockClear()
        selected.mockClear()
        for (const action of actions) {
          if (action === 'select') chat.select('another')
          else if (action === 'new') chat.select()
          else if (action === 'send') chat.send(undefined, [], 'prepared')
          else chat[action]()
          await Promise.resolve()
        }
        expect(inputs.connect).not.toHaveBeenCalled()
        expect(selected).not.toHaveBeenCalled()
      }
    )
  )
})

it('streams answers and finishes the turn only after the last project write', async () => {
  const { chat, inputs, finish, frame, start, send } = fixture()
  const write = Promise.withResolvers<undefined>()
  inputs.apply.mockReturnValueOnce(write.promise)
  await start()
  expect(decode(send.mock.calls[1][0])).toMatchObject({
    type: 'user',
    project_id: 'local:abc',
    content: 'make a part',
  })
  const replyKey = chat.messages.peek().at(-1)?.key
  frame({ delta: { delta: 'Hello' } })
  expect(chat.messages.value.at(-1)?.text).toBe('Hello')
  frame(tool)
  frame(answer)
  await Promise.resolve()
  expect(chat.busy.value).toBe(true)
  expect(finish).not.toHaveBeenCalled()
  write.resolve(undefined)
  await vi.waitFor(() => expect(finish).toHaveBeenCalledOnce())
  expect(chat.busy.value).toBe(false)
  expect(chat.messages.value.at(-1)?.key).toBe(replyKey)
  expect(chat.messages.value.at(-1)?.text).toBe('Here it is.')
  expect(inputs.apply).toHaveBeenCalledWith(expect.anything(), [
    { path: 'main.kcl', contents: 'width = 2' },
  ])
  chat.dispose()
})
it('reopens a transcript without applying past tool outputs or sending a prompt', async () => {
  const { chat, frame, ws, inputs, send } = fixture()
  chat.select('chat-a')
  await vi.waitFor(() => expect(ws.onmessage).toBeTruthy())
  frame({
    replay: {
      messages: [{ type: 'user', content: 'hello' }, tool, answer].map(
        (value) => Array.from(new TextEncoder().encode(JSON.stringify(value)))
      ),
    },
  })
  frame(hello)
  expect(Array.from(chat.messages.value).map((item) => item.text)).toEqual([
    'hello',
    'Here it is.',
  ])
  expect(inputs.apply).not.toHaveBeenCalled()
  expect(send.mock.calls).toEqual([[JSON.stringify({ type: 'list_modes' })]])
  chat.dispose()
})
it('reopens the saved chat once per project opening without submitting or applying replayed edits', async () => {
  const { inputs, frame, ws, send } = fixture()
  const restore = vi.fn(async () => 'chat-a')
  const directory = chats(() => ({ ...inputs, restore }), vi.fn())
  const opening = { signal: new AbortController().signal } as OpenProjectSession
  expect(restore).not.toHaveBeenCalled()
  const chat = directory.get(opening)
  expect(directory.get(opening)).toBe(chat)
  await vi.waitFor(() => expect(ws.onmessage).toBeTruthy())
  expect(restore).toHaveBeenCalledOnce()
  expect(inputs.connect).toHaveBeenCalledWith('chat-a', expect.anything())
  frame({
    replay: {
      messages: [{ type: 'user', content: 'hello' }, tool, answer].map(
        (value) => Array.from(new TextEncoder().encode(JSON.stringify(value)))
      ),
    },
  })
  frame(hello)
  expect(Array.from(chat.messages.value, (item) => item.text)).toEqual([
    'hello',
    'Here it is.',
  ])
  expect(inputs.apply).not.toHaveBeenCalled()
  expect(inputs.capture).not.toHaveBeenCalled()
  expect(send.mock.calls).toEqual([[JSON.stringify({ type: 'list_modes' })]])
  directory.dispose()
})

it.each(['new', 'selected', 'draft', 'attachment', 'disposed'])(
  'ignores a late saved chat after %s',
  async (action) => {
    const { inputs } = fixture()
    const lookup = Promise.withResolvers<string>()
    const chat = conversation({ ...inputs, restore: () => lookup.promise })
    if (action === 'new') chat.select()
    if (action === 'selected') chat.select('other')
    if (action === 'draft') chat.draft.value = 'new text'
    if (action === 'attachment')
      attachments(chat.draft).value = [new File(['x'], 'x.txt')]
    if (action === 'disposed') chat.dispose()
    lookup.resolve('chat-a')
    await lookup.promise
    expect(chat.id.peek()).toBe(action === 'selected' ? 'other' : undefined)
    expect(inputs.connect).toHaveBeenCalledTimes(action === 'selected' ? 1 : 0)
    chat.dispose()
  }
)

it('remembers an older selection or New chat per project without changing recent chat order', async () => {
  const saved = new Map<string, string>()
  const directory = {
    read: async (name: string) => saved.get(name),
    write: async (name: string, value: string) => {
      saved.set(name, value)
    },
  }
  const a = { kind: 'local' as const, path: '/a' }
  const b = { kind: 'cloud' as const, id: '/a' }
  const first = recentChats(directory)
  await first.select(a, 'older')
  await first.select(b, null)
  const next = recentChats(directory)
  expect(await next.selected(a)).toBe('older')
  expect(await next.selected(b)).toBeNull()
  expect(await next.selected({ kind: 'local', path: '/b' })).toBeUndefined()
  expect(next.rows.peek()).toEqual([])
})

it('ignores late frames after cancellation', async () => {
  const { chat, start, inputs, send, frame, close } = fixture()
  await start()
  chat.cancel()
  frame(tool)
  frame(answer)
  await vi.waitFor(() => expect(chat.busy.value).toBe(false))
  expect(send).toHaveBeenLastCalledWith(
    JSON.stringify({ type: 'system', command: 'cancel' })
  )
  expect(close).toHaveBeenCalledOnce()
  expect(inputs.apply).not.toHaveBeenCalled()
})
it('rejects traversal, hidden paths and removal of the project entrypoint', () => {
  expect(
    changes({
      ...edit,
      zookeeper_edit_patch: {
        changed_files: [
          '../x.kcl',
          '.zoo/a.kcl',
          'main.kcl',
          '/absolute.kcl',
        ].map((path) => ({ path, status: 'deleted' })),
      },
    })
  ).toEqual([])
})
it('hands Home text only to the intended opening and closes its socket on release', async () => {
  const { inputs, ws, frame, send, close } = fixture()
  const directory = chats(() => inputs, vi.fn())
  const lifetime = new AbortController()
  function project(path: string) {
    return {
      signal: lifetime.signal,
      project: signal({ contents: { path } }),
    } as unknown as OpenProjectSession
  }
  const a = project('/a')
  const request = {
    project: { kind: 'local' as const, path: '/a' },
    prompt: 'make a part',
  }
  expect(directory.deliver(project('/b'), request)).toBeInstanceOf(Error)
  expect(inputs.connect).not.toHaveBeenCalled()
  expect(directory.deliver(a, request)).toBeUndefined()
  expect(directory.ask(a, 'other')).toBeInstanceOf(Error)
  expect(directory.get(a)).toBe(directory.get(a))
  await vi.waitFor(() => expect(ws.onmessage).toBeTruthy())
  frame(hello)
  await Promise.resolve()
  expect(send).toHaveBeenCalledTimes(2)
  lifetime.abort()
  expect(close).toHaveBeenCalledOnce()
  directory.dispose()
})
it('restores recent chat links in the original personal directory only', async () => {
  let saved: string | undefined
  const directory = {
    read: async () => saved,
    write: async (_name: string, value: string) => {
      saved = value
    },
  }
  const recent = recentChats(directory)
  const row = {
    project: { kind: 'local' as const, path: '/a' },
    title: 'Make a part',
    id: 'one',
    updated: 1,
  }
  await recent.remember(row)
  await recent.remember({ ...row, title: 'follow up', updated: 2 })
  const reopened = recentChats(directory)
  const other = recentChats({ ...directory, read: async () => undefined })
  await Promise.all([reopened.ready, other.ready])
  expect(reopened.rows.value).toEqual([{ ...row, updated: 2 }])
  expect(other.rows.value).toEqual([])
})

it.each([true, false])(
  'uses cloud storage only if the revision stayed current during capture (stable=%s)',
  async (stable) => {
    const { chat, inputs, frame, send, ws } = fixture()
    inputs.revision.mockReturnValueOnce('a').mockReturnValue(stable ? 'a' : 'b')
    inputs.capture.mockResolvedValue({
      project_id: 'cloud:project',
      project_name: 'test',
      current_files: { 'main.kcl': [65] },
    })
    chat.draft.value = 'make a part'
    chat.send()
    await vi.waitFor(() => expect(ws.onmessage).toBeTruthy())
    frame({
      conversation_id: { conversation_id: 'chat-a', cloud_project_save: true },
    })
    await Promise.resolve()
    const packet = decode(send.mock.calls[1][0])
    if (stable) {
      expect(packet).toMatchObject({
        cloud_project: { project_id: 'cloud:project', expected_revision: 'a' },
      })
      expect(packet).not.toHaveProperty('current_files')
    } else {
      expect(packet).toMatchObject({ current_files: { 'main.kcl': [65] } })
      expect(packet).not.toHaveProperty('cloud_project')
    }
    chat.dispose()
  }
)

it('retries a failed history page, ignores stale responses and never executes replayed edits', async () => {
  const { chat, frame, inputs, ws, send } = fixture()
  const messages = [tool, answer].map((value) =>
    Array.from(new TextEncoder().encode(JSON.stringify(value)))
  )
  chat.select('chat-a')
  await vi.waitFor(() => expect(ws.onmessage).toBeTruthy())
  const page = { conversation_id: 'chat-a', messages, next_cursor: 'cursor' }
  frame({ replay_page: page })
  frame(hello)
  chat.loadOlder()
  chat.loadOlder()
  expect(send).toHaveBeenCalledTimes(2)
  const first = JSON.parse(send.mock.calls[1][0])
  frame({
    replay_page_error: {
      request_id: first.request_id,
      code: 'error',
      detail: 'retry',
    },
  })
  expect(chat.history.problem.value).toBe('retry')
  chat.loadOlder()
  const second = JSON.parse(send.mock.calls[2][0])
  frame({ replay_page: { ...page, request_id: first.request_id } })
  expect(chat.messages.value).toHaveLength(1)
  frame({
    replay_page: {
      conversation_id: 'chat-a',
      messages,
      request_id: second.request_id,
    },
  })
  expect(chat.messages.value).toHaveLength(2)
  expect(chat.history.cursor.value).toBeUndefined()
  expect(inputs.apply).not.toHaveBeenCalled()
  chat.dispose()
})

it('keeps a slow history connection alive and reconnects without resending the prompt', async () => {
  const { chat, frame, send, inputs } = fixture()
  vi.useFakeTimers()
  try {
    chat.select('chat-a')
    await Promise.resolve()
    for (let i = 0; i < 8; i++) {
      await vi.advanceTimersByTimeAsync(5000)
      frame({ pong: {} })
    }
    expect(send).toHaveBeenCalledTimes(8)
    frame(hello)
    chat.draft.value = 'a'
    chat.send()
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(31000)
    expect(chat.disconnected.value).toBe(true)
    chat.reconnect()
    await Promise.resolve()
    frame(hello)
    expect(inputs.connect).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenLastCalledWith(
      JSON.stringify({ type: 'list_modes' })
    )
    expect(inputs.capture).toHaveBeenCalledOnce()
  } finally {
    chat.dispose()
    vi.useRealTimers()
  }
})

it('saves the project association before capture, then queues until writes settle', async () => {
  const { inputs, ws, send, frame } = fixture()
  const associate = vi.fn(async () => {})
  const chat = conversation({ ...inputs, associate })
  chat.draft.value = 'first'
  chat.send()
  await vi.waitFor(() => expect(ws.onmessage).toBeTruthy())
  frame({
    modes_response: {
      default_mode: 'disabled',
      modes: [
        { id: 'disabled', label: 'X', disabled: true },
        { id: 'enabled', label: 'Y' },
      ],
    },
  })
  frame(hello)
  await vi.waitFor(() => expect(chat.answering.value).toBe(true))
  expect(associate).toHaveBeenCalledBefore(inputs.capture)
  expect(decode(send.mock.calls[1][0])).toMatchObject({ mode: 'enabled' })
  const write = Promise.withResolvers<undefined>()
  inputs.apply.mockReturnValueOnce(write.promise)
  frame(tool)
  chat.draft.value = 'second'
  chat.send()
  frame(answer)
  await Promise.resolve()
  expect(inputs.capture).toHaveBeenCalledOnce()
  write.resolve(undefined)
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3))
  expect(decode(send.mock.calls[2][0])).toMatchObject({ content: 'second' })
  expect(chat.queue.value).toHaveLength(0)
  chat.dispose()
})

it('restores queued text on disconnect without implicitly sending it', async () => {
  const { chat, ws, start, inputs } = fixture()
  await start()
  chat.draft.value = 'queued'
  chat.send(undefined, undefined, 'queued with private instructions')
  chat.draft.value = 'newer'
  ws.onclose?.(new CloseEvent('close'))
  expect(chat.draft.value).toBe('queued\n\nnewer')
  expect(inputs.capture).toHaveBeenCalledOnce()
  chat.dispose()
})

it('keeps unreadable attachments for correction and sends files once on retry', async () => {
  const { chat, send, frame, ws, start } = fixture()
  const bytes = vi
    .fn()
    .mockRejectedValueOnce(new Error('File unavailable'))
    .mockResolvedValue(new Uint8Array([3, 4]).buffer)
  const file = new File([], 'part.png', { type: 'image/png' })
  Object.defineProperty(file, 'arrayBuffer', { value: bytes })
  const selection = attachments(chat.draft)
  selection.value = [file]
  await start()
  await vi.waitFor(() => expect(chat.error.value).toBe('File unavailable'))
  expect(selection.peek()).toEqual([file])
  expect(chat.draft.peek()).toBe('make a part')
  const previous = ws.onmessage
  chat.send()
  await vi.waitFor(() => expect(ws.onmessage).not.toBe(previous))
  frame(hello)
  await vi.waitFor(() => expect(selection.peek()).toEqual([]))
  expect(decode(send.mock.calls.at(-1)![0])).toMatchObject({
    additional_files: [
      { name: 'part.png', mimetype: 'image/png', data: [3, 4] },
    ],
  })
  chat.dispose()
})

it('finishes the active reply and reconnects before sending a queued prompt after credential rotation', async () => {
  const { inputs, ws, send, close, frame } = fixture()
  let fresh = true
  const chat = conversation({ ...inputs, connectionCurrent: () => fresh })
  chat.draft.value = 'first'
  chat.send()
  await vi.waitFor(() => expect(ws.onmessage).toBeTruthy())
  frame(hello)
  await vi.waitFor(() => expect(chat.answering.value).toBe(true))
  const original = ws.onmessage
  fresh = false
  chat.draft.value = 'second'
  chat.send()
  expect(close).not.toHaveBeenCalled()
  frame(answer)
  await vi.waitFor(() => expect(ws.onmessage).not.toBe(original))
  expect(close).toHaveBeenCalledOnce()
  expect(inputs.connect).toHaveBeenLastCalledWith('chat-a', expect.anything())
  fresh = true
  frame(hello)
  await vi.waitFor(() => expect(chat.queue.value).toEqual([]))
  expect(
    send.mock.calls
      .filter(([data]) => typeof data !== 'string')
      .map(([packet]) => decode(packet))
  ).toMatchObject([{ content: 'first' }, { content: 'second' }])
  chat.dispose()
})

it('interrupts once, waits for writes, and steers ahead of other queued messages', async () => {
  const { chat, send, inputs, start, frame } = fixture()
  const write = Promise.withResolvers<undefined>()
  inputs.apply.mockReturnValueOnce(write.promise)
  await start()
  frame(tool)
  for (const text of ['later', 'first']) {
    chat.draft.value = text
    chat.send()
  }
  chat.steer(1)
  chat.steer(0)
  expect(send.mock.calls.slice(2)).toEqual([
    [JSON.stringify({ type: 'system', command: 'interrupt' })],
  ])
  frame(answer)
  await Promise.resolve()
  expect(send).toHaveBeenCalledTimes(3)
  write.resolve(undefined)
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(4))
  expect(inputs.replyFinished).not.toHaveBeenCalled()
  expect(decode(send.mock.calls[3][0])).toMatchObject({ content: 'first' })
  frame(answer)
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(5))
  expect(inputs.replyFinished).toHaveBeenCalledExactlyOnceWith({
    reply: 'Here it is.',
  })
  expect(decode(send.mock.calls[4][0])).toMatchObject({ content: 'later' })
  chat.cancel()
  expect(inputs.replyFinished).toHaveBeenCalledTimes(1)
})

it.each(['local:abc', 'local:other'])(
  'resumes only an interrupted exchange from the same project (%s)',
  async (project_id) => {
    const { chat, ws, frame, send, inputs } = fixture()
    chat.select('chat-a')
    await vi.waitFor(() => expect(ws.onmessage).toBeTruthy())
    frame({
      replay: {
        messages: [{ type: 'user', content: 'hello', project_id }, tool].map(
          (item) => Array.from(new TextEncoder().encode(JSON.stringify(item)))
        ),
      },
    })
    frame(hello)
    expect(send).toHaveBeenCalledTimes(1)
    expect(inputs.apply).not.toHaveBeenCalled()
    await chat.resume()
    if (project_id === 'local:other') {
      expect(send).toHaveBeenCalledTimes(1)
      expect(chat.error.value).toContain('Project')
    } else {
      expect(JSON.parse(send.mock.calls[1][0])).toEqual({
        type: 'system',
        command: 'continue',
      })
      expect(decode(send.mock.calls[2][0])).toMatchObject({
        type: 'project_context',
        project_id,
        current_files: { 'main.kcl': [65] },
      })
      frame(answer)
      expect(Array.from(chat.messages.value).map((m) => m.text)).toEqual([
        'hello',
        'Here it is.',
      ])
    }
    chat.dispose()
  }
)

it('keeps simulation receipts and attachment transfers separate from editing', async () => {
  const { chat, send, frame, start, inputs } = fixture()
  await start()
  const activity = {
    activity: {
      kind: 'tool',
      name: 'save_analysis',
      call_id: 'a',
      status: 'completed',
      ok: true,
    },
  }
  const ref = { prompt_id: crypto.randomUUID(), seq: 1, index: 0 }
  const file = {
    name: 'plot.png',
    data: [],
    mimetype: 'image/png',
    attachment_ref: ref,
  }
  frame(activity)
  frame({ files: { files: [file] } })
  frame(answer)
  await vi.waitFor(() => expect(chat.busy.value).toBe(false))
  expect(chat.messages.value.at(-1)?.results).toEqual([
    activity,
    { files: { files: [file] } },
  ])
  chat.downloads.fetch(ref)
  chat.downloads.fetch(ref)
  expect(send).toHaveBeenCalledTimes(3)
  frame({ attachments: { files: [{ ...file, data: [1] }] } })
  expect(Object.values(chat.downloads.states.value)).toMatchObject([
    { status: 'loaded', file: { data: [1] } },
  ])
  expect(inputs.apply).not.toHaveBeenCalled()
  chat.select()
  expect(chat.downloads.states.value).toEqual({})
  chat.dispose()
})

it('uses replay attachment IDs only for the conversation that supplied them', async () => {
  const { chat, ws, send, frame } = fixture()
  const ref = { prompt_id: crypto.randomUUID(), index: 0, seq: 2 }
  chat.select('chat-a')
  await vi.waitFor(() => expect(ws.onmessage).toBeTruthy())
  frame({
    replay_page: {
      conversation_id: 'chat-a',
      messages: [],
      attachment_ids: { asset: ref },
    },
  })
  frame(hello)
  chat.downloads.fetch(ref)
  expect(JSON.parse(send.mock.calls[1][0])).toEqual({
    type: 'fetch_attachment_by_id',
    attachment_id: 'asset',
  })
  frame({ attachment_by_id_error: { attachment_id: 'wrong', detail: 'late' } })
  expect(Object.values(chat.downloads.states.value)[0].status).toBe('loading')
  frame({
    attachment_by_id: {
      attachment_id: 'asset',
      file: { name: 'plot.png', mimetype: 'image/png', data: [42] },
    },
  })
  expect(Object.values(chat.downloads.states.value)[0].status).toBe('loaded')
  chat.select()
  expect(chat.downloads.states.value).toEqual({})
  chat.dispose()
})

it('skips a removed follow-up during capture without dropping its successor', async () => {
  const { chat, start, inputs, send, frame } = fixture()
  await start()
  const pending =
    Promise.withResolvers<Awaited<ReturnType<typeof inputs.capture>>>()
  inputs.capture.mockReturnValueOnce(pending.promise)
  for (const text of ['remove', 'keep']) {
    chat.draft.value = text
    chat.send()
  }
  frame(answer)
  await vi.waitFor(() => expect(inputs.capture).toHaveBeenCalledTimes(2))
  chat.removeQueued(0)
  pending.resolve({
    project_name: 'demo',
    project_id: 'local:abc',
    current_files: { 'main.kcl': [65] },
  })
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3))
  expect(decode(send.mock.calls[2][0])).toMatchObject({ content: 'keep' })
  expect(chat.queue.value).toEqual([])
  chat.dispose()
})

it('finds the interrupted prompt across a page boundary and resumes with earlier activity', async () => {
  const { chat, ws, send, frame } = fixture()
  chat.select('chat-a')
  await vi.waitFor(() => expect(ws.onmessage).toBeTruthy())
  const bytes = (item: unknown) =>
    Array.from(new TextEncoder().encode(JSON.stringify(item)))
  const activity = { activity: { kind: 'warning', text: 'check' } }
  frame({
    replay_page: {
      conversation_id: 'chat-a',
      messages: [bytes(activity)],
      next_cursor: 'older',
    },
  })
  frame(hello)
  const request = JSON.parse(send.mock.calls[1][0])
  frame({
    replay_page: {
      conversation_id: 'chat-a',
      request_id: request.request_id,
      messages: [
        bytes({ type: 'user', content: 'help', project_id: 'local:abc' }),
      ],
    },
  })
  await chat.resume()
  frame(answer)
  expect(chat.messages.value.at(-1)?.results).toEqual([activity])
  chat.dispose()
})

it.each([1, 2, 3, 4, 5])(
  'keeps results with their answer across a split at frame %i',
  async (split) => {
    const { chat, ws, send, frame } = fixture()
    const user = { type: 'user', content: 'part', project_id: 'local:abc' }
    const warning = { activity: { kind: 'warning', text: 'check' } }
    const frames = [user, warning, answer, user, warning, answer].map((item) =>
      Array.from(new TextEncoder().encode(JSON.stringify(item)))
    )
    chat.select('chat-a')
    await vi.waitFor(() => expect(ws.onmessage).toBeTruthy())
    frame({
      replay_page: {
        conversation_id: 'chat-a',
        messages: frames.slice(split),
        next_cursor: 'older',
      },
    })
    frame(hello)
    const latest = chat.messages.peek().at(-1)?.key
    chat.loadOlder()
    const { request_id } = JSON.parse(send.mock.calls[1][0])
    frame({
      replay_page: {
        conversation_id: 'chat-a',
        messages: frames.slice(0, split),
        request_id,
      },
    })
    expect(chat.messages.peek().at(-1)?.key).toBe(latest)
    expect(Array.from(chat.messages.value).map((m) => m.results)).toEqual([
      undefined,
      [warning],
      undefined,
      [warning],
    ])
    expect(chat.history.interrupted.value).toBeUndefined()
    chat.dispose()
  }
)
it('distinguishes explicit project requests from identical prompt text', async () => {
  const { inputs, frame, send, ws } = fixture()
  const sent = vi.fn()
  const chat = conversation({ ...inputs, sent })
  chat.submitRequest({
    text: 'convert',
    prepare: async (_source, id) => ({ type: 'convert', id }),
  })
  await vi.waitFor(() => expect(ws.onmessage).toBeTruthy())
  frame(hello)
  await vi.waitFor(() => expect(sent).toHaveBeenCalledOnce())
  expect(decode(send.mock.calls[1][0])).toEqual({
    type: 'convert',
    id: sent.mock.calls[0][2],
  })
  frame(answer)
  await vi.waitFor(() => expect(chat.busy.value).toBe(false))
  chat.draft.value = 'convert'
  chat.send()
  await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(2))
  expect(decode(send.mock.calls[2][0])).toMatchObject({
    type: 'user',
    content: 'convert',
  })
  chat.dispose()
})
it('edits Markdown alongside KCL while keeping geometry read-only', () => {
  expect(
    changes({
      ...edit,
      outputs: { 'notes.md': 'a', 'body.step': 'b' },
      zookeeper_edit_patch: {
        changed_files: ['notes.md', 'body.step'].map((path) => ({
          path,
          status: 'modified',
        })),
      },
    })
  ).toEqual([{ path: 'notes.md', contents: 'a' }])
})

it('passes replay and live tools through the same read-only interpreter', async () => {
  const { inputs, ws, frame } = fixture()
  const detail = { format: 'text' as const, label: 'Edit', body: 'main.kcl' }
  const interpret = vi.fn(() => detail)
  const chat = conversation({ ...inputs, interpret })
  chat.select('chat-a')
  await vi.waitFor(() => expect(ws.onmessage).toBeTruthy())
  frame({
    replay: {
      messages: [tool, answer].map((item) =>
        Array.from(new TextEncoder().encode(JSON.stringify(item)))
      ),
    },
  })
  expect(chat.messages.peek().at(-1)?.results).toEqual([{ detail }])
  expect(inputs.apply).not.toHaveBeenCalled()
  frame(hello)
  chat.draft.value = 'continue'
  chat.send()
  await vi.waitFor(() => expect(chat.messages.peek().length).toBe(3))
  frame(tool)
  expect(chat.messages.peek().at(-1)?.results).toEqual([{ detail }])
  expect(interpret).toHaveBeenCalledTimes(2)
  chat.dispose()
})

it('keeps a retry notice visible without completing an interrupted exchange', async () => {
  const { chat, frame, inputs } = fixture()
  chat.select('chat-a')
  await Promise.resolve()
  frame({
    replay: {
      messages: [
        { type: 'user', content: 'part', project_id: 'local:abc' },
        { info: { text: 'Retrying…' } },
      ].map((item) =>
        Array.from(new TextEncoder().encode(JSON.stringify(item)))
      ),
    },
  })
  frame(hello)
  expect(chat.messages.peek().at(-1)?.text).toBe('Retrying…')
  expect(chat.history.interrupted.peek()).toBe('local:abc')
  expect(inputs.capture).not.toHaveBeenCalled()
  await chat.resume()
  expect(inputs.capture).toHaveBeenCalledOnce()
  chat.dispose()
})

it('bounds reconnects across flapping sockets and never resends a prompt', async () => {
  const { chat, start, inputs, ws, frame, send } = fixture()
  await start()
  vi.useFakeTimers()
  try {
    for (const delay of [2000, 5000, 15000, 60000]) {
      ws.onclose?.(new CloseEvent('close'))
      await vi.advanceTimersByTimeAsync(delay)
      frame(hello)
    }
    expect(inputs.connect).toHaveBeenCalledTimes(4)
    expect(
      send.mock.calls.filter(([packet]) => typeof packet !== 'string')
    ).toHaveLength(1)
    expect(chat.disconnected.peek()).toBe(true)
  } finally {
    chat.dispose()
    vi.useRealTimers()
  }
})

it('waits for connectivity and cancels a pending reconnect on disposal', async () => {
  const { chat, start, inputs, ws, frame } = fixture()
  await start()
  vi.useFakeTimers()
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  try {
    ws.onclose?.(new CloseEvent('close'))
    await vi.advanceTimersByTimeAsync(60000)
    expect(inputs.connect).toHaveBeenCalledOnce()
    online.mockReturnValue(true)
    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(0)
    expect(inputs.connect).toHaveBeenCalledTimes(2)
    frame(hello)
    ws.onclose?.(new CloseEvent('close'))
    chat.dispose()
    await vi.advanceTimersByTimeAsync(60000)
    expect(inputs.connect).toHaveBeenCalledTimes(2)
  } finally {
    online.mockRestore()
    chat.dispose()
    vi.useRealTimers()
  }
})

it('preserves a payment denial without reconnecting', async () => {
  const { chat, start, frame, inputs } = fixture()
  await start()
  vi.useFakeTimers()
  try {
    const denial = {
      code: 'payment_method_failed',
      detail: 'Check payment method.',
    }
    frame({ access_denied: denial })
    await vi.advanceTimersByTimeAsync(60000)
    expect(chat.denial.peek()).toEqual(denial)
    expect(inputs.connect).toHaveBeenCalledOnce()
  } finally {
    chat.dispose()
    vi.useRealTimers()
  }
})

it.each([true, false])(
  'reflects another client’s exchange once without writing, before ready = %s',
  async (early) => {
    const { chat, inputs, frame, send } = fixture()
    chat.select('chat-a')
    await Promise.resolve()
    if (!early) frame(hello)
    const user = {
      type: 'user',
      correlation_id: 'peer',
      content: 'make a part',
    }
    frame(user)
    frame(tool)
    frame(answer)
    if (early) frame(hello)
    frame(user)
    expect(Array.from(chat.messages.peek(), (row) => row.text)).toEqual([
      'make a part',
      'Here it is.',
    ])
    expect(inputs.apply).not.toHaveBeenCalled()
    expect(send).toHaveBeenCalledOnce()
    chat.dispose()
  }
)

it('accepts the local echo but isolates an overlapping peer prompt from local writes', async () => {
  const { chat, start, inputs, frame } = fixture()
  await start()
  const prompt = { type: 'user', content: 'make a part' }
  frame({ ...prompt, correlation_id: chat.messages.peek().at(0)?.requestId })
  expect(chat.disconnected.peek()).toBe(false)
  frame({ ...prompt, correlation_id: 'peer' })
  frame(tool)
  await Promise.resolve()
  expect(chat.disconnected.peek()).toBe(true)
  expect(inputs.apply).not.toHaveBeenCalled()
  chat.dispose()
})

it('recaptures edited files once without repeating project association or sending stale cloud bytes', async () => {
  const { inputs, frame, send } = fixture()
  let version = 0
  const associate = vi.fn(async () => {})
  const chat = conversation({
    ...inputs,
    associate,
    sourceVersion: () => version,
  })
  inputs.revision.mockReturnValueOnce('old').mockReturnValue(undefined)
  inputs.capture.mockImplementation(async () => {
    const bytes = [65 + version]
    version = 1
    return {
      project_id: 'cloud:project',
      project_name: 'test',
      current_files: { 'main.kcl': bytes },
    }
  })
  chat.draft.value = 'make a part'
  chat.send()
  await Promise.resolve()
  frame({
    conversation_id: { conversation_id: 'chat-a', cloud_project_save: true },
  })
  await vi.waitFor(() => expect(chat.answering.peek()).toBe(true))
  expect(associate).toHaveBeenCalledOnce()
  expect(inputs.capture).toHaveBeenCalledTimes(2)
  expect(send).toHaveBeenCalledTimes(2)
  const packet = decode(send.mock.calls[1][0])
  expect(packet).toMatchObject({ current_files: { 'main.kcl': [66] } })
  expect(packet).not.toHaveProperty('cloud_project')
  chat.dispose()
})

it('bounds recapture while typing and leaves the unsent draft intact', async () => {
  const { inputs, frame, send } = fixture()
  const chat = conversation({
    ...inputs,
    sourceVersion: () => inputs.capture.mock.calls.length,
  })
  chat.draft.value = 'keep this'
  chat.send()
  await Promise.resolve()
  frame(hello)
  await vi.waitFor(() => expect(chat.busy.peek()).toBe(false))
  expect(chat.error.peek()).toContain('Project changed')
  expect(chat.draft.peek()).toBe('keep this')
  expect(inputs.capture).toHaveBeenCalledTimes(3)
  expect(send).toHaveBeenCalledOnce()
  chat.dispose()
})

it.each(['disconnect', 'cancel', 'dispose', 'failed write'] as const)(
  'settles accepted edits in order before releasing the project on %s',
  async (reason) => {
    const { inputs, frame, ws, finish } = fixture()
    const release = vi.fn()
    const chat = conversation({ ...inputs, retain: () => release })
    const write = Promise.withResolvers<undefined>()
    inputs.apply.mockReturnValueOnce(write.promise)
    chat.draft.value = 'make a part'
    chat.send()
    await Promise.resolve()
    frame(hello)
    await vi.waitFor(() => expect(chat.answering.peek()).toBe(true))
    frame(tool)
    await Promise.resolve()
    frame({
      tool_output: {
        result: { ...edit, outputs: { 'main.kcl': 'width = 3' } },
      },
    })
    if (reason === 'disconnect') ws.onclose?.(new CloseEvent('close'))
    else if (reason === 'failed write') frame(answer)
    else chat[reason]()
    expect(release).not.toHaveBeenCalled()
    expect(finish).not.toHaveBeenCalled()
    if (reason === 'failed write') write.reject(new Error('write failed'))
    else write.resolve(undefined)
    await vi.waitFor(() => expect(release).toHaveBeenCalledOnce())
    expect(finish).toHaveBeenCalledOnce()
    expect(finish).toHaveBeenCalledBefore(release)
    expect(inputs.apply).toHaveBeenCalledTimes(reason === 'disconnect' ? 2 : 1)
    if (reason === 'disconnect')
      expect(inputs.apply).toHaveBeenLastCalledWith(expect.anything(), [
        { path: 'main.kcl', contents: 'width = 3' },
      ])
    if (reason === 'failed write')
      expect(chat.error.peek()).toBe('write failed')
    chat.dispose()
  }
)

it('supersedes a slow replay without letting late messages replace the selected chat', async () => {
  const { chat, inputs, ws, close } = fixture()
  const second = { send: vi.fn(), close: vi.fn() } as unknown as WebSocket
  inputs.connect.mockResolvedValueOnce(ws).mockResolvedValueOnce(second)
  chat.select('first')
  await vi.waitFor(() => expect(ws.onmessage).toBeTruthy())
  chat.select('second')
  expect(close).toHaveBeenCalledOnce()
  expect(chat.loadingChat.peek()).toBe(true)
  await vi.waitFor(() => expect(second.onmessage).toBeTruthy())
  const helloFor = (id: string) =>
    new MessageEvent('message', {
      data: JSON.stringify({ conversation_id: { conversation_id: id } }),
    })
  ws.onmessage?.(helloFor('first'))
  expect(chat.loadingChat.peek()).toBe(true)
  second.onmessage?.(helloFor('second'))
  expect(chat.loadingChat.peek()).toBe(false)
  expect(chat.id.peek()).toBe('second')
  expect(chat.error.peek()).toBe('')
  chat.dispose()
})

it('keeps an unsent prompt when a peer completes a turn during file capture', async () => {
  const { chat, frame, send, inputs, start } = fixture()
  const capture =
    Promise.withResolvers<Awaited<ReturnType<typeof inputs.capture>>>()
  inputs.capture.mockReturnValueOnce(capture.promise)
  try {
    await start()
    frame({ type: 'user', content: 'another question', correlation_id: 'peer' })
    frame(answer)
    capture.resolve({
      project_name: 'test',
      project_id: 'local:abc',
      current_files: { 'main.kcl': [65] },
    })
    await capture.promise
    expect(
      send.mock.calls.filter(([data]) => data instanceof Uint8Array)
    ).toHaveLength(0)
    expect(chat.draft.peek()).toBe('make a part')
    expect(chat.disconnected.peek()).toBe(true)
  } finally {
    chat.dispose()
  }
})

it('keeps the project open through the last local write when a peer replies', async () => {
  const { inputs, frame, ws, finish } = fixture()
  const released = vi.fn()
  const chat = conversation({ ...inputs, retain: () => released })
  const write = Promise.withResolvers<undefined>()
  inputs.apply.mockReturnValueOnce(write.promise)
  try {
    chat.draft.value = 'first'
    chat.send()
    await vi.waitFor(() => expect(ws.onmessage).toBeTruthy())
    frame(hello)
    await vi.waitFor(() => expect(chat.answering.peek()).toBe(true))
    chat.draft.value = 'follow-up'
    chat.send()
    frame(tool)
    frame(answer)
    await vi.waitFor(() => expect(inputs.apply).toHaveBeenCalledOnce())
    frame({ type: 'user', content: 'another question', correlation_id: 'peer' })
    frame(answer)
    expect(chat.busy.peek()).toBe(true)
    expect(released).not.toHaveBeenCalled()
    write.resolve(undefined)
    await vi.waitFor(() => expect(released).toHaveBeenCalledOnce())
    expect(finish).toHaveBeenCalledBefore(released)
    expect(chat.draft.peek()).toBe('follow-up')
    expect(inputs.capture).toHaveBeenCalledOnce()
  } finally {
    write.resolve(undefined)
    chat.dispose()
  }
})

it('restores each surviving follow-up in delivery order when the turn stops', async () => {
  const operation = fc.oneof(
    fc.record({
      kind: fc.constant('add' as const),
      text: fc.constantFrom('same', '二', 'a\nb'),
    }),
    fc.record({
      kind: fc.constantFrom('remove' as const, 'steer' as const),
      index: fc.nat(5),
    })
  )
  await fc.assert(
    fc.asyncProperty(
      fc.array(operation, { minLength: 1, maxLength: 40 }),
      fc.constantFrom('cancel', 'disconnect'),
      async (steps, stop) => {
        const { chat, ws, send, frame } = fixture()
        try {
          chat.draft.value = 'start'
          chat.send()
          await Promise.resolve()
          frame(hello)
          await Promise.resolve()
          const waiting: string[] = []
          let next: string | undefined
          for (const step of steps) {
            if (step.kind === 'add') {
              waiting.push(step.text)
              chat.draft.value = step.text
              chat.send(undefined, undefined, step.text + ' with context')
            } else if (step.kind === 'steer') {
              chat.steer(step.index)
              if (!next) next = waiting.splice(step.index, 1)[0]
            } else {
              chat.removeQueued(step.index)
              if (!next) waiting.splice(step.index, 1)
              else if (step.index) waiting.splice(step.index - 1, 1)
            }
          }
          chat.draft.value = 'unsent'
          if (stop === 'cancel') chat.cancel()
          else ws.onclose?.(new CloseEvent('close'))
          const restored = next ? [next, ...waiting] : waiting
          expect(chat.draft.peek()).toBe([...restored, 'unsent'].join('\n\n'))
          expect(
            send.mock.calls.filter(([payload]) => payload instanceof Uint8Array)
          ).toHaveLength(1)
        } finally {
          chat.dispose()
        }
      }
    )
  )
})

it.each(['', 'next'])(
  'keeps files added during the first send with follow-up text %j',
  async (text) => {
    const { inputs, frame, ws, send } = fixture()
    const pending = signal('first')
    const followUp = signal('')
    const chat = conversation({
      ...inputs,
      draftFor: (id) => (id ? followUp : pending),
    })
    const original = new File(['A'], 'part.txt')
    const added = new File(['B'], 'part.txt')
    attachments(pending).value = [original]
    chat.send()
    await vi.waitFor(() => expect(ws.onmessage).toBeTruthy())
    attachments(pending).value = [original, added]
    pending.value = text
    frame(hello)
    await vi.waitFor(() => expect(chat.answering.peek()).toBe(true))
    expect(decode(send.mock.calls.at(-1)![0])).toMatchObject({
      additional_files: [{ data: [65] }],
    })
    expect(chat.draft.peek()).toBe(text)
    expect(attachments(chat.draft).peek()[0]).toBe(added)
    expect(attachments(pending).peek()).toEqual([])
    chat.dispose()
  }
)
