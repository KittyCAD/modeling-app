import { createConversationReplays } from '@src/lib/zookeeper/conversationReplay'
import {
  addConversationReplayCandidates,
  hasUnloadedProjectConversations,
  listProjectConversations,
} from '@src/lib/zookeeper/registry/projectConversations'
import {
  ControllableSetupWebSocket,
  encodeReplayMessage,
} from '@src/lib/zookeeper/testUtils'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  ControllableSetupWebSocket.instances = []
})

it('shows the latest question after loading without fetching older pages', async () => {
  vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
  const id = 'cae87994-be79-4f48-84fe-8435e191ca95'
  const replays = createConversationReplays()
  const rows = () =>
    listProjectConversations(
      {
        path: '/project',
        savedIds: [id],
        catalog: new Map([[id, { summary: 'First prompt', updatedAt: 1 }]]),
        replays: replays.entries.value,
        preparingPrompts: new Map(),
      },
      replays.pending.value
    )
  replays.refresh('test scope', 'token', new Map([[id, 1]]))
  expect(rows()).toMatchObject([{ summaryLoading: true }])
  const [socket] = ControllableSetupWebSocket.instances
  socket.open()
  await Promise.resolve()

  socket.receive(
    {
      replay_page: {
        conversation_id: id,
        next_cursor: 'older',
        messages: [
          encodeReplayMessage({ type: 'user', content: 'Build a bracket' }),
          encodeReplayMessage({
            end_of_stream: { whole_response: 'Use steel?' },
          }),
        ],
      },
    },
    'msgpack'
  )

  await vi.waitFor(() =>
    expect(rows()).toMatchObject([
      {
        status: 'question',
        question: 'Use steel?',
        label: 'Build a bracket',
        summaryLoading: false,
      },
    ])
  )
  expect(
    socket.sentPayloads.map((payload) => JSON.parse(payload).type)
  ).toEqual(['headers'])
  expect(socket.readyState).toBe(ControllableSetupWebSocket.CLOSED)
})

it('does not replay older unknown chats when the newest saved chat is empty', () => {
  const project = {
    path: '/project',
    savedIds: ['older', 'newest'],
    catalog: new Map(),
    preparingPrompts: new Map(),
  }
  const candidates = new Map<string, number>()
  addConversationReplayCandidates(candidates, project, 1, true)
  expect([...candidates.keys()]).toEqual(['newest'])

  candidates.clear()
  addConversationReplayCandidates(
    candidates,
    {
      ...project,
      replays: new Map([['newest', { status: 'idle', updatedAt: 0 }]]),
    },
    1,
    true
  )
  expect(candidates.size).toBe(0)
})

it('uses the saved conversation IDs for each project to decide if it can load more', () => {
  const inputs = {
    path: '/project',
    savedIds: ['known-empty', 'older'],
    catalog: new Map([
      ['known-empty', { summary: '', updatedAt: 1 }],
      ['different-project', { summary: 'Unrelated chat', updatedAt: 2 }],
    ]),
    preparingPrompts: new Map(),
  }

  expect(hasUnloadedProjectConversations(inputs, [])).toBe(true)
  expect(
    hasUnloadedProjectConversations(
      { ...inputs, savedIds: ['known-empty'] },
      []
    )
  ).toBe(false)

  inputs.catalog.set('older', { summary: 'Older chat', updatedAt: 0 })
  expect(hasUnloadedProjectConversations(inputs, [])).toBe(false)
})
