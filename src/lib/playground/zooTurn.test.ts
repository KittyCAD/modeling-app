import { decode } from '@msgpack/msgpack'
import { BillingTransition } from '@src/lib/billing'
import { zooTurn } from '@src/lib/playground/zooTurn'
import {
  encodeReplayMessage,
  ControllableSetupWebSocket as Socket,
} from '@src/lib/zookeeper/testUtils'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  Socket.instances = []
})

type Turn = {
  projectId: string
  version: number
  prompt: string
  files: Record<string, string>
  playerView?: string
  references?: string[]
}

type Edit =
  | { path: string; before: string; after: string }
  | { path: string; content: string }

async function connect(
  { projectId, version, prompt, files, playerView, references }: Turn = {
    projectId: 'world-id',
    version: 1,
    prompt: 'Rename the game',
    files: { 'game.ts': 'title = "Old"' },
  }
) {
  vi.stubGlobal('WebSocket', Socket)
  const controller = new AbortController()
  onTestFinished(() => controller.abort())
  const send = vi.fn()
  const result = zooTurn(
    { send },
    'test-token',
    {
      type: 'design',
      id: 'turn',
      version,
      context: 'view',
      history: [],
      prompt,
      playerView,
      references,
    },
    projectId,
    files,
    controller.signal,
    vi.fn()
  )
  const socket = Socket.instances[0]
  socket.open()
  await vi.waitFor(() =>
    expect(
      socket.sentPayloads.some(
        (data) =>
          typeof data === 'string' &&
          data.includes('update_client_command_schema')
      )
    ).toBe(true)
  )
  expect(send).not.toHaveBeenCalled()
  async function ready() {
    socket.receive({
      conversation_id: { conversation_id: crypto.randomUUID() },
    })
    await vi.waitFor(() =>
      expect(send).toHaveBeenCalledWith({
        type: BillingTransition.UsageStarted,
      })
    )
    const messages = socket.sentPayloads.filter(
      (data) => typeof data !== 'string'
    )
    expect(messages).toHaveLength(1)
    return decode(messages[0])
  }
  async function edit(args: Edit) {
    const index = socket.sentPayloads.length
    socket.receive(
      {
        client_command_request: {
          request_id: String(index),
          command_id: 'content' in args ? 'play.create' : 'play.replace',
          catalog_revision: 1,
          arguments: args,
        },
      },
      'msgpack'
    )
    await vi.waitFor(() =>
      expect(JSON.parse(socket.sentPayloads[index])).toMatchObject({
        request_id: String(index),
        status: 'succeeded',
        result: { staged: args.path },
      })
    )
  }
  return { socket, result, send, controller, ready, edit }
}

it('authenticates, sends only a Play project, receives an edit and refreshes usage once', async () => {
  const { socket, result, send, ready, edit } = await connect()
  expect(socket.sentPayloads).toContain(
    JSON.stringify({
      type: 'headers',
      headers: { Authorization: 'Bearer test-token' },
    })
  )
  const message = await ready()
  expect(message).toMatchObject({
    type: 'user',
    project_id: 'local:play-world-id',
    content: 'Rename the game',
    active_file: 'PLAY.md',
    current_files: { 'PLAY.md': expect.any(Array) },
    additional_files: [expect.objectContaining({ name: 'APP_USAGE.md' })],
  })
  expect(JSON.stringify(message)).not.toContain('test-token')
  await edit({ path: 'game.ts', before: '"Old"', after: '"New"' })
  socket.receive({ end_of_stream: { whole_response: 'Renamed the game.' } })
  expect(await result).toMatchObject({
    changes: { 'game.ts': 'title = "New"' },
  })
  expect(socket.close).toHaveBeenCalledOnce()
  expect(send.mock.calls).toEqual([
    [{ type: BillingTransition.UsageStarted }],
    [{ type: BillingTransition.UsageEnded }],
    [{ type: BillingTransition.Update, apiToken: 'test-token' }],
  ])
})

it('sends the rendered player view and references as separate image attachments in one turn', async () => {
  const { ready, socket, result } = await connect({
    projectId: 'lake',
    version: 43,
    prompt: 'Can you see the lilacs between the portals?',
    files: { 'game.ts': 'openScene()' },
    playerView: 'data:image/jpeg;base64,/9j/2Q==',
    references: ['data:image/png;base64,iVBORw=='],
  })
  const message = await ready()
  expect(message).toMatchObject({
    current_files: {
      'PLAY.md': encodeReplayMessage({
        view: 'view',
        history: [],
        version: 43,
        entry: 'openScene()',
      }),
    },
    additional_files: [
      {
        name: 'reference-1.png',
        mimetype: 'image/png',
        data: [137, 80, 78, 71],
      },
      {
        name: 'player-view.jpg',
        mimetype: 'image/jpeg',
        data: [255, 216, 255, 217],
      },
      { name: 'APP_USAGE.md' },
    ],
  })
  socket.receive({ end_of_stream: { whole_response: 'I see them.' } })
  expect(await result).toMatchObject({
    say: expect.stringContaining('I see them.'),
    changes: {},
  })
})

