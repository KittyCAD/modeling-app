import { decode } from '@msgpack/msgpack'
import { BillingTransition } from '@src/lib/billing'
import { zooTurn } from '@src/lib/playground/zooTurn'
import { ControllableSetupWebSocket as Socket } from '@src/lib/zookeeper/testUtils'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  Socket.instances = []
})

async function connect() {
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
      version: 1,
      context: 'view',
      history: [],
      prompt: 'Rename the game',
    },
    'world-id',
    { 'game.ts': 'title = "Old"' },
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
  }
  return { socket, result, send, controller, ready }
}

it('authenticates, sends only a Play project, receives an edit and refreshes usage once', async () => {
  const { socket, result, send, ready } = await connect()
  expect(socket.sentPayloads).toContain(
    JSON.stringify({
      type: 'headers',
      headers: { Authorization: 'Bearer test-token' },
    })
  )
  await ready()
  const messages = socket.sentPayloads.filter(
    (data) => typeof data !== 'string'
  )
  expect(messages).toHaveLength(1)
  const message = decode(messages[0])
  expect(message).toMatchObject({
    type: 'user',
    project_id: 'local:play-world-id',
    content: 'Rename the game',
    active_file: 'PLAY.md',
    current_files: { 'PLAY.md': expect.any(Array) },
    additional_files: [expect.objectContaining({ name: 'APP_USAGE.md' })],
  })
  expect(JSON.stringify(message)).not.toContain('test-token')
  socket.receive(
    {
      client_command_request: {
        request_id: 'one',
        command_id: 'play.replace',
        catalog_revision: 1,
        arguments: { path: 'game.ts', before: '"Old"', after: '"New"' },
      },
    },
    'msgpack'
  )
  await vi.waitFor(() =>
    expect(socket.sentPayloads.at(-1)).toContain('succeeded')
  )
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
