import { expect, it, vi } from 'vitest'
import type { Request } from '@src/lib/codex/ipc'
import { exchange, type Connection } from '@src/lib/codex/protocol'

const cwd = '/parts'
const thread = { cwd, id: 'a' }
const prompt: Request = {
  kind: 'ask',
  prompt: 'Make it wider',
  file: 'main.kcl',
  contents: 'width = 30',
  diagnostics: [],
}
const chatgpt = { account: { type: 'chatgpt' } }
function connection(...responses: Record<string, unknown>[]) {
  const write = vi.fn<Connection['write']>()
  const next = async () => {
    const packet = responses.shift()
    if (!packet) throw new Error('Unexpected request')
    return packet
  }
  return { write, next }
}
const initialized = { id: 1, result: {} }
const signedIn = { id: 2, result: chatgpt }
const started = { id: 3, result: { thread } }
const turn = { id: 4, result: { turn: { id: 'b' } } }
const answer = { text: 'Ready', kcl: 'width = 45' }
function reply(text: string, turnId = 'b') {
  return {
    method: 'item/completed',
    params: { threadId: 'a', turnId, item: { type: 'agentMessage', text } },
  }
}
function completed(status = 'completed') {
  return {
    method: 'turn/completed',
    params: { threadId: 'a', turn: { id: 'b', status } },
  }
}

it('uses a read-only turn and only accepts a final answer for the requested turn', async () => {
  const wire = connection(
    initialized,
    signedIn,
    started,
    turn,
    reply(JSON.stringify(answer)),
    reply('invalid', 'old'),
    completed()
  )
  expect(await exchange(wire, cwd, prompt)).toEqual({
    kind: 'ask',
    threadId: 'a',
    ...answer,
  })
  expect(wire.write).toHaveBeenCalledWith(
    expect.objectContaining({
      method: 'turn/start',
      params: expect.objectContaining({
        approvalPolicy: 'never',
        sandboxPolicy: { type: 'readOnly', networkAccess: false },
        input: [{ type: 'text', text: expect.stringContaining('width = 30') }],
      }),
    })
  )
})

it('rejects failed turns and broken responses even if text arrived', async () => {
  for (const events of [
    [reply(JSON.stringify(answer)), completed('failed')],
    [reply('partial'), completed()],
    [reply(JSON.stringify({ ...answer, kcl: ' ' })), completed()],
  ]) {
    const wire = connection(initialized, signedIn, started, turn, ...events)
    expect(await exchange(wire, cwd, prompt)).toHaveProperty('error')
  }
})

it('does not send a prompt with a different login or a chat from another project', async () => {
  const loggedOut = connection(initialized, {
    id: 2,
    result: { account: { type: 'apiKey' } },
  })
  expect(await exchange(loggedOut, cwd, prompt)).toHaveProperty('error')
  const mismatch = connection(initialized, signedIn, started)
  expect(
    await exchange(mismatch, '/other', { ...prompt, threadId: 'a' })
  ).toHaveProperty('error')
  for (const wire of [loggedOut, mismatch])
    expect(wire.write).not.toHaveBeenCalledWith(
      expect.objectContaining({ method: 'turn/start' })
    )
})

it('only lists this project and displays saved replies without reviving old edits', async () => {
  const list = connection(initialized, signedIn, {
    id: 3,
    result: {
      data: [
        { ...thread, preview: 'My part' },
        { id: 'z', cwd: '/other', name: 'Other project' },
      ],
    },
  })
  expect(await exchange(list, cwd, { kind: 'list' })).toEqual({
    kind: 'list',
    chats: [{ id: 'a', title: 'My part' }],
  })
  const items = [
    {
      type: 'userMessage',
      content: [
        { type: 'text', text: 'Hi\n\n[Zoo Design Studio snapshot]\nhidden' },
      ],
    },
    { type: 'commandExecution', text: 'irrelevant' },
    { type: 'agentMessage', text: JSON.stringify(answer) },
    { type: 'agentMessage', text: 'Ordinary Codex message' },
  ]
  const read = connection(initialized, signedIn, {
    id: 3,
    result: { thread: { ...thread, turns: [{ items }] } },
  })
  expect(await exchange(read, cwd, { kind: 'read', threadId: 'a' })).toEqual({
    kind: 'read',
    messages: [
      { role: 'user', text: 'Hi' },
      { role: 'assistant', text: 'Ready' },
      { role: 'assistant', text: 'Ordinary Codex message' },
    ],
  })
})