it.each<Turn & { edits: Edit[]; changes: Record<string, string> }>([
  {
    projectId: 'lake',
    version: 38,
    prompt:
      'Improve the bookshelf in the lakehouse. Make it feel more detailed and lived-in.',
    files: { 'game.ts': 'openScene()', 'buildings.ts': 'shelf([])' },
    edits: [
      { path: 'buildings.ts', before: '[]', after: '[books]' },
      { path: 'buildings.ts', before: 'books', after: 'books, lantern' },
    ],
    changes: { 'buildings.ts': 'shelf([books, lantern])' },
  },
  {
    projectId: 'platformer',
    version: 1,
    prompt:
      'Add a special item to this platformer that I can pick up and use. Surprise me!',
    files: { 'game.ts': 'keys(jump)', 'level.ts': 'spawn(stars)' },
    edits: [
      { path: 'level.ts', before: 'stars', after: 'stars, moth' },
      { path: 'game.ts', before: 'jump', after: 'jump, boost' },
    ],
    changes: {
      'game.ts': 'keys(jump, boost)',
      'level.ts': 'spawn(stars, moth)',
    },
  },
  {
    projectId: 'rally',
    version: 10,
    prompt: 'Improve the overall driving feel and timing in this car game.',
    files: { 'game.ts': 'race(300)', 'play.json': '{"controls":["Steer"]}' },
    edits: [
      { path: 'game.ts', before: '300', after: '220' },
      { path: 'play.json', before: 'Steer', after: 'Hold to steer' },
    ],
    changes: {
      'game.ts': 'race(220)',
      'play.json': '{"controls":["Hold to steer"]}',
    },
  },
  {
    projectId: 'lake',
    version: 39,
    prompt:
      'Create an alternative outfit for yourself in Pinewater. Let me switch between it and your original ranger outfit.',
    files: { 'game.ts': 'openScene()', 'game.css': '.outfit{display:none}' },
    edits: [
      { path: 'live/wardrobe.ts', content: 'toggle(ranger)' },
      { path: 'live/wardrobe.ts', before: 'ranger', after: 'ranger, sailor' },
      { path: 'game.css', before: 'none', after: 'block' },
    ],
    changes: {
      'live/wardrobe.ts': 'toggle(ranger, sailor)',
      'game.css': '.outfit{display:block}',
    },
  },
])('stages one proposal for $projectId v$version: $prompt', async (turn) => {
  const { socket, result, send, ready, edit } = await connect(turn)
  expect(await ready()).toMatchObject({
    project_id: 'local:play-' + turn.projectId,
    content: turn.prompt,
    current_files: {
      'PLAY.md': encodeReplayMessage({
        view: 'view',
        history: [],
        version: turn.version,
        entry: turn.files['game.ts'],
      }),
    },
  })
  for (const args of turn.edits) await edit(args)
  expect(send).toHaveBeenCalledOnce()
  socket.receive({ end_of_stream: { whole_response: 'Done.' } })
  expect(await result).toEqual({
    say: 'Done.',
    summary: 'Done.',
    changes: turn.changes,
  })
  expect(send).toHaveBeenCalledTimes(3)
})

it('reports billing denials before sending, without starting a usage estimate', async () => {
  const { socket, result, send } = await connect()
  socket.receive({
    access_denied: {
      code: 'payment_method_failed',
      detail: 'Update your payment method.',
      retryable: false,
    },
  })
  expect(await result).toEqual(
    new Error('Update your payment method. Check Usage and billing.')
  )
  expect(send).not.toHaveBeenCalled()
  expect(socket.sentPayloads.every((value) => typeof value === 'string')).toBe(
    true
  )
})

it.each(['cancel', 'disconnect', 'cad', 'error', 'denied'])(
  'discards a pending draft on %s and ends usage',
  async (reason) => {
    const { socket, result, controller, send, ready } = await connect()
    await ready()
    if (reason === 'cancel') controller.abort()
    if (reason === 'disconnect') socket.closeWithCode(1006)
    if (reason === 'cad')
      socket.receive({ tool_output: { result: { type: 'edit_kcl_code' } } })
    if (reason === 'error') socket.receive({ error: { detail: 'No credits' } })
    if (reason === 'denied')
      socket.receive({
        access_denied: {
          code: 'billing_threshold_reached',
          detail: 'Limit reached.',
          retryable: false,
        },
      })
    expect(await result).toBeInstanceOf(Error)
    if (reason === 'cancel')
      expect(socket.sentPayloads).toContain(
        JSON.stringify({ type: 'system', command: 'cancel' })
      )
    expect(send).toHaveBeenCalledTimes(3)
    expect(send).toHaveBeenLastCalledWith({
      type: BillingTransition.Update,
      apiToken: 'test-token',
    })
    expect(Socket.instances).toHaveLength(1)
  }
)
