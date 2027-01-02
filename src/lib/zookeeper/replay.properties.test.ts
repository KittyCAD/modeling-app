import { transcript } from '@src/lib/zookeeper/transcript'
import fc from 'fast-check'
import { expect, it, vi } from 'vitest'
import { conversation } from '@src/lib/zookeeper/conversation'

const encode = (frame: unknown) =>
  Array.from(new TextEncoder().encode(JSON.stringify(frame)))
const project = 'local:abc'
const exchange = fc.record({
  activity: fc.array(fc.constantFrom('one', 'two', '三'), { maxLength: 8 }),
  failed: fc.boolean(),
  summary: fc.boolean(),
})

// Build the expected transcript directly from exchanges, before encoding or
// partitioning them. The last prompt alone can still be awaiting a reply.
it('reassembles exchanges and resumes only the unfinished tail regardless of page boundaries', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(exchange, { minLength: 1, maxLength: 10 }),
      fc.boolean(),
      fc.integer({ min: 1, max: 10 }),
      fc.boolean(),
      async (turns, interrupted, size, sameProject) => {
        const frames: unknown[] = []
        const expected: unknown[] = []
        for (const [i, turn] of turns.entries()) {
          const text = 'prompt ' + i
          const results = turn.activity.map((label) => ({
            activity: { kind: 'warning', text: label },
          }))
          frames.push(
            { type: 'user', content: text, project_id: project },
            ...results
          )
          expected.push({ role: 'user', text, replayProject: project })
          if (interrupted && i === turns.length - 1) break
          if (turn.failed) {
            frames.push({ error: { detail: 'Failed' } })
            expected.push({
              role: 'assistant',
              notice: 'error',
              text: 'Failed',
              ...(results.length ? { results } : {}),
            })
            if (turn.summary) {
              frames.push({ end_of_stream: { whole_response: 'Partial' } })
              expected.push({ role: 'assistant', text: 'Partial' })
            }
            continue
          }
          frames.push({ end_of_stream: { whole_response: 'answer ' + i } })
          expected.push({
            role: 'assistant',
            text: 'answer ' + i,
            ...(results.length ? { results } : {}),
          })
        }
        const requests: { cursor: string; request_id: string }[] = []
        const send = vi.fn((data: unknown) => {
          if (typeof data === 'string') {
            const packet = JSON.parse(data)
            if (packet.type === 'fetch_replay_page') requests.push(packet)
          }
        })
        const ws = { send, close: vi.fn() } as unknown as WebSocket
        const capture = vi.fn(async () => ({
          project_id: sameProject ? project : 'local:other',
          project_name: 'demo',
          current_files: {},
        }))
        const begin = vi.fn(() => ({ applyEdits: vi.fn(), finish: vi.fn() }))
        const chat = conversation({
          connect: async () => ws,
          capture,
          begin,
          apply: vi.fn(),
          remember: vi.fn(),
        })
        const receive = (frame: unknown) =>
          ws.onmessage?.(
            new MessageEvent('message', { data: JSON.stringify(frame) })
          )
        try {
          chat.select('chat')
          await Promise.resolve()
          let end = frames.length
          function page(request_id?: string) {
            const start = Math.max(0, end - size)
            receive({
              replay_page: {
                conversation_id: 'chat',
                request_id,
                messages: frames.slice(start, end).map(encode),
                next_cursor: start ? String(start) : undefined,
              },
            })
            end = start
          }
          page()
          receive({ conversation_id: { conversation_id: 'chat' } })
          // Only a tail made entirely of activity needs an automatic lookup.
          const tail = turns[turns.length - 1]
          expect(requests).toHaveLength(
            interrupted && tail.activity.length >= size ? 1 : 0
          )
          let count = 0
          while (end) {
            chat.loadOlder()
            chat.loadOlder()
            expect(requests).toHaveLength(++count)
            const request = requests[count - 1]
            expect(request.cursor).toBe(String(end))
            page(request.request_id)
            expect(requests).toHaveLength(count)
          }
          chat.loadOlder()
          expect(requests).toHaveLength(count)
          const rows = Array.from(chat.messages.peek())
          expect(new Set(rows.map((row) => row.key)).size).toBe(expected.length)
          expect(rows.map(({ key: _key, ...row }) => row)).toEqual(expected)
          expect(chat.history.interrupted.peek()).toBe(
            interrupted ? project : undefined
          )
          expect(capture).not.toHaveBeenCalled()
          expect(begin).not.toHaveBeenCalled()
          await Promise.all([chat.resume(), chat.resume()])
          expect(capture).toHaveBeenCalledTimes(interrupted ? 1 : 0)
          const resumed = interrupted && sameProject
          expect(begin).toHaveBeenCalledTimes(resumed ? 1 : 0)
          if (resumed) {
            const activity = turns[turns.length - 1].activity
            expect(chat.messages.peek().at(-1)?.results ?? []).toEqual(
              activity.map((text) => ({ activity: { kind: 'warning', text } }))
            )
          }
        } finally {
          chat.dispose()
        }
      }
    )
  )
})

