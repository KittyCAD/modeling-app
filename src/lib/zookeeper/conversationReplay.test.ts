import { createConversationReplays } from '@src/lib/zookeeper/conversationReplay'
import { instructionFiles } from '@src/lib/zookeeper/applicationContext'
import {
  addConversationReplayCandidates,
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
            end_of_stream: { whole_response: 'Start a sketch.' },
          }),
          encodeReplayMessage({
            type: 'user',
            content: 'Entered sketch mode',
            additional_files: instructionFiles({
              instructions: 'Continue',
              sketchStep: true,
              sketch: {
                mode: 'editing',
                revision: 1,
                recent: [{ event: 'entered', revision: 1 }],
              },
            }),
          }),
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