it('keeps an error boundary when the server also sends a final summary', async () => {
  const send = vi.fn()
  const ws = { send, close: vi.fn() } as unknown as WebSocket
  const chat = conversation({
    connect: async () => ws,
    begin: vi.fn(),
    capture: vi.fn(),
    apply: vi.fn(),
    remember: vi.fn(),
  })
  const receive = (frame: unknown) =>
    ws.onmessage?.(new MessageEvent('message', { data: JSON.stringify(frame) }))
  try {
    chat.select('chat')
    await Promise.resolve()
    receive({
      replay_page: {
        conversation_id: 'chat',
        messages: [
          { error: { detail: 'Failed' } },
          { end_of_stream: { whole_response: 'Partial edits may remain.' } },
        ].map(encode),
        next_cursor: 'older',
      },
    })
    receive({ conversation_id: { conversation_id: 'chat' } })
    chat.loadOlder()
    receive({
      replay_page: {
        conversation_id: 'chat',
        request_id: JSON.parse(send.mock.calls[1][0]).request_id,
        messages: [
          { type: 'user', content: 'migrate', project_id: project },
          { activity: { kind: 'warning', text: 'check' } },
        ].map(encode),
      },
    })
    expect(chat.messages.peek().at(-1)).toMatchObject({
      role: 'assistant',
      text: 'Partial edits may remain.',
    })
  } finally {
    chat.dispose()
  }
})

// Reading the wire frames is a deterministic measure of replay work. Requests
// for other chats, late replies and duplicate delivery must do no decoding.
it('reads each accepted frame once and ignores stale pages before decoding', () => {
  fc.assert(
    fc.property(
      fc.array(fc.integer({ min: 1, max: 100 }), {
        minLength: 2,
        maxLength: 12,
      }),
      (sizes) => {
        const index = vi.fn()
        const history = transcript(index)
        const send = vi.fn()
        const socket = { send } as unknown as WebSocket
        const bytes = encode({ end_of_stream: { whole_response: 'done' } })
        let reads = 0
        let total = 0
        try {
          for (const [i, size] of sizes.entries()) {
            const frames = new Proxy(
              Array.from({ length: size }, () => bytes),
              {
                get(target, key, receiver) {
                  if (typeof key === 'string' && /^\d+$/.test(key)) reads++
                  return Reflect.get(target, key, receiver)
                },
              }
            )
            if (i) history.older(socket)
            const request_id = i
              ? JSON.parse(send.mock.calls[i - 1][0]).request_id
              : undefined
            const page = {
              conversation_id: 'chat',
              request_id,
              messages: frames,
              next_cursor: String(i + 1),
            }
            history.receive(
              { replay_page: { ...page, conversation_id: 'wrong' } },
              'chat',
              i === 0
            )
            history.receive(
              { replay_page: { ...page, request_id: 'stale' } },
              'chat',
              false
            )
            expect(reads).toBe(total)
            history.receive({ replay_page: page }, 'chat', i === 0)
            history.receive({ replay_page: page }, 'chat', false)
            total += size
            expect(reads).toBe(total)
            expect(history.messages.peek()).toHaveLength(total)
            expect(index).toHaveBeenCalledTimes(i + 1)
          }
        } finally {
          history.reset()
        }
      }
    )
  )
})

it('shares earlier messages across pages and keeps the row index stable while streaming', () => {
  const history = transcript(() => {})
  history.append('user', 'hello')
  history.append('assistant', '')
  const live = history.messages.peek()
  const next = live.updateReply({ text: 'answer' })
  expect(next.keyAt).toBe(live.keyAt)
  expect(next.at(0)).toBe(live.at(0))
  expect(live.at(-1)?.text).toBe('')
  const older = next.prepend([{ role: 'user', key: 2, text: 'earlier' }])
  expect(older.keyAt).not.toBe(next.keyAt)
  expect(older.row(1)).toBe(live.row(0))
  expect(older.at(-1)?.text).toBe('answer')
  expect(older.keyAt(2)).toBe(live.keyAt(1))
})

it('keeps both sides of a split reply when joining three replay pages', () => {
  const history = transcript(() => {})
  const reply = (key: number) => ({
    role: 'assistant' as const,
    key,
    text: String(key),
  })
  const latest = history.messages.peek().prepend([0, 1, 2, 3].map(reply))
  const middle = latest.prepend([4, 5, 6].map(reply))
  const joined = middle.prepend([reply(7)], { ...reply(4), text: 'joined' })
  expect(Array.from(joined, (m) => m.text)).toEqual([
    '7',
    'joined',
    '5',
    '6',
    '0',
    '1',
    '2',
    '3',
  ])
  expect(middle.row(0).text).toBe('4')
  const continued = joined
    .updateReply({ text: 'done' })
    .append({ key: 8, role: 'user', text: 'next' })
  expect(Array.from(continued, (m) => m.text)).toEqual([
    '7',
    'joined',
    '5',
    '6',
    '0',
    '1',
    '2',
    'done',
    'next',
  ])
})

it('keeps compact details with the correct answer across arbitrary page boundaries', () => {
  fc.assert(
    fc.property(
      fc.array(fc.integer({ min: 1, max: 8 }), { minLength: 1, maxLength: 12 }),
      (sizes) => {
        const frames = Array.from({ length: 10 }, (_, i) => [
          { type: 'user', content: 'q' + i, correlation_id: 'request' + i },
          { reasoning: { type: 'text', content: 'body' + i } },
          {
            tool_output: {
              result: {
                type: 'edit',
                outputs: { 'main.kcl': 'unrelated file bytes' },
              },
            },
          },
          { activity: { kind: 'warning', text: 'notice' + i } },
          { end_of_stream: { whole_response: 'answer' + i } },
        ])
          .flat()
          .map(encode)
        const history = transcript(
          () => {},
          ({ kind, value }) => ({
            label: kind,
            format: 'text',
            body: String(value.content ?? value.type),
          })
        )
        let request_id: string | undefined
        const ws = {
          send(text: string) {
            request_id = JSON.parse(text).request_id
          },
        } as WebSocket
        let page = 0
        while (frames.length) {
          if (page) history.older(ws)
          const messages = frames.splice(-sizes[page % sizes.length])
          history.receive(
            {
              replay_page: {
                conversation_id: 'chat',
                messages,
                request_id,
                next_cursor: frames.length ? 'older' : undefined,
              },
            },
            'chat',
            page === 0
          )
          page++
        }
        const rows = history.messages.peek()
        expect(rows).toHaveLength(20)
        for (let i = 0; i < 10; i++) {
          expect(rows.row(i * 2).requestId).toBe('request' + i)
          expect(rows.row(i * 2 + 1).results).toEqual([
            {
              detail: { format: 'text', label: 'reasoning', body: 'body' + i },
            },
            { detail: { format: 'text', label: 'tool', body: 'edit' } },
            { activity: { kind: 'warning', text: 'notice' + i } },
          ])
        }
      }
    )
  )
})

const snapshot = { name: 'view.jpg', mimetype: 'image/jpeg', data: [1, 2] }
function replayWithNotices(notices: number, pageSize: number) {
  const history = transcript(() => {})
  const frames = [
    { type: 'user', content: 'inspect', additional_files: [snapshot] },
    { files: { files: [snapshot] } },
    ...Array.from({ length: notices }, (_, i) => ({
      info: { text: 'notice ' + i },
    })),
    { end_of_stream: { whole_response: 'done' } },
  ].map(encode)
  let request_id: string | undefined
  const ws = {
    send(text: string) {
      request_id = JSON.parse(text).request_id
    },
  } as WebSocket
  let initial = true
  while (frames.length) {
    if (!initial) history.older(ws)
    const messages = frames.splice(-pageSize)
    history.receive(
      {
        replay_page: {
          conversation_id: 'chat',
          messages,
          request_id,
          next_cursor: frames.length ? 'older' : undefined,
        },
      },
      'chat',
      initial
    )
    initial = false
  }
  return [...history.messages.peek()]
}

it('restores an image on its answer when the next page starts with a notice', () => {
  const rows = replayWithNotices(1, 2)
  expect(rows[1].results).toBeUndefined()
  expect(rows[2].results).toMatchObject([{ files: { files: [snapshot] } }])
})

it('keeps uploads and returned images on their owners across pages of notices', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 15 }),
      fc.integer({ min: 1, max: 8 }),
      (notices, size) => {
        const rows = replayWithNotices(notices, size)
        expect(rows[0].attachments).toMatchObject([snapshot])
        expect(rows.slice(1, -1).map((row) => [row.text, row.results])).toEqual(
          Array.from({ length: notices }, (_, i) => ['notice ' + i, undefined])
        )
        expect(rows.at(-1)).toMatchObject({
          text: 'done',
          results: [{ files: { files: [snapshot] } }],
        })
      }
    )
  )
})
