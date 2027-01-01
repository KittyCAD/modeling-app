import { createProjectForTest } from '@src/lib/projectTestUtils'
import { createReasoningModes } from '@src/lib/zookeeper/reasoningModes'
import type { ZookeeperActivity } from '@src/lib/zookeeper/activityMessages'
import { parse as uuidParse } from 'uuid'
import {
  ControllableSetupWebSocket,
  encodeReplayMessage,
} from '@src/lib/zookeeper/testUtils'
import type {
  AttachmentRef,
  ClientErrorReport,
  MlCopilotFile,
  MlCopilotServerMessage,
} from '@kittycad/lib'
import { signal } from '@preact/signals-core'
import * as msgpack from '@msgpack/msgpack'
import {
  initializeClientErrorReporting,
  resetReportedClientErrorsForTests,
} from '@src/lib/clientErrors'
import type { FileMeta } from '@src/lib/types'
import {
  appendReplayMessages,
  prependReplayMessages,
  type Exchange,
  type Conversation,
  createZookeeperManagerActor,
  createZookeeperCorrelation,
  getZookeeperAttachmentKey,
  hasBeenInterruptedOnLast,
  type MlCopilotModeOption,
  NUMBER_OF_ZOOKEEPER_SETUP_ATTEMPTS,
  parseMlCopilotModesResult,
  toMlCopilotFile,
  ZOOKEEPER_HEARTBEAT_INTERVAL_MS,
  ZOOKEEPER_HEARTBEAT_TIMEOUT_MS,
  ZOOKEEPER_REPLAY_PAGE_TIMEOUT_MS,
  ZOOKEEPER_SETUP_ATTEMPT_TIMEOUT_MS,
  ZOOKEEPER_SETUP_INACTIVITY_TIMEOUT_MS,
  ZookeeperConversationToMarkdown,
  type ZookeeperManagerActor,
  type ZookeeperManagerContext,
  type ZookeeperManagerEvents,
  ZookeeperManagerStates,
  ZookeeperManagerTransitions,
  ZookeeperSetupErrors,
  zookeeperManagerMachine,
  zookeeperDefaultContext,
  stopZookeeperManagerActor,
  ZOOKEEPER_RESUME_SUPERSEDED_CLOSE_CODE,
  ZOOKEEPER_MAX_MESSAGE_BYTES,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import * as zookeeperPromptRequest from '@src/lib/zookeeper/zookeeperPromptRequest'
import {
  getRestorableMigrationOriginal,
  recordMigrationRestoreCandidate,
  saveMigrationOriginal,
} from '@src/lib/zookeeper/kclMigrationRestore'
import { S } from '@src/machines/utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createActor, fromPromise, toPromise, waitFor } from 'xstate'
import toast from 'react-hot-toast'

let stopClientErrorReporting: (() => void) | undefined
function stubClientErrorFetch() {
  resetReportedClientErrorsForTests()
  stopClientErrorReporting = initializeClientErrorReporting(signal(true))
  const reports: ClientErrorReport[] = []
  const fetchMock = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (_input, init) => {
      if (typeof init?.body !== 'string') {
        throw new Error('Expected a client error report request body')
      }
      reports.push(JSON.parse(init.body))

      return new Response(JSON.stringify({ accepted: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    })
  return { fetchMock, reports }
}

describe('appendReplayMessages', () => {
  const notice = { info: { text: 'Previous activity' } }
  const request = { type: 'user', content: 'Make a bracket' }
  const reasoning = {
    reasoning: { type: 'text', content: 'Checking constraints' },
  }
  const activity = {
    activity: {
      kind: 'commentary',
      text: 'Checking the model.',
    } satisfies ZookeeperActivity,
  }
  const answer = { end_of_stream: { whole_response: 'Bracket created.' } }
  const nextRequest = { type: 'user', content: 'Add a hole' }
  const messages = [
    notice,
    request,
    reasoning,
    activity,
    { delta: { delta: 'Bracket ' } },
    answer,
    nextRequest,
  ].map(encodeReplayMessage)

  it.each(Array.from({ length: messages.length + 1 }, (_, index) => index))(
    'joins an older page split at message %i without changing the loaded exchanges',
    (boundary) => {
      const newer: Exchange[] = []
      appendReplayMessages(newer, messages.slice(boundary))
      const before = structuredClone(newer)
      const expected: Exchange[] = []
      appendReplayMessages(expected, messages)
      expect(prependReplayMessages(newer, messages.slice(0, boundary))).toEqual(
        expected
      )
      expect(newer).toEqual(before)
    }
  )

  it.each(Array.from({ length: messages.length + 1 }, (_, index) => index))(
    'preserves exchanges when chunks split at message %i',
    (boundary) => {
      const exchanges: Exchange[] = []
      appendReplayMessages(exchanges, messages.slice(0, boundary))
      appendReplayMessages(exchanges, messages.slice(boundary))

      expect(exchanges).toEqual([
        { responses: [notice], deltasAggregated: '' },
        {
          request,
          responses: [reasoning, activity, answer],
          deltasAggregated: 'Bracket created.',
        },
        { request: nextRequest, responses: [], deltasAggregated: '' },
      ])
    }
  )
})

class TestSocket extends EventTarget {
  sentPayloads: string[] = []
  readyState: number = WebSocket.CLOSED

  send(payload: string) {
    this.sentPayloads.push(payload)
  }

  close = vi.fn()
}

type TestWebSocket = Pick<ZookeeperManagerContext, 'ws'>['ws'] & TestSocket
type SetupActorInput = {
  event: Extract<ZookeeperManagerEvents, { type: ZookeeperManagerStates.Setup }>
  context: ZookeeperManagerContext
}

const completedConversationStartedAt = new Date('2026-07-15T12:00:00.000Z')

describe('completed live edit retention', () => {
  const actors: ReturnType<typeof createZookeeperManagerActor>[] = []
  afterEach(() => {
    for (const actor of actors.splice(0)) actor.stop()
    localStorage.removeItem('zookeeper.migrationOriginals.conversation-id')
    localStorage.removeItem('zookeeper.migrationRestoreCandidate./demo')
    vi.restoreAllMocks()
  })

  const edit = (code = 'width = 25'): MlCopilotServerMessage => ({
    tool_output: {
      result: {
        type: 'edit_kcl_code',
        status_code: 200,
        outputs: { 'main.kcl': code },
        zookeeper_edit_patch: {
          run_id: 'run-1',
          changed_files: [
            { status: 'created', path: 'main.kcl', contents: code },
          ],
        },
      },
    },
  })
  const answer = (text = 'Done'): MlCopilotServerMessage => ({
    end_of_stream: { whole_response: text },
  })

  async function ready() {
    const ws: TestWebSocket = new TestSocket() as TestWebSocket
    ws.readyState = WebSocket.OPEN
    const machine = zookeeperManagerMachine.provide({
      actors: {
        [ZookeeperManagerStates.Setup]: fromPromise<
          Partial<ZookeeperManagerContext>,
          SetupActorInput
        >(async () => ({
          ws,
          conversationId: 'conversation-id',
          conversation: {
            exchanges: [{ responses: [], deltasAggregated: '' }],
          },
        })),
      },
    })
    const actor = createActor(machine, { input: { apiToken: 'token' } }).start()
    actors.push(actor)
    actor.send({
      type: ZookeeperManagerTransitions.CacheSetupAndConnect,
      refParentSend: (event) => actor.send(event),
    })
    await waitFor(actor, (state) =>
      state.matches(ZookeeperManagerStates.WaitForContinueCheck)
    )
    actor.send({
      type: ZookeeperManagerStates.ContinueCheck,
      projectName: 'demo',
      projectFiles: [],
    })
    await waitFor(actor, (state) => state.matches(ZookeeperManagerStates.Ready))
    return {
      actor,
      ws,
      receive: (response: MlCopilotServerMessage) =>
        actor.send({
          type: ZookeeperManagerTransitions.ResponseReceive,
          response,
        }),
      applied: (response: MlCopilotServerMessage) =>
        actor.send({ type: ZookeeperManagerTransitions.EditApplied, response }),
      exchange: () => actor.getSnapshot().context.conversation?.exchanges[0],
    }
  }

  it.each(['admitted', 'rejected'])('Restore when %s', async (status) => {
    const { actor, ws, receive } = await ready()
    receive(answer('Ready'))
    const send = vi.spyOn(ws, 'send')
    const code = '@settings(kclVersion = 2.0)'
    const projectSnapshot = {
      project_id: 'local:demo',
      snapshot_id: 'snapshot-1',
    }
    const files = {
      'parts/main.kcl': Array.from(new TextEncoder().encode(code)),
    }
    vi.spyOn(
      zookeeperPromptRequest,
      'constructZookeeperUserPromptRequest'
    ).mockResolvedValueOnce({
      body: {
        prompt: 'Migrate this project to KCL 3.0.',
        project_name: 'demo',
      },
      activeFile: 'parts/main.kcl',
      files: Object.entries(files).map(([name, data]) => ({
        name,
        data: new Blob([new Uint8Array(data)]),
      })),
    })
    actor.send({
      type: ZookeeperManagerTransitions.MessageSend,
      prompt: 'Migrate this project to KCL 3.0.',
      projectForPromptOutput: {
        name: 'demo',
        path: '/demo',
        children: [],
        default_file: '/demo/parts/main.kcl',
        directory_count: 0,
        kcl_file_count: 1,
        metadata: null,
        readWriteAccess: true,
      },
      applicationProjectDirectory: '/',
      fileSelectedDuringPrompting: {
        entry: {
          name: 'main.kcl',
          path: '/demo/parts/main.kcl',
          children: null,
        },
        content: code,
      },
      projectFiles: [],
      selections: null,
      artifactGraph: new Map(),
      engineApiCallId: 'engine-api-call-id',
      resolveReferences: async () => [],
      migration: { request_id: 'request-1', project_snapshot: projectSnapshot },
    })
    await waitFor(actor, (state) => state.context.awaitingResponse)
    expect(send).toHaveBeenCalledOnce()
    const payload: unknown = send.mock.calls[0][0]
    if (!(payload instanceof Uint8Array))
      throw new Error('Expected MessagePack payload')
    expect(msgpack.decode(payload)).toEqual({
      type: 'migrate_kcl',
      request: {
        request_id: 'request-1',
        project_snapshot: projectSnapshot,
        target: '3.0',
        entrypoint: 'parts/main.kcl',
        current_files: files,
      },
    })
    expect(
      actor.getSnapshot().context.conversation?.exchanges.at(-1)?.request
    ).toMatchObject({
      type: 'user',
      content: 'Migrate this project to KCL 3.0.',
    })
    const beforeAck = await ready()
    expect(
      beforeAck.actor.getSnapshot().context.migrationOriginals
    ).toContainEqual(
      expect.objectContaining({
        requestId: 'request-1',
        projectId: projectSnapshot.project_id,
      })
    )
    const error = { error: { detail: 'Migration could not complete.' } }
    const getExchanges = () =>
      actor.getSnapshot().context.conversation?.exchanges ?? []
    if (status === 'rejected') {
      receive(error)
      expect(actor.getSnapshot().context.awaitingResponse).toBe(false)
      expect(getExchanges().at(-1)).toMatchObject({ responses: [error] })
      const reconnected = await ready()
      expect(
        reconnected.actor.getSnapshot().context.migrationOriginals
      ).toEqual([])
      return
    }

    receive({
      kcl_migration_operation: {
        operation: {
          id: 'request-1',
          project_snapshot: projectSnapshot,
          target: '3.0',
          deadline: '2026-11-10T12:00:00Z',
          status: 'running',
        },
      },
    })
    const appliedEdit = edit()
    receive(appliedEdit)
    receive(error)
    expect(actor.getSnapshot().context.awaitingResponse).toBe(true)
    expect(hasBeenInterruptedOnLast(getExchanges())).toBe(true)

    const completion = {
      end_of_stream: {
        id: 'prompt-1',
        whole_response: 'Partial edits may remain.',
      },
    }
    receive(completion)
    expect(actor.getSnapshot().context.awaitingResponse).toBe(false)
    const exchange = getExchanges().at(-1)
    expect(exchange).toMatchObject({
      request: { type: 'user', content: 'Migrate this project to KCL 3.0.' },
      responses: [appliedEdit, error, completion],
      deltasAggregated: completion.end_of_stream.whole_response,
    })
    expect(
      getRestorableMigrationOriginal(
        '/demo',
        exchange,
        actor.getSnapshot().context.migrationOriginals
      )
    ).toMatchObject({ requestId: 'request-1', promptId: 'prompt-1' })
    actor.send({
      type: ZookeeperManagerTransitions.MigrationRestored,
      requestId: 'request-1',
    })
    const restored = expect.objectContaining({
      requestId: 'request-1',
      promptId: 'prompt-1',
      restored: true,
    })
    expect(actor.getSnapshot().context.migrationOriginals).toEqual([restored])
    const reconnected = await ready()
    expect(reconnected.actor.getSnapshot().context.migrationOriginals).toEqual([
      restored,
    ])
  })

  it('releases applied snapshots at the final answer without changing visible messages or the worker payload', async () => {
    const { receive, applied, exchange } = await ready()
    const result = edit()
    const original = JSON.stringify(result)
    const reasoning: MlCopilotServerMessage = {
      reasoning: { type: 'markdown', content: 'Keep this reasoning' },
    }
    const files: MlCopilotServerMessage = {
      files: {
        files: [{ name: 'part.step', mimetype: 'application/step', data: [] }],
      },
    }
    const final = answer()
    receive(reasoning)
    receive(result)
    applied(result)
    receive(files)
    expect(exchange()?.responses).toContain(result)
    receive(final)
    expect(exchange()?.responses).toEqual([reasoning, files, final])
    expect(exchange()?.appliedEditResponses).toBeUndefined()
    expect(JSON.stringify(result)).toBe(original)
  })

  it('waits for an acknowledgement after EOS without advancing live message state', async () => {
    const { actor, receive, applied, exchange } = await ready()
    const result = edit()
    const final = answer()
    receive(result)
    receive(final)
    const before = actor.getSnapshot().context
    expect(exchange()?.responses).toEqual([result, final])
    applied(result)
    expect(exchange()?.responses).toEqual([final])
    expect(actor.getSnapshot().context).toMatchObject({
      lastMessageId: before.lastMessageId,
      lastMessageType: before.lastMessageType,
      awaitingResponse: before.awaitingResponse,
    })
    expect(before.conversation?.exchanges[0].responses).toEqual([result, final])
  })

  it('preserves cleanup acknowledged while the next prompt is preparing', async () => {
    const { actor, receive, applied, exchange } = await ready()
    const result = edit()
    const final = answer('First turn complete')
    receive(result)
    receive(final)
    expect(exchange()?.responses).toEqual([result, final])

    let finishPreparation!: (
      request: zookeeperPromptRequest.ZookeeperUserPromptRequest
    ) => void
    const preparation =
      new Promise<zookeeperPromptRequest.ZookeeperUserPromptRequest>(
        (resolve) => {
          finishPreparation = resolve
        }
      )
    const prepare = vi
      .spyOn(zookeeperPromptRequest, 'constructZookeeperUserPromptRequest')
      .mockReturnValueOnce(preparation)
    const currentFile = {
      entry: { name: 'main.kcl', path: '/demo/main.kcl', children: null },
      content: 'width = 25',
    }
    actor.send({
      type: ZookeeperManagerTransitions.MessageSend,
      prompt: 'Next turn',
      projectForPromptOutput: createProjectForTest('/demo', {
        name: 'demo',
        children: [currentFile.entry],
        default_file: currentFile.entry.path,
        kcl_file_count: 1,
      }),
      applicationProjectDirectory: '/',
      fileSelectedDuringPrompting: currentFile,
      projectFiles: [],
      selections: null,
      artifactGraph: new Map(),
      engineApiCallId: 'engine-api-call-id',
      resolveReferences: async () => [],
    })
    await vi.waitFor(() => expect(prepare).toHaveBeenCalledOnce())
    applied(result)
    expect(exchange()?.responses).toEqual([final])

    finishPreparation({
      body: { prompt: 'Next turn', project_name: 'demo' },
      files: [],
    })
    await waitFor(actor, (state) =>
      state.matches({
        [ZookeeperManagerStates.Ready]: {
          [ZookeeperManagerStates.Request]: S.Await,
        },
      })
    )
    expect.soft(exchange()?.responses).toEqual([final])
    expect(actor.getSnapshot().context.conversation?.exchanges).toHaveLength(2)
    expect(
      actor.getSnapshot().context.conversation?.exchanges[1]
    ).toMatchObject({
      request: { type: 'user', content: 'Next turn', project_name: 'demo' },
      responses: [],
    })

    const nextFinal = answer('Second turn complete')
    receive(nextFinal)
    expect.soft(exchange()?.responses).toEqual([final])
    expect(exchange()?.appliedEditResponses).toBeUndefined()
    expect(
      actor.getSnapshot().context.conversation?.exchanges[1].responses
    ).toEqual([nextFinal])
  })

  it.each([undefined, '', ' \n '])(
    'keeps applied edits when the final answer is %j',
    async (text) => {
      const { receive, applied, exchange } = await ready()
      const result = edit()
      receive(result)
      applied(result)
      receive({ end_of_stream: { whole_response: text } })
      expect(exchange()?.responses).toContain(result)
    }
  )

  it('keeps failed tools, even if mistakenly acknowledged', async () => {
    const { receive, applied, exchange } = await ready()
    const failures: MlCopilotServerMessage[] = [
      {
        tool_output: {
          result: {
            type: 'edit_kcl_code',
            status_code: 500,
            outputs: { 'main.kcl': 'keep' },
          },
        },
      },
      {
        tool_output: {
          result: {
            type: 'edit_kcl_code',
            status_code: 200,
            error: 'failed locally',
            outputs: { 'main.kcl': 'keep' },
          },
        },
      },
    ]
    for (const result of failures) {
      receive(result)
      applied(result)
    }
    receive(answer())
    expect(exchange()?.responses.slice(0, 2)).toEqual(failures)
    expect(exchange()?.appliedEditResponses).toBeUndefined()
  })

  it('does not use an earlier final answer to discard an interrupted tail', async () => {
    const { receive, applied, exchange } = await ready()
    const completed = edit('completed')
    const unfinished = edit('unfinished')
    receive(completed)
    receive(answer())
    receive(unfinished)
    applied(unfinished)
    applied(completed)
    receive({ error: { detail: 'Interrupted' } })
    expect(exchange()?.responses).toEqual([answer(), unfinished])
    expect(exchange()?.appliedEditResponses).toEqual([unfinished])
  })

  it.each<
    | ZookeeperManagerTransitions.AbruptClose
    | ZookeeperManagerTransitions.ConversationClose
  >([
    ZookeeperManagerTransitions.AbruptClose,
    ZookeeperManagerTransitions.ConversationClose,
  ])(
    'ignores stale acknowledgements after %s replaces the transcript',
    async (type) => {
      const { actor, receive, applied, exchange } = await ready()
      const previous = edit()
      receive(previous)
      receive(answer())
      actor.send({ type })
      await waitFor(actor, (state) => state.matches(S.Await))
      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        refParentSend: (event) => actor.send(event),
      })
      await waitFor(actor, (state) =>
        state.matches(ZookeeperManagerStates.WaitForContinueCheck)
      )
      actor.send({
        type: ZookeeperManagerStates.ContinueCheck,
        projectName: 'demo',
        projectFiles: [],
      })
      await waitFor(actor, (state) =>
        state.matches(ZookeeperManagerStates.Ready)
      )
      const current = edit()
      receive(current)
      receive(answer())
      applied(previous)
      expect(exchange()?.responses).toEqual([current, answer()])
      expect(exchange()?.appliedEditResponses).toBeUndefined()
      applied(current)
      expect(exchange()?.responses).toEqual([answer()])
    }
  )

  it.each<
    ZookeeperManagerTransitions.Cancel | ZookeeperManagerTransitions.Interrupt
  >([
    ZookeeperManagerTransitions.Cancel,
    ZookeeperManagerTransitions.Interrupt,
  ])('keeps applied edits after %s without a final answer', async (type) => {
    const { actor, receive, applied, exchange } = await ready()
    const result = edit()
    receive(result)
    applied(result)
    actor.send({ type })
    await waitFor(actor, (state) =>
      state.matches({
        [ZookeeperManagerStates.Ready]: {
          [ZookeeperManagerStates.Request]: S.Await,
        },
      })
    )
    expect(exchange()?.responses).toEqual([result])
  })

  it('does not retain large applied outputs or acknowledgement references across completed runs', async () => {
    const { receive, applied, exchange } = await ready()
    for (let run = 0; run < 20; run++) {
      const result = edit('x'.repeat(1_000_000))
      receive(result)
      applied(result)
      expect(JSON.stringify(exchange()).length).toBeGreaterThan(2_000_000)
      receive(answer(`Completed ${run}`))
      expect(JSON.stringify(exchange()).length).toBeLessThan(5_000)
      expect(exchange()?.appliedEditResponses).toBeUndefined()
    }
    expect(exchange()?.responses).toHaveLength(20)
  })
})

describe('toMlCopilotFile', () => {
  it('turns missing attachment reads into an actionable privacy-safe error', async () => {
    const file = {
      name: 'private-customer-file.step',
      type: 'application/step',
      arrayBuffer: vi
        .fn()
        .mockRejectedValue(
          new DOMException(
            'A requested file could not be found',
            'NotFoundError'
          )
        ),
    } as unknown as File

    const result = await toMlCopilotFile(file)

    expect(result).toMatchObject({
      name: 'ZookeeperAttachmentReadError',
      message:
        "We couldn't read the attachment. It may have been moved, deleted, or become unavailable. Reattach it and try again.",
    })
    expect(result).toBeInstanceOf(Error)
    expect((result as Error).message).not.toContain(file.name)
  })

  it('preserves unexpected attachment read errors', async () => {
    const readError = new Error('Unexpected read failure')
    const file = {
      name: 'attachment.step',
      type: 'application/step',
      arrayBuffer: vi.fn().mockRejectedValue(readError),
    } as unknown as File

    await expect(toMlCopilotFile(file)).resolves.toBe(readError)
  })
})

describe('createZookeeperCorrelation', () => {
  it('creates a unique correlation ID and includes the Engine API call ID', () => {
    const first = createZookeeperCorrelation('engine-api-call-id')
    const second = createZookeeperCorrelation('engine-api-call-id')

    expect(first.correlation_id).not.toBe(second.correlation_id)
    expect(first.correlation_id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    )
    expect(first.engine_api_call_id).toBe('engine-api-call-id')
  })

  it('omits the Engine API call ID before an Engine session exists', () => {
    expect(createZookeeperCorrelation(undefined)).not.toHaveProperty(
      'engine_api_call_id'
    )
  })
})

describe('hasBeenInterruptedOnLast', () => {
  const conversationEndingWith = (
    response: Conversation['exchanges'][number]['responses'][number]
  ): Conversation => ({
    exchanges: [
      {
        responses: [response],
        deltasAggregated: '',
      },
    ],
  })

  it('treats error and end-of-stream responses as complete', () => {
    expect(
      hasBeenInterruptedOnLast(
        conversationEndingWith({ error: { detail: 'Request failed.' } })
          .exchanges
      )
    ).toBe(false)
    expect(
      hasBeenInterruptedOnLast(
        conversationEndingWith({
          end_of_stream: { whole_response: 'Done.' },
        }).exchanges
      )
    ).toBe(false)
  })

  it('treats an info response as an interrupted exchange', () => {
    expect(
      hasBeenInterruptedOnLast(
        conversationEndingWith({ info: { text: 'Retrying…' } }).exchanges
      )
    ).toBe(true)
  })
})

const completedConversation: Conversation = {
  exchanges: [
    {
      deltasAggregated: '',
      request: {
        type: 'user',
        content: 'make me a sandwich',
      },
      responses: [
        {
          end_of_stream: {
            whole_response: 'sandwich complete',
          },
        },
      ],
      startedAt: completedConversationStartedAt,
    },
  ],
}

describe('zookeeperManagerMachine', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ControllableSetupWebSocket.instances = []
  })

  it('creates a started manager actor', () => {
    const actor = createZookeeperManagerActor('api-token')

    expect(actor.getSnapshot().status).toBe('active')
    expect(actor.getSnapshot().context.apiToken).toBe('api-token')

    stopZookeeperManagerActor(actor)
  })

  afterEach(() => {
    stopClientErrorReporting?.()
    stopClientErrorReporting = undefined
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  describe('parseMlCopilotModesResult', () => {
    const modes = [
      {
        id: 'standard',
        label: 'Standard',
        description: 'Faster reasoning. Best for quick edits and simple tasks.',
        icon: 'stopwatch',
      },
      {
        id: 'deep',
        label: 'Deep',
        description: 'More thorough reasoning. Best for complex designs.',
        icon: 'brain',
      },
    ]
    const parsedModes = modes.map((mode) => ({ ...mode, disabled: false }))

    it.each(['Home', 'a project', 'a failed Home request'])(
      'shares reasoning modes between Home and projects after starting with %s',
      async (source) => {
        vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
        const sockets = ControllableSetupWebSocket.instances
        const listModes = JSON.stringify({ type: 'list_modes' })
        const response = { modes_response: { default_mode: 'standard', modes } }
        const discovery = createReasoningModes()
        const actors: ZookeeperManagerActor[] = []
        const connect = async () => {
          const index = sockets.length
          const actor = createZookeeperManagerActor(
            'token',
            undefined,
            undefined,
            discovery
          )
          actors.push(actor)
          actor.send({
            type: ZookeeperManagerTransitions.CacheSetupAndConnect,
            refParentSend: (event) => actor.send(event),
          })
          const socket = sockets[index]
          socket.open()
          await vi.waitFor(() => expect(socket.binaryType).toBe('arraybuffer'))
          socket.receive({ conversation_id: { conversation_id: 'chat' } })
          await waitFor(actor, (state) =>
            state.matches(ZookeeperManagerStates.WaitForContinueCheck)
          )
          return socket
        }
        try {
          if (source !== 'a project') {
            discovery.loadFromHome('token')
            sockets[0].open()
            await vi.waitFor(() =>
              expect(sockets[0].sentPayloads).toContain(listModes)
            )
          }
          const firstProject = await connect()
          discovery.loadFromHome('token')
          expect(sockets).toHaveLength(source === 'a project' ? 1 : 2)
          if (source === 'a failed Home request') sockets[0].close()
          const owner = source === 'Home' ? sockets[0] : firstProject
          expect(owner.sentPayloads).toContain(listModes)
          owner.receive(response)
          expect(discovery.current.value?.modeOptions).toEqual(parsedModes)
          await connect()
          for (const actor of actors) {
            expect(actor.getSnapshot().context.defaultMode).toBe('standard')
            expect(actor.getSnapshot().context.modeOptions).toEqual(parsedModes)
          }
          for (const socket of sockets) {
            if (socket !== owner && socket !== sockets[0]) {
              expect(socket.sentPayloads).not.toContain(listModes)
            }
          }
        } finally {
          for (const actor of actors) stopZookeeperManagerActor(actor)
          discovery.dispose()
        }
      }
    )

    it.each(['CLOSING', 'CLOSED'] as const)(
      'skips a %s project socket when retrying the reasoning modes request',
      (state) => {
        const discovery = createReasoningModes()
        const connect = () => {
          const socket = new TestSocket() as TestWebSocket
          socket.readyState = WebSocket.OPEN
          discovery.connectProject(socket)
          return socket
        }
        try {
          const first = connect()
          const stale = connect()
          const next = connect()
          const listModes = JSON.stringify({ type: 'list_modes' })
          expect(first.sentPayloads).toEqual([listModes])
          expect(next.sentPayloads).toEqual([])

          stale.readyState = WebSocket[state]
          first.readyState = WebSocket.CLOSED
          first.dispatchEvent(new Event('close'))

          expect(stale.sentPayloads).toEqual([])
          expect(next.sentPayloads).toEqual([listModes])
        } finally {
          discovery.dispose()
        }
      }
    )

    it('parses the modes_response envelope from the API', () => {
      expect(
        parseMlCopilotModesResult({
          modes_response: { default_mode: 'standard', modes },
        })
      ).toStrictEqual({ defaultMode: 'standard', modeOptions: parsedModes })
    })

    it('preserves disabled mode availability and defaults missing values to enabled', () => {
      expect(
        parseMlCopilotModesResult({
          modes_response: {
            default_mode: 'deep',
            modes: [{ ...modes[0], disabled: true }, modes[1]],
          },
        })
      ).toStrictEqual({
        defaultMode: 'deep',
        modeOptions: [
          { ...modes[0], disabled: true },
          { ...modes[1], disabled: false },
        ],
      })
    })

    it('returns null for unrelated payloads', () => {
      expect(parseMlCopilotModesResult({ something_else: true })).toBeNull()
    })

    it('keeps the response but exposes no options when every mode entry fails validation', () => {
      expect(
        parseMlCopilotModesResult({
          modes_response: {
            default_mode: 'standard',
            modes: [
              {
                id: 'standard',
                label: 'Standard',
                description: 'Faster reasoning.',
                icon: 'not-a-real-icon',
              },
            ],
          },
        })
      ).toStrictEqual({ defaultMode: 'standard', modeOptions: [] })
    })
  })

  describe('ModesReceive', () => {
    it('updates mode metadata before the machine reaches ready', async () => {
      const ws: TestWebSocket = new TestSocket() as TestWebSocket
      const modeOptions: MlCopilotModeOption[] = [
        {
          id: 'standard',
          label: 'Standard',
          description: 'Faster reasoning.',
          icon: 'stopwatch',
          disabled: false,
        },
      ]
      const machine = zookeeperManagerMachine.provide({
        actors: {
          [ZookeeperManagerStates.Setup]: fromPromise<
            Partial<ZookeeperManagerContext>,
            SetupActorInput
          >(async () => ({
            ws,
            conversation: { exchanges: [] },
          })),
        },
      })
      const actor = createActor(machine, {
        input: {
          apiToken: 'token',
        },
      }).start()

      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        refParentSend: vi.fn(),
      })

      await waitFor(actor, (state) =>
        state.matches(ZookeeperManagerStates.WaitForContinueCheck)
      )

      actor.send({
        type: ZookeeperManagerTransitions.ModesReceive,
        defaultMode: 'standard',
        modeOptions,
      })

      expect(actor.getSnapshot().context.defaultMode).toBe('standard')
      expect(actor.getSnapshot().context.modeOptions).toStrictEqual(modeOptions)

      actor.stop()
    })
  })

  describe('Setup', () => {
    beforeEach(() => {
      stubClientErrorFetch()
    })

    it.each([
      { type: ZookeeperManagerTransitions.Cancel },
      { type: ZookeeperManagerTransitions.Interrupt },
      { type: ZookeeperManagerTransitions.NetworkOffline },
    ] satisfies ZookeeperManagerEvents[])(
      'ends pending client decisions immediately on $type',
      async (event) => {
        vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
        const endTurn = vi.fn()
        const actor = createZookeeperManagerActor('token', {
          advertise: vi.fn(),
          handleRequest: () => false,
          endTurn,
        })
        actor.send({
          type: ZookeeperManagerTransitions.CacheSetupAndConnect,
          refParentSend: (event) => actor.send(event),
        })
        await completeSetupToReady(
          actor,
          ControllableSetupWebSocket.instances[0]
        )
        expect(endTurn).not.toHaveBeenCalled()
        actor.send(event)
        expect(endTurn).toHaveBeenCalledOnce()
        stopZookeeperManagerActor(actor)
      }
    )

    it('advertises reference commands on every connection and routes requests before SDK parsing', async () => {
      vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
      const advertise = vi.fn((ws: WebSocket) => {
        ws.send(JSON.stringify({ type: 'update_client_command_schema' }))
      })
      const handleRequest = vi.fn(() => true)
      const actor = createZookeeperManagerActor('token', {
        advertise,
        handleRequest,
      })
      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        refParentSend: (event) => actor.send(event),
      })

      const firstSocket = ControllableSetupWebSocket.instances[0]
      firstSocket.open()
      await vi.waitFor(() => expect(advertise).toHaveBeenCalledTimes(1))
      expect(firstSocket.sentPayloads).toContain(
        JSON.stringify({ type: 'update_client_command_schema' })
      )
      const request = {
        client_command_request: {
          request_id: 'request-1',
          catalog_revision: 1,
          command_id: 'projects.search',
          arguments: { query: 'TRUCK' },
        },
      }
      firstSocket.receive(request)
      expect(handleRequest).toHaveBeenCalledWith(firstSocket, request)

      actor.send({
        type: ZookeeperManagerTransitions.AuthTokenChanged,
        apiToken: 'new-token',
      })
      await vi.waitFor(() => {
        expect(ControllableSetupWebSocket.instances).toHaveLength(2)
      })
      ControllableSetupWebSocket.instances[1].open()
      await vi.waitFor(() => expect(advertise).toHaveBeenCalledTimes(2))
      stopZookeeperManagerActor(actor)
    })

    it.each(
      [
        { info: { text: 'Message canceled by user.' } },
        { error: { detail: 'Request failed.' } },
        {
          info: {
            text: 'Temporary connection issue. Retrying automatically\u2026',
          },
        },
        {
          info: {
            text: 'Manual edits detected since the last Zookeeper state.',
          },
        },
      ].flatMap((notice) =>
        ['legacy', 'page-json', 'page-msgpack'].map((format) => ({
          notice,
          format,
        }))
      )
    )(
      'keeps replayed notices with their exchange: %j',
      async ({ notice, format }) => {
        vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
        const actor = createActor(zookeeperManagerMachine, {
          input: { apiToken: 'token' },
        }).start()
        const firstRequest = { type: 'user', content: 'Make a bracket' }
        const firstAnswer = {
          end_of_stream: { whole_response: 'Bracket created.' },
        }
        const secondRequest = { type: 'user', content: 'Add a hole' }
        const reasoning = {
          reasoning: { type: 'text', content: 'Checking constraints' },
        }

        try {
          actor.send({
            type: ZookeeperManagerTransitions.CacheSetupAndConnect,
            refParentSend: vi.fn(),
            conversationId: 'conversation-id',
          })
          const socket = ControllableSetupWebSocket.instances[0]
          expect(
            new URL(socket.url).searchParams.get('replay_pagination')
          ).toBe('true')
          socket.open()
          await vi.waitFor(() => {
            expect(socket.sentPayloads).toContain(
              JSON.stringify({ type: 'list_modes' })
            )
          })
          const messages = [
            notice,
            firstRequest,
            firstAnswer,
            secondRequest,
            reasoning,
            notice,
          ].map(encodeReplayMessage)
          socket.receive(
            format === 'legacy'
              ? { replay: { messages } }
              : {
                  replay_page: {
                    conversation_id: 'conversation-id',
                    messages,
                    next_cursor:
                      format === 'page-msgpack'
                        ? 'older-page-cursor'
                        : undefined,
                  },
                },
            format === 'page-msgpack' ? 'msgpack' : 'json'
          )
          socket.receive({
            conversation_id: { conversation_id: 'conversation-id' },
          })
          await waitFor(actor, (state) =>
            state.matches(ZookeeperManagerStates.WaitForContinueCheck)
          )

          expect(actor.getSnapshot().context.replayNextCursor).toBe(
            format === 'page-msgpack' ? 'older-page-cursor' : undefined
          )
          expect(actor.getSnapshot().context.conversation?.exchanges).toEqual([
            {
              responses: [notice],
              deltasAggregated: '',
            },
            {
              request: firstRequest,
              responses: [firstAnswer],
              deltasAggregated: firstAnswer.end_of_stream.whole_response,
            },
            {
              request: secondRequest,
              responses: [reasoning, notice],
              deltasAggregated: '',
            },
          ])
          actor.send({ type: ZookeeperManagerTransitions.AbruptClose })
          expect(actor.getSnapshot().context.replayNextCursor).toBeUndefined()
          actor.send({
            type: ZookeeperManagerTransitions.CacheSetupAndConnect,
            refParentSend: vi.fn(),
            conversationId: 'another-conversation-id',
          })
          expect(actor.getSnapshot().context.replayNextCursor).toBeUndefined()
        } finally {
          actor.stop()
        }
      }
    )

    it.each([
      {
        response: {
          replay_page: { conversation_id: 'wrong-conversation', messages: [] },
        },
      },
      {
        response: {
          replay_page_error: {
            code: 'load_failed',
            detail: 'Unable to load history',
          },
        },
      },
      {
        response: {
          replay_page: {
            conversation_id: 'conversation-id',
            messages: [[123]],
          },
        },
      },
    ])('rejects an invalid initial page: %j', async ({ response }) => {
      vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
      const actor = createActor(zookeeperManagerMachine, {
        input: { apiToken: 'token' },
      }).start()
      try {
        actor.send({
          type: ZookeeperManagerTransitions.CacheSetupAndConnect,
          refParentSend: vi.fn(),
          conversationId: 'conversation-id',
        })
        const socket = ControllableSetupWebSocket.instances[0]
        socket.open()
        await vi.waitFor(() => {
          expect(socket.sentPayloads).toContain(
            JSON.stringify({ type: 'list_modes' })
          )
        })
        socket.receive(response)
        await vi.waitFor(() => {
          expect(socket.close).toHaveBeenCalled()
          expect(actor.getSnapshot().context.setupFailureReason).toBeTruthy()
          expect(actor.getSnapshot().context.setupFailureReason).toBe(
            'Unable to load conversation history.'
          )
        })
        expect(actor.getSnapshot().context.replayNextCursor).toBeUndefined()
        expect(actor.getSnapshot().context.conversation).toBeUndefined()
      } finally {
        actor.stop()
      }
    })

    it('waits for auth hydration before opening the setup websocket', async () => {
      vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
      const actor = createActor(zookeeperManagerMachine, {
        input: { apiToken: '' },
      }).start()

      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        refParentSend: vi.fn(),
        conversationId: 'conversation-id',
      })

      expect(ControllableSetupWebSocket.instances).toHaveLength(0)

      actor.send({
        type: ZookeeperManagerTransitions.AuthTokenChanged,
        apiToken: 'hydrated-token',
      })

      await vi.waitFor(() => {
        expect(ControllableSetupWebSocket.instances).toHaveLength(1)
      })
      const socket = ControllableSetupWebSocket.instances[0]
      socket.open()

      await vi.waitFor(() => {
        expect(socket.sentPayloads).toContain(
          JSON.stringify({
            type: 'headers',
            headers: { Authorization: 'Bearer hydrated-token' },
          })
        )
      })

      actor.stop()
    })

    it('restarts an in-flight setup with a rotated auth token', async () => {
      vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
      const actor = createActor(zookeeperManagerMachine, {
        input: { apiToken: 'old-token' },
      }).start()

      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        refParentSend: vi.fn(),
        conversationId: 'conversation-id',
      })

      await vi.waitFor(() => {
        expect(ControllableSetupWebSocket.instances).toHaveLength(1)
      })
      const oldSocket = ControllableSetupWebSocket.instances[0]

      actor.send({
        type: ZookeeperManagerTransitions.AuthTokenChanged,
        apiToken: 'new-token',
      })

      await vi.waitFor(() => {
        expect(ControllableSetupWebSocket.instances).toHaveLength(2)
      })
      const newSocket = ControllableSetupWebSocket.instances[1]
      newSocket.open()

      await vi.waitFor(() => {
        expect(newSocket.sentPayloads).toContain(
          JSON.stringify({
            type: 'headers',
            headers: { Authorization: 'Bearer new-token' },
          })
        )
      })
      expect(oldSocket.close).toHaveBeenCalledOnce()
      expect(oldSocket.sentPayloads).not.toContain(
        expect.stringContaining('old-token')
      )

      actor.stop()
    })

    it('stops retrying and exposes a recoverable failure after repeated setup errors', async () => {
      const { fetchMock, reports } = stubClientErrorFetch()
      let setupAttempts = 0
      let shouldFail = true
      const machine = zookeeperManagerMachine.provide({
        actors: {
          [ZookeeperManagerStates.Setup]: fromPromise<
            Partial<ZookeeperManagerContext>,
            SetupActorInput
          >(() => {
            setupAttempts += 1
            return shouldFail
              ? Promise.reject('setup failed')
              : Promise.resolve({
                  conversation: { exchanges: [] },
                  conversationId: 'conversation-id',
                })
          }),
        },
      })
      const actor = createActor(machine, {
        input: {
          apiToken: 'token',
        },
      }).start()

      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        refParentSend: vi.fn(),
        conversationId: 'conversation-id',
      })

      await waitFor(
        actor,
        (state) => state.matches(S.Await) && state.context.setupFailed
      )

      expect(setupAttempts).toBe(NUMBER_OF_ZOOKEEPER_SETUP_ATTEMPTS)
      expect(actor.getSnapshot().context).toMatchObject({
        abruptlyClosed: true,
        setupAttempt: NUMBER_OF_ZOOKEEPER_SETUP_ATTEMPTS,
        setupFailed: true,
        conversationId: 'conversation-id',
      })
      expect(actor.getSnapshot().context.closeReason).toContain(
        `${NUMBER_OF_ZOOKEEPER_SETUP_ATTEMPTS} attempts`
      )
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(reports).toHaveLength(1)
      expect(reports[0]).toMatchObject({
        code: 'zookeeper_setup_error',
        error_name: 'Error',
        message: 'setup failed',
      })
      expect(JSON.parse(reports[0]?.stack ?? '{}')).toMatchObject({
        terminal: true,
        setupAttempt: NUMBER_OF_ZOOKEEPER_SETUP_ATTEMPTS,
        conversationId: 'conversation-id',
      })

      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        refParentSend: vi.fn(),
        conversationId: 'conversation-id',
      })

      await waitFor(
        actor,
        (state) => state.matches(S.Await) && state.context.setupFailed
      )

      expect(setupAttempts).toBe(NUMBER_OF_ZOOKEEPER_SETUP_ATTEMPTS * 2)
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(reports).toHaveLength(2)

      shouldFail = false
      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        refParentSend: vi.fn(),
        conversationId: 'conversation-id',
      })

      await waitFor(actor, (state) =>
        state.matches(ZookeeperManagerStates.WaitForContinueCheck)
      )

      expect(setupAttempts).toBe(NUMBER_OF_ZOOKEEPER_SETUP_ATTEMPTS * 2 + 1)
      expect(actor.getSnapshot().context).toMatchObject({
        abruptlyClosed: false,
        setupAttempt: 0,
        setupFailed: false,
        conversationId: 'conversation-id',
      })

      actor.stop()
    })

    it('preserves a typed payment denial and does not retry it', async () => {
      vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
      const actor = createActor(zookeeperManagerMachine, {
        input: {
          apiToken: 'token',
        },
      }).start()

      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        refParentSend: vi.fn(),
      })

      const socket = ControllableSetupWebSocket.instances[0]
      socket.open()
      await vi.waitFor(() => {
        expect(socket.sentPayloads).toContain(
          JSON.stringify({ type: 'list_modes' })
        )
      })
      socket.receive({
        access_denied: {
          code: 'payment_method_failed',
          detail: 'Update your payment method.',
          retryable: false,
        },
      })

      await waitFor(
        actor,
        (state) => state.matches(S.Await) && state.context.setupFailed
      )

      expect(ControllableSetupWebSocket.instances).toHaveLength(1)
      expect(actor.getSnapshot().context).toMatchObject({
        closeReason: 'Update your payment method.',
        accessDeniedCode: 'payment_method_failed',
        setupAttempt: 1,
      })
      expect(socket.close).toHaveBeenCalledOnce()

      actor.stop()
    })

    it('turns an access denial on an active connection into a recoverable close', async () => {
      vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
      const actor = createActor(zookeeperManagerMachine, {
        input: {
          apiToken: 'token',
        },
      }).start()

      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        refParentSend: vi.fn(),
      })

      const socket = ControllableSetupWebSocket.instances[0]
      await completeSetupToReady(actor, socket)

      socket.receive({
        access_denied: {
          code: 'pay_as_you_go_disabled',
          detail: 'Enable pay as you go to continue.',
          retryable: false,
        },
      })

      await waitFor(actor, (state) => state.matches(S.Await))

      expect(actor.getSnapshot().context).toMatchObject({
        abruptlyClosed: true,
        setupFailed: true,
        accessDeniedCode: 'pay_as_you_go_disabled',
        closeReason: 'Enable pay as you go to continue.',
        conversation: { exchanges: [] },
        conversationId: 'conversation-id',
      })
      expect(socket.close).toHaveBeenCalledOnce()

      actor.stop()
    })

    it('closes the socket and stops its heartbeat when stopped', async () => {
      vi.useFakeTimers()
      vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
      const actor = createActor(zookeeperManagerMachine, {
        input: {
          apiToken: 'token',
        },
      }).start()

      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        refParentSend: vi.fn(),
      })

      const socket = ControllableSetupWebSocket.instances[0]
      await completeSetupToReady(actor, socket)

      expect(socket.readyState).toBe(ControllableSetupWebSocket.OPEN)
      expect(socket.close).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(ZOOKEEPER_HEARTBEAT_INTERVAL_MS)
      expect(socket.sentPayloads).toContain(JSON.stringify({ type: 'ping' }))
      const sentBeforeStop = [...socket.sentPayloads]

      stopZookeeperManagerActor(actor)

      expect(socket.close).toHaveBeenCalledOnce()
      expect(socket.readyState).toBe(ControllableSetupWebSocket.CLOSED)
      expect(vi.getTimerCount()).toBe(0)

      await vi.advanceTimersByTimeAsync(2 * ZOOKEEPER_HEARTBEAT_INTERVAL_MS)
      expect(socket.sentPayloads).toEqual(sentBeforeStop)
      expect(ControllableSetupWebSocket.instances).toHaveLength(1)
    })

    it('times out setup attempts instead of waiting forever', async () => {
      const { fetchMock, reports } = stubClientErrorFetch()
      vi.useFakeTimers()
      let setupAttempts = 0
      const machine = zookeeperManagerMachine.provide({
        actors: {
          [ZookeeperManagerStates.Setup]: fromPromise<
            Partial<ZookeeperManagerContext>,
            SetupActorInput
          >(() => {
            setupAttempts += 1
            return new Promise(() => {})
          }),
        },
      })
      const actor = createActor(machine, {
        input: {
          apiToken: 'token',
        },
      }).start()

      try {
        actor.send({
          type: ZookeeperManagerTransitions.CacheSetupAndConnect,
          refParentSend: vi.fn(),
          conversationId: 'conversation-id',
        })

        for (
          let attempt = 0;
          attempt < NUMBER_OF_ZOOKEEPER_SETUP_ATTEMPTS;
          attempt += 1
        ) {
          await vi.advanceTimersByTimeAsync(
            ZOOKEEPER_SETUP_INACTIVITY_TIMEOUT_MS
          )
        }

        expect(setupAttempts).toBe(NUMBER_OF_ZOOKEEPER_SETUP_ATTEMPTS)
        expect(actor.getSnapshot().matches(S.Await)).toBe(true)
        expect(actor.getSnapshot().context.setupFailed).toBe(true)
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(reports).toHaveLength(1)
        expect(reports[0]).toMatchObject({
          code: 'zookeeper_setup_error',
          error_name: 'Error',
          message: `Zookeeper couldn't load this conversation after ${NUMBER_OF_ZOOKEEPER_SETUP_ATTEMPTS} attempts.`,
        })
      } finally {
        actor.stop()
        vi.useRealTimers()
      }
    })

    it('keeps a saved conversation id until the user explicitly clears it', async () => {
      const { fetchMock, reports } = stubClientErrorFetch()
      const machine = zookeeperManagerMachine.provide({
        actors: {
          [ZookeeperManagerStates.Setup]: fromPromise<
            Partial<ZookeeperManagerContext>,
            SetupActorInput
          >(() => Promise.reject(ZookeeperSetupErrors.ConversationNotFound)),
        },
      })
      const actor = createActor(machine, {
        input: {
          apiToken: 'token',
        },
      }).start()

      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        refParentSend: vi.fn(),
        conversationId: 'saved-conversation-id',
      })

      await waitFor(
        actor,
        (state) => state.matches(S.Await) && state.context.setupFailed
      )

      expect(actor.getSnapshot().context.conversationId).toBe(
        'saved-conversation-id'
      )
      expect(actor.getSnapshot().context.closeReason).toContain(
        'load this conversation'
      )
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(reports).toHaveLength(1)
      expect(reports[0]).toMatchObject({
        code: 'zookeeper_setup_error',
        error_name: 'Error',
        message: ZookeeperSetupErrors.ConversationNotFound,
      })

      actor.stop()
    })

    it('enforces the hard attempt deadline despite ongoing progress', async () => {
      const { fetchMock, reports } = stubClientErrorFetch()
      vi.useFakeTimers()
      let setupAttempts = 0
      const machine = zookeeperManagerMachine.provide({
        actors: {
          [ZookeeperManagerStates.Setup]: fromPromise<
            Partial<ZookeeperManagerContext>,
            SetupActorInput
          >(() => {
            setupAttempts += 1
            return new Promise(() => {})
          }),
        },
      })
      const actor = createActor(machine, {
        input: {
          apiToken: 'token',
        },
      }).start()

      try {
        actor.send({
          type: ZookeeperManagerTransitions.CacheSetupAndConnect,
          refParentSend: vi.fn(),
          conversationId: 'conversation-id',
        })

        for (
          let attempt = 0;
          attempt < NUMBER_OF_ZOOKEEPER_SETUP_ATTEMPTS;
          attempt += 1
        ) {
          const progressInterval = ZOOKEEPER_SETUP_INACTIVITY_TIMEOUT_MS - 1
          const progressEventsBeforeHardDeadline = Math.floor(
            ZOOKEEPER_SETUP_ATTEMPT_TIMEOUT_MS / progressInterval
          )
          for (
            let progressEvent = 0;
            progressEvent < progressEventsBeforeHardDeadline;
            progressEvent += 1
          ) {
            await vi.advanceTimersByTimeAsync(progressInterval)
            actor.send({ type: ZookeeperManagerTransitions.SetupProgress })
          }
          await vi.advanceTimersByTimeAsync(
            ZOOKEEPER_SETUP_ATTEMPT_TIMEOUT_MS -
              progressInterval * progressEventsBeforeHardDeadline
          )
        }

        expect(setupAttempts).toBe(NUMBER_OF_ZOOKEEPER_SETUP_ATTEMPTS)
        expect(actor.getSnapshot().matches(S.Await)).toBe(true)
        expect(actor.getSnapshot().context.setupFailed).toBe(true)
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(reports).toHaveLength(1)
      } finally {
        actor.stop()
        vi.useRealTimers()
      }
    })

    it('allows slow uploads, then detects missing heartbeat replies', async () => {
      vi.useFakeTimers()
      vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
      const actor = createActor(zookeeperManagerMachine, {
        input: { apiToken: 'token' },
      }).start()

      try {
        actor.send({
          type: ZookeeperManagerTransitions.CacheSetupAndConnect,
          refParentSend: vi.fn(),
        })
        const socket = ControllableSetupWebSocket.instances[0]
        await completeSetupToContinueCheck(actor, socket)

        socket.bufferedAmount = ZOOKEEPER_MAX_MESSAGE_BYTES / 2
        for (let interval = 0; interval < 12; interval += 1) {
          await vi.advanceTimersByTimeAsync(ZOOKEEPER_HEARTBEAT_INTERVAL_MS)
          expect(socket.close).not.toHaveBeenCalled()
          socket.bufferedAmount -= 1024 * 1024
        }
        expect(socket.sentPayloads).not.toContain(
          JSON.stringify({ type: 'ping' })
        )

        socket.bufferedAmount = 0
        await vi.advanceTimersByTimeAsync(ZOOKEEPER_HEARTBEAT_INTERVAL_MS)
        expect(socket.sentPayloads).toContain(JSON.stringify({ type: 'ping' }))
        expect(socket.close).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(
          ZOOKEEPER_HEARTBEAT_TIMEOUT_MS + ZOOKEEPER_HEARTBEAT_INTERVAL_MS
        )
        expect(actor.getSnapshot().context.closeReason).toBe(
          'Zookeeper connection timed out.'
        )
        expect(socket.close).toHaveBeenCalledOnce()
      } finally {
        actor.stop()
        vi.useRealTimers()
      }
    })

    it('times out a large upload when its send buffer stops draining', async () => {
      vi.useFakeTimers()
      vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
      const actor = createActor(zookeeperManagerMachine, {
        input: { apiToken: 'token' },
      }).start()

      try {
        actor.send({
          type: ZookeeperManagerTransitions.CacheSetupAndConnect,
          refParentSend: vi.fn(),
        })
        const socket = ControllableSetupWebSocket.instances[0]
        await completeSetupToContinueCheck(actor, socket)

        socket.bufferedAmount = ZOOKEEPER_MAX_MESSAGE_BYTES / 2
        await vi.advanceTimersByTimeAsync(
          ZOOKEEPER_HEARTBEAT_TIMEOUT_MS + 2 * ZOOKEEPER_HEARTBEAT_INTERVAL_MS
        )
        expect(actor.getSnapshot().context.closeReason).toBe(
          'Zookeeper connection timed out.'
        )
        expect(socket.close).toHaveBeenCalledOnce()
      } finally {
        actor.stop()
        vi.useRealTimers()
      }
    })

    it('recovers if a responsive websocket later stops responding', async () => {
      vi.useFakeTimers()
      vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
      const actor = createActor(zookeeperManagerMachine, {
        input: {
          apiToken: 'token',
        },
      }).start()

      try {
        actor.send({
          type: ZookeeperManagerTransitions.CacheSetupAndConnect,
          refParentSend: vi.fn(),
          conversationId: 'conversation-id',
        })

        const socket = ControllableSetupWebSocket.instances[0]
        socket.open()
        await vi.waitFor(() => {
          expect(socket.sentPayloads).toContain(
            JSON.stringify({ type: 'list_modes' })
          )
        })

        for (let heartbeat = 0; heartbeat < 3; heartbeat += 1) {
          await vi.advanceTimersByTimeAsync(20_000)
          socket.receive({ pong: {} })
        }
        await vi.advanceTimersByTimeAsync(20_000)
        socket.receive({
          conversation_id: {
            conversation_id: 'conversation-id',
          },
        })

        await vi.waitFor(() => {
          expect(
            actor
              .getSnapshot()
              .matches(ZookeeperManagerStates.WaitForContinueCheck)
          ).toBe(true)
        })

        expect(ControllableSetupWebSocket.instances).toHaveLength(1)
        expect(actor.getSnapshot().context.setupAttempt).toBe(0)

        await vi.advanceTimersByTimeAsync(ZOOKEEPER_HEARTBEAT_INTERVAL_MS)
        vi.setSystemTime(Date.now() + ZOOKEEPER_HEARTBEAT_TIMEOUT_MS * 2)
        await vi.advanceTimersByTimeAsync(ZOOKEEPER_HEARTBEAT_INTERVAL_MS)

        expect(
          actor
            .getSnapshot()
            .matches(ZookeeperManagerStates.WaitForContinueCheck)
        ).toBe(true)

        socket.receive({ pong: {} })
        await vi.advanceTimersByTimeAsync(
          ZOOKEEPER_HEARTBEAT_TIMEOUT_MS + ZOOKEEPER_HEARTBEAT_INTERVAL_MS * 2
        )

        expect(actor.getSnapshot().matches(S.Await)).toBe(true)
        expect(actor.getSnapshot().context).toMatchObject({
          abruptlyClosed: true,
          closeReason: 'Zookeeper connection timed out.',
        })
        expect(socket.close).toHaveBeenCalledOnce()
      } finally {
        actor.stop()
        vi.useRealTimers()
      }
    })
  })

  it.each([
    ['local', false, undefined],
    ['cloud', false, 'saved-rev'],
    ['local', true, 'saved-rev'],
    ['cloud', true, 'saved-rev'],
    ['cloud', true, undefined],
  ] as const)(
    'sends project files on prompts and resume (%s, worker cloud save: %s, saved revision: %s)',
    async (storage, workerSupportsSave, savedCloudRevision) => {
      const cloudTools =
        storage === 'cloud' && workerSupportsSave && Boolean(savedCloudRevision)
      const ws = new TestSocket() as TestWebSocket
      ws.readyState = WebSocket.OPEN
      const send = vi.fn()
      ws.send = send
      const binaryFile = new Blob([new Uint8Array([0, 255, 128])])
      const readBinary = vi.spyOn(binaryFile, 'arrayBuffer')
      const slowRead = storage === 'cloud' && !workerSupportsSave
      if (slowRead) {
        vi.useFakeTimers()
        readBinary.mockImplementation(async () => {
          await new Promise((resolve) => setTimeout(resolve, 7_000))
          return new Uint8Array([0, 255, 128]).buffer
        })
      }
      const projectFiles: FileMeta[] = [
        {
          type: 'kcl',
          relPath: 'parts/main.kcl',
          absPath: '/demo/parts/main.kcl',
          fileContents: '@settings(kclVersion = 3.0)\n',
          execStateFileNamesIndex: 0,
        },
        { type: 'other', relPath: 'assets/reference.bin', data: binaryFile },
      ]
      const context = {
        ...zookeeperDefaultContext({}),
        cloudProjectSave: workerSupportsSave,
        ws,
        conversation: {
          exchanges: [
            {
              request: { type: 'user' as const, content: 'Inspect' },
              responses: [],
              deltasAggregated: '',
            },
          ],
        },
      }
      const prompt: Extract<
        ZookeeperManagerEvents,
        { type: ZookeeperManagerTransitions.MessageSend }
      > = {
        type: ZookeeperManagerTransitions.MessageSend,
        prompt: 'Inspect the project',
        savedCloudRevision,
        projectForPromptOutput: createProjectForTest('/demo', {
          name: 'demo',
          default_file: '/demo/parts/main.kcl',
          directory_count: 1,
          kcl_file_count: 1,
          ...(storage === 'cloud' ? { cloudProjectId: 'remote-one' } : {}),
        }),
        applicationProjectDirectory: '/demo',
        fileSelectedDuringPrompting: {
          entry: {
            name: 'main.kcl',
            path: '/demo/parts/main.kcl',
            children: null,
          },
          content: '@settings(kclVersion = 3.0)\n',
        },
        projectFiles,
        selections: null,
        artifactGraph: new Map(),
        engineApiCallId: 'engine-api-call-id',
        resolveReferences: async () => [],
        additionalFiles: [
          new File([new Uint8Array([0, 127, 128, 255])], 'reference.pdf', {
            type: 'application/pdf',
          }),
          new File([], 'empty.bin'),
        ],
      }
      const resume: Extract<
        ZookeeperManagerEvents,
        { type: ZookeeperManagerStates.ContinueCheck }
      > = {
        type: ZookeeperManagerStates.ContinueCheck,
        projectName: 'demo',
        projectId: `${storage}:remote-one`,
        projectFiles,
        activeFile: 'parts/main.kcl',
      }
      for (const event of [prompt, resume]) {
        const logic = zookeeperManagerMachine.implementations.actors[event.type]
        if (!logic || !('transition' in logic))
          throw new Error('Missing request actor')
        const actor = createActor(logic, { input: { context, event } })
        const result = toPromise(actor)
        const sentBefore = send.mock.calls.length
        actor.start()
        if (slowRead) {
          await vi.advanceTimersByTimeAsync(6_999)
          expect(send).toHaveBeenCalledTimes(sentBefore)
          await vi.advanceTimersByTimeAsync(1)
        }
        await result
      }
      const requests = send.mock.calls
        .map(([payload]) =>
          typeof payload === 'string'
            ? JSON.parse(payload)
            : msgpack.decode(payload)
        )
        .filter((request) => request.type !== 'system')
      expect(requests).toHaveLength(2)
      for (const request of requests) {
        expect(request.project_id).toMatch(new RegExp(`^${storage}:`))
        expect(request.active_file).toBe('parts/main.kcl')
        expect(request.current_files).toEqual(
          cloudTools && request.type === 'user'
            ? undefined
            : {
                'parts/main.kcl': Array.from(
                  new TextEncoder().encode('@settings(kclVersion = 3.0)\n')
                ),
                'assets/reference.bin': [0, 255, 128],
              }
        )
      }
      expect(requests[0].cloud_project).toEqual(
        cloudTools
          ? { project_id: 'cloud:remote-one', expected_revision: 'saved-rev' }
          : undefined
      )
      expect(requests[1].cloud_project).toBeUndefined()
      expect(readBinary).toHaveBeenCalledTimes(cloudTools ? 1 : 2)
      expect(requests[0].additional_files).toStrictEqual([
        {
          name: 'reference.pdf',
          mimetype: 'application/pdf',
          data: [0, 127, 128, 255],
        },
        { name: 'empty.bin', mimetype: 'application/octet-stream', data: [] },
      ])
    }
  )

  function startMessageSend(
    clientCommands?: ZookeeperManagerContext['clientCommands'],
    additionalFiles?: File[]
  ) {
    const ws: TestWebSocket = new TestSocket() as TestWebSocket
    ws.readyState = WebSocket.OPEN
    const send = vi.fn()
    ws.send = send
    const event: ZookeeperManagerEvents = {
      type: ZookeeperManagerTransitions.MessageSend,
      prompt: 'Inspect the project',
      additionalFiles,
      projectForPromptOutput: createProjectForTest('/demo', {
        name: 'demo',
        default_file: '/demo/main.kcl',
        kcl_file_count: 1,
      }),
      applicationProjectDirectory: '/',
      fileSelectedDuringPrompting: {
        entry: {
          name: 'main.kcl',
          path: '/demo/main.kcl',
          children: null,
        },
        content: '',
      },
      projectFiles: [],
      selections: null,
      artifactGraph: new Map(),
      engineApiCallId: 'engine-api-call-id',
      resolveReferences: async () => [],
    }
    const logic =
      zookeeperManagerMachine.implementations.actors[
        ZookeeperManagerTransitions.MessageSend
      ]
    if (!logic || !('transition' in logic)) {
      throw new Error('Missing request actor')
    }
    const actor = createActor(logic, {
      input: {
        context: {
          ...zookeeperDefaultContext({ input: { clientCommands } }),
          ws,
          conversationId: 'chat',
          conversation: { exchanges: [] },
        },
        event,
      },
    })
    const result = toPromise(actor)
    actor.start()
    return { result, send }
  }

  it('captures the sending tab before reading a slow attachment', async () => {
    let activeTab = 'part'
    const reading = Promise.withResolvers<ArrayBuffer>()
    const attachment = new File(['abc'], 'part.txt')
    const read = vi
      .spyOn(attachment, 'arrayBuffer')
      .mockReturnValue(reading.promise)
    const capturePromptOrigin = vi.fn<
      (requestId: string, conversationId: string) => string
    >(() => activeTab)
    const prepareTurn = vi.fn(async () => ({
      instructions: '',
      personalText: '',
    }))
    const { result, send } = startMessageSend(
      {
        advertise: vi.fn(),
        handleRequest: () => false,
        capturePromptOrigin,
        prepareTurn,
      },
      [attachment]
    )
    activeTab = 'another project'
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce())
    expect(send).not.toHaveBeenCalled()
    reading.resolve(new ArrayBuffer(3))
    await result
    expect(capturePromptOrigin).toHaveReturnedWith('part')
    expect(capturePromptOrigin).toHaveBeenCalledWith(
      expect.any(String),
      'chat',
      undefined
    )
    expect(msgpack.decode(send.mock.calls[0][0])).toMatchObject({
      correlation_id: capturePromptOrigin.mock.calls[0][0],
    })
  })

  it('cancels a prompt when the account changes before the prepared instructions reach the socket', async () => {
    const accountId = signal('alice')
    const { result, send } = startMessageSend({
      accountId,
      advertise: vi.fn(),
      handleRequest: () => false,
      async prepareTurn() {
        accountId.value = 'bob'
        return {
          instructions: 'Default',
          personalText: 'Private instructions',
        }
      },
    })
    await expect(result).rejects.toThrow('Prompt cancelled')
    expect(send).not.toHaveBeenCalled()
  })

  it('rejects oversized encoded prompts before sending anything', async () => {
    const encode = vi
      .spyOn(msgpack, 'encode')
      .mockReturnValueOnce(new Uint8Array(ZOOKEEPER_MAX_MESSAGE_BYTES + 1))
    const { result, send } = startMessageSend()

    await expect(result).rejects.toThrow('Your project files are too large')
    expect(encode).toHaveBeenCalledOnce()
    expect(send).not.toHaveBeenCalled()
  })

  describe('ContinueCheck', () => {
    it('sends continue requests after rejecting oversized project context', async () => {
      stubClientErrorFetch()
      const ws: TestWebSocket = new TestSocket() as TestWebSocket
      ws.readyState = WebSocket.OPEN
      const send = vi.fn()
      ws.send = send
      const interruptedConversation: Conversation = {
        exchanges: [
          {
            request: {
              type: 'user',
              content: 'make me a sandwich',
            },
            responses: [
              {
                reasoning: {
                  type: 'text',
                  content: 'still working',
                },
              },
            ],
            deltasAggregated: '',
          },
        ],
      }
      const projectFiles: FileMeta[] = [
        {
          type: 'kcl',
          relPath: 'main.kcl',
          absPath: '/tmp/main.kcl',
          fileContents: 'cube()',
          execStateFileNamesIndex: 0,
        },
        {
          type: 'other',
          relPath: 'notes.txt',
          data: new Blob(['notes']),
        },
      ]
      const machine = zookeeperManagerMachine.provide({
        actors: {
          [ZookeeperManagerStates.Setup]: fromPromise<
            Partial<ZookeeperManagerContext>,
            SetupActorInput
          >(async () => ({
            ws,
            conversation: interruptedConversation,
          })),
        },
      })
      const actor = createActor(machine, {
        input: {
          apiToken: 'token',
        },
      }).start()

      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        refParentSend: vi.fn(),
      })

      await waitFor(actor, (state) =>
        state.matches(ZookeeperManagerStates.WaitForContinueCheck)
      )

      expect(send).not.toHaveBeenCalled()

      const event = {
        type: ZookeeperManagerStates.ContinueCheck,
        projectName: 'zoo-project',
        projectFiles,
        activeFile: 'newFile.kcl',
        engineApiCallId: 'engine-api-call-id',
      } as const
      const encode = vi
        .spyOn(msgpack, 'encode')
        .mockReturnValueOnce(new Uint8Array(ZOOKEEPER_MAX_MESSAGE_BYTES + 1))
      const showError = vi.spyOn(toast, 'error')
      actor.send(event)
      await vi.waitFor(() => {
        expect(showError).toHaveBeenCalledWith(
          expect.stringContaining('Your project files are too large')
        )
      })
      expect(
        actor.getSnapshot().matches(ZookeeperManagerStates.WaitForContinueCheck)
      ).toBe(true)
      expect(actor.getSnapshot().context.conversation).toBe(
        interruptedConversation
      )
      expect(actor.getSnapshot().context.awaitingResponse).toBe(false)
      expect(send).not.toHaveBeenCalled()
      encode.mockRestore()
      actor.send(event)

      await waitFor(actor, (state) =>
        state.matches(ZookeeperManagerStates.Ready)
      )

      expect(actor.getSnapshot().context.awaitingResponse).toBe(true)
      expect(actor.getSnapshot().context.projectNameCurrentlyOpened).toBe(
        'zoo-project'
      )
      expect(send).toHaveBeenCalledTimes(2)
      expect(JSON.parse(send.mock.calls[0][0])).toStrictEqual({
        type: 'system',
        command: 'continue',
      })
      expect(msgpack.decode(send.mock.calls[1][0])).toStrictEqual({
        type: 'project_context',
        correlation_id: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
        ),
        engine_api_call_id: 'engine-api-call-id',
        project_name: 'zoo-project',
        current_files: {
          'main.kcl': Array.from(new TextEncoder().encode('cube()')),
          'notes.txt': Array.from(new TextEncoder().encode('notes')),
        },
        active_file: 'newFile.kcl',
      })

      actor.stop()
    })

    it('stores file responses in the current exchange', async () => {
      const ws: TestWebSocket = new TestSocket() as TestWebSocket
      ws.readyState = WebSocket.OPEN
      const conversation: Conversation = {
        exchanges: [
          {
            request: {
              type: 'user',
              content: 'export this in step',
            },
            responses: [],
            deltasAggregated:
              'Exported successfully. The download is ready here.',
          },
        ],
      }
      const machine = zookeeperManagerMachine.provide({
        actors: {
          [ZookeeperManagerStates.Setup]: fromPromise<
            Partial<ZookeeperManagerContext>,
            SetupActorInput
          >(async () => ({ ws, conversation })),
        },
      })
      const actor = createActor(machine, {
        input: { apiToken: 'token' },
      }).start()

      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        refParentSend: vi.fn(),
      })
      await waitFor(actor, (state) =>
        state.matches(ZookeeperManagerStates.WaitForContinueCheck)
      )

      actor.send({
        type: ZookeeperManagerStates.ContinueCheck,
        projectName: 'zoo-project',
        projectFiles: [],
      })
      await waitFor(actor, (state) =>
        state.matches(ZookeeperManagerStates.Ready)
      )

      actor.send({
        type: ZookeeperManagerTransitions.ResponseReceive,
        response: {
          files: {
            files: [
              {
                name: 'model.step',
                mimetype: 'model/step',
                data: [1, 2, 3],
                metadata: { export_format: 'step' },
              },
            ],
          },
        },
      })

      await waitFor(actor, (state) => state.context.lastMessageType === 'files')
      expect(
        actor.getSnapshot().context.conversation?.exchanges[0]?.responses
      ).toContainEqual({
        files: {
          files: [
            {
              name: 'model.step',
              mimetype: 'model/step',
              data: [1, 2, 3],
              metadata: { export_format: 'step' },
            },
          ],
        },
      })

      actor.stop()
    })
  })

  describe('ConversationClose', () => {
    it('silently makes the current socket recoverable when its resume is superseded', async () => {
      const { fetchMock } = stubClientErrorFetch()
      vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
      const actor = createActor(zookeeperManagerMachine, {
        input: {
          apiToken: 'token',
        },
      }).start()

      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        refParentSend: vi.fn(),
      })

      const socket = ControllableSetupWebSocket.instances[0]
      await completeSetupToReady(actor, socket)

      socket.closeWithCode(
        ZOOKEEPER_RESUME_SUPERSEDED_CLOSE_CODE,
        'zookeeper_resume_superseded'
      )
      await waitFor(actor, (state) => state.matches(S.Await))

      expect(actor.getSnapshot().context).toMatchObject({
        abruptlyClosed: true,
        setupFailed: false,
        closeReason: undefined,
        conversation: { exchanges: [] },
        conversationId: 'conversation-id',
      })
      expect(fetchMock).not.toHaveBeenCalled()

      actor.stop()
    })

    it('ignores a superseded close from an obsolete socket', async () => {
      const currentSocket = new TestSocket() as TestWebSocket
      const obsoleteSocket = new TestSocket() as TestWebSocket
      const machine = zookeeperManagerMachine.provide({
        actors: {
          [ZookeeperManagerStates.Setup]: fromPromise<
            Partial<ZookeeperManagerContext>,
            SetupActorInput
          >(async () => ({
            ws: currentSocket,
            conversation: completedConversation,
            conversationId: 'conversation-id',
          })),
        },
      })
      const actor = createActor(machine, {
        input: {
          apiToken: 'token',
        },
      }).start()

      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        refParentSend: vi.fn(),
      })
      await waitFor(actor, (state) =>
        state.matches(ZookeeperManagerStates.WaitForContinueCheck)
      )
      actor.send({
        type: ZookeeperManagerStates.ContinueCheck,
        projectName: 'zoo-project',
        projectFiles: [],
      })
      await waitFor(actor, (state) =>
        state.matches(ZookeeperManagerStates.Ready)
      )

      actor.send({
        type: ZookeeperManagerTransitions.ResumeSuperseded,
        webSocket: obsoleteSocket,
      })

      expect(actor.getSnapshot().matches(ZookeeperManagerStates.Ready)).toBe(
        true
      )
      expect(actor.getSnapshot().context).toMatchObject({
        ws: currentSocket,
        abruptlyClosed: false,
        conversationId: 'conversation-id',
      })

      actor.stop()
    })

    it('stops setup without retrying when the browser goes offline', async () => {
      let setupAttempts = 0
      const machine = zookeeperManagerMachine.provide({
        actors: {
          [ZookeeperManagerStates.Setup]: fromPromise<
            Partial<ZookeeperManagerContext>,
            SetupActorInput
          >(() => {
            setupAttempts += 1
            return new Promise(() => {})
          }),
        },
      })
      const actor = createActor(machine, {
        input: {
          apiToken: 'token',
        },
      }).start()

      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        refParentSend: vi.fn(),
        conversationId: 'conversation-id',
      })
      await waitFor(actor, (state) =>
        state.matches(ZookeeperManagerStates.Setup)
      )

      actor.send({
        type: ZookeeperManagerTransitions.NetworkOffline,
      })
      await waitFor(actor, (state) => state.matches(S.Await))

      expect(setupAttempts).toBe(1)
      expect(actor.getSnapshot().context.abruptlyClosed).toBe(true)
      expect(actor.getSnapshot().context.setupFailed).toBe(false)
      expect(actor.getSnapshot().context.closeReason).toBe(
        'No internet connection.'
      )

      actor.stop()
    })

    it('closes a live socket and preserves the conversation when the browser goes offline', async () => {
      const ws: TestWebSocket = new TestSocket() as TestWebSocket
      ws.readyState = WebSocket.OPEN
      const machine = zookeeperManagerMachine.provide({
        actors: {
          [ZookeeperManagerStates.Setup]: fromPromise<
            Partial<ZookeeperManagerContext>,
            SetupActorInput
          >(async () => ({
            ws,
            conversation: completedConversation,
            conversationId: 'conversation-id',
          })),
        },
      })
      const actor = createActor(machine, {
        input: {
          apiToken: 'token',
        },
      }).start()

      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        refParentSend: vi.fn(),
      })
      await waitFor(actor, (state) =>
        state.matches(ZookeeperManagerStates.WaitForContinueCheck)
      )

      actor.send({
        type: ZookeeperManagerStates.ContinueCheck,
        projectName: 'zoo-project',
        projectFiles: [],
      })
      await waitFor(actor, (state) =>
        state.matches(ZookeeperManagerStates.Ready)
      )

      actor.send({
        type: ZookeeperManagerTransitions.NetworkOffline,
      })
      await waitFor(actor, (state) => state.matches(S.Await))

      expect(ws.close).toHaveBeenCalledOnce()
      expect(actor.getSnapshot().context.conversation).toBe(
        completedConversation
      )
      expect(actor.getSnapshot().context.conversationId).toBe('conversation-id')
      expect(actor.getSnapshot().context.abruptlyClosed).toBe(true)
      expect(actor.getSnapshot().context.closeReason).toBe(
        'No internet connection.'
      )

      actor.stop()
    })

    it.each([
      ZookeeperManagerStates.WaitForContinueCheck,
      ZookeeperManagerStates.ContinueCheck,
    ])('closes the saved chat while in %s', async (from) => {
      vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
      const actor = createActor(zookeeperManagerMachine, {
        input: { apiToken: 'token' },
      }).start()
      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        refParentSend: vi.fn(),
      })
      const socket = ControllableSetupWebSocket.instances[0]
      await completeSetupToContinueCheck(actor, socket)
      if (from === ZookeeperManagerStates.ContinueCheck) {
        actor.send({
          type: ZookeeperManagerStates.ContinueCheck,
          projectName: 'zoo-project',
          projectFiles: [],
        })
      }
      expect(actor.getSnapshot().value).toBe(from)
      actor.send({ type: ZookeeperManagerTransitions.ConversationClose })
      expect(actor.getSnapshot().matches(S.Await)).toBe(true)
      expect(socket.close).toHaveBeenCalledOnce()
      expect(actor.getSnapshot().context.conversationId).toBeUndefined()
      actor.stop()
    })

    it('clears conversation state on an intentional close', async () => {
      const ws: TestWebSocket = new TestSocket() as TestWebSocket
      ws.readyState = WebSocket.OPEN
      const machine = zookeeperManagerMachine.provide({
        actors: {
          [ZookeeperManagerStates.Setup]: fromPromise<
            Partial<ZookeeperManagerContext>,
            SetupActorInput
          >(async () => ({
            ws,
            conversation: completedConversation,
            conversationId: 'conversation-id',
          })),
        },
      })
      const actor = createActor(machine, {
        input: {
          apiToken: 'token',
        },
      }).start()

      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        refParentSend: vi.fn(),
      })

      await waitFor(actor, (state) =>
        state.matches(ZookeeperManagerStates.WaitForContinueCheck)
      )

      actor.send({
        type: ZookeeperManagerStates.ContinueCheck,
        projectName: 'zoo-project',
        projectFiles: [],
      })

      await waitFor(actor, (state) =>
        state.matches(ZookeeperManagerStates.Ready)
      )

      actor.send({
        type: ZookeeperManagerTransitions.ConversationClose,
      })

      await waitFor(actor, (state) => state.matches(S.Await))

      expect(ws.close).toHaveBeenCalled()
      expect(actor.getSnapshot().context.conversation).toBeUndefined()
      expect(actor.getSnapshot().context.conversationId).toBeUndefined()
      expect(actor.getSnapshot().context.ws).toBeUndefined()
      expect(actor.getSnapshot().context.abruptlyClosed).toBe(false)

      actor.stop()
    })

    it('keeps recoverable context after an abrupt close', async () => {
      const { fetchMock } = stubClientErrorFetch()
      const ws: TestWebSocket = new TestSocket() as TestWebSocket
      let setupContext: ZookeeperManagerContext | undefined
      const machine = zookeeperManagerMachine.provide({
        actors: {
          [ZookeeperManagerStates.Setup]: fromPromise<
            Partial<ZookeeperManagerContext>,
            SetupActorInput
          >(async ({ input }) => {
            setupContext = input.context
            return {
              ws,
              conversation: completedConversation,
              conversationId: 'conversation-id',
            }
          }),
        },
      })
      const actor = createActor(machine, {
        input: {
          apiToken: 'token',
        },
      }).start()

      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        refParentSend: vi.fn(),
      })

      await waitFor(actor, (state) =>
        state.matches(ZookeeperManagerStates.WaitForContinueCheck)
      )

      actor.send({
        type: ZookeeperManagerStates.ContinueCheck,
        projectName: 'zoo-project',
        projectFiles: [],
      })

      await waitFor(actor, (state) =>
        state.matches(ZookeeperManagerStates.Ready)
      )

      actor.send({
        type: ZookeeperManagerTransitions.AbruptClose,
      })

      await waitFor(actor, (state) => state.matches(S.Await))

      expect(actor.getSnapshot().context.conversation).toBe(
        completedConversation
      )
      expect(actor.getSnapshot().context.conversationId).toBe('conversation-id')
      expect(actor.getSnapshot().context.abruptlyClosed).toBe(true)
      expect(fetchMock).not.toHaveBeenCalled()

      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        refParentSend: vi.fn(),
        conversationId: 'conversation-id',
      })

      await waitFor(actor, (state) =>
        state.matches(ZookeeperManagerStates.WaitForContinueCheck)
      )

      expect(setupContext?.cachedSetup?.activeExchangeStartedAt).toBe(
        completedConversationStartedAt
      )

      actor.stop()
    })
  })

  describe('attachment loading status', () => {
    it.each([
      {
        name: 'successful completion without an attachment acknowledgement',
        response: { end_of_stream: { whole_response: 'Done.' } },
        awaitingResponse: false,
      },
      {
        name: 'an error',
        response: { error: { detail: 'Interrupted' } },
        awaitingResponse: false,
      },
      {
        name: 'an attachment acknowledgement before completion',
        response: { attachments_loaded: {} },
        awaitingResponse: true,
      },
    ] satisfies {
      name: string
      response: MlCopilotServerMessage
      awaitingResponse: boolean
    }[])(
      'clears pending attachment loading on $name',
      ({ response, awaitingResponse }) => {
        const actor = createActor(zookeeperManagerMachine, {
          input: { apiToken: 'token' },
          snapshot: zookeeperManagerMachine.resolveState({
            value: ZookeeperManagerStates.Ready,
            context: {
              ...zookeeperDefaultContext({}),
              conversation: {
                exchanges: [{ responses: [], deltasAggregated: '' }],
              },
              awaitingResponse: true,
              attachmentsLoadedForCurrentPrompt: false,
            },
          }),
        }).start()
        try {
          for (const progress of [
            { reasoning: { type: 'text', content: 'Reading the image.' } },
            { delta: { delta: 'Done' } },
            { files: { files: [] } },
          ] satisfies MlCopilotServerMessage[]) {
            actor.send({
              type: ZookeeperManagerTransitions.ResponseReceive,
              response: progress,
            })
            expect(actor.getSnapshot().context).toMatchObject({
              awaitingResponse: true,
              attachmentsLoadedForCurrentPrompt: false,
            })
          }
          actor.send({
            type: ZookeeperManagerTransitions.ResponseReceive,
            response,
          })
          expect(actor.getSnapshot().context).toMatchObject({
            awaitingResponse,
            attachmentsLoadedForCurrentPrompt: true,
          })
        } finally {
          actor.stop()
        }
      }
    )
  })

  describe('attachment fetching', () => {
    const attachmentRef: AttachmentRef = {
      prompt_id: '00000000-0000-4000-8000-000000000001',
      seq: 3,
      index: 1,
      content_hash:
        'sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    }

    const loadedFile: MlCopilotFile = {
      name: 'reference.png',
      mimetype: 'image/png',
      data: [1, 2, 3],
      attachment_ref: attachmentRef,
    }

    const createReadyActor = async (
      setupContext: Partial<ZookeeperManagerContext> = {},
      waitForResume = false
    ) => {
      const ws: TestWebSocket = new TestSocket() as TestWebSocket
      ws.readyState = WebSocket.OPEN
      const machine = zookeeperManagerMachine.provide({
        actors: {
          [ZookeeperManagerStates.Setup]: fromPromise<
            Partial<ZookeeperManagerContext>,
            SetupActorInput
          >(async () => ({
            ws,
            conversation: structuredClone(completedConversation),
            conversationId: 'conversation-id',
            ...setupContext,
          })),
        },
      })
      const actor = createActor(machine, {
        input: { apiToken: 'token' },
      }).start()

      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        refParentSend: vi.fn(),
      })
      await waitFor(actor, (state) =>
        state.matches(ZookeeperManagerStates.WaitForContinueCheck)
      )

      if (!waitForResume) {
        actor.send({
          type: ZookeeperManagerStates.ContinueCheck,
          projectName: 'zoo-project',
          projectFiles: [],
        })
        await waitFor(actor, (state) =>
          state.matches(ZookeeperManagerStates.Ready)
        )
      }

      // Only count attachment requests, not setup traffic.
      ws.sentPayloads.length = 0
      return { actor, ws }
    }

    it.each([false, true])(
      'requests an attachment once and records its loading state (waiting for resume: %s)',
      async (waitForResume) => {
        const { actor, ws } = await createReadyActor({}, waitForResume)

        actor.send({
          type: ZookeeperManagerTransitions.AttachmentFetch,
          attachmentRef,
        })
        actor.send({
          type: ZookeeperManagerTransitions.AttachmentFetch,
          attachmentRef,
        })

        expect(ws.sentPayloads).toHaveLength(1)
        expect(JSON.parse(ws.sentPayloads[0])).toEqual({
          type: 'fetch_attachments',
          prompt_id: attachmentRef.prompt_id,
          seq: attachmentRef.seq,
          indices: [attachmentRef.index],
          supports_attachments_error: true,
        })
        expect(
          actor.getSnapshot().context.attachmentFetches[
            getZookeeperAttachmentKey(attachmentRef)
          ]
        ).toEqual({ status: 'loading' })

        actor.stop()
      }
    )

    it('fails only matching loading attachments without affecting generation', async () => {
      const { actor } = await createReadyActor({
        conversation: {
          exchanges: [{ responses: [], deltasAggregated: '' }],
        },
      })
      try {
        const secondRef = { ...attachmentRef, index: 2 }
        const unrelatedRefs = [
          { ...attachmentRef, index: 3 },
          { ...attachmentRef, seq: attachmentRef.seq + 1 },
          {
            ...attachmentRef,
            prompt_id: '00000000-0000-4000-8000-000000000002',
          },
        ]
        for (const ref of [attachmentRef, secondRef, ...unrelatedRefs]) {
          actor.send({
            type: ZookeeperManagerTransitions.AttachmentFetch,
            attachmentRef: ref,
          })
        }
        const before = actor.getSnapshot().context
        expect(before.awaitingResponse).toBe(true)

        actor.send({
          type: ZookeeperManagerTransitions.ResponseReceive,
          response: {
            attachments_error: {
              prompt_id: attachmentRef.prompt_id,
              seq: attachmentRef.seq,
              indices: [attachmentRef.index, secondRef.index, 99],
              detail: 'Unable to load attachments. Please try again.',
            },
          },
        })

        const after = actor.getSnapshot().context
        for (const ref of [attachmentRef, secondRef]) {
          expect(
            after.attachmentFetches[getZookeeperAttachmentKey(ref)]
          ).toEqual({
            status: 'error',
            message: 'Unable to load attachments. Please try again.',
          })
        }
        for (const ref of unrelatedRefs) {
          const key = getZookeeperAttachmentKey(ref)
          expect(after.attachmentFetches[key]).toBe(
            before.attachmentFetches[key]
          )
        }
        expect(
          after.attachmentFetches[
            getZookeeperAttachmentKey({ ...attachmentRef, index: 99 })
          ]
        ).toBeUndefined()
        expect(after.conversation).toBe(before.conversation)
        expect(after.lastMessageId).toBe(before.lastMessageId)
        expect(after.awaitingResponse).toBe(true)
        expect(after.attachmentsLoadedForCurrentPrompt).toBe(
          before.attachmentsLoadedForCurrentPrompt
        )
        expect(after.pendingBackendShutdown).toBe(before.pendingBackendShutdown)
      } finally {
        actor.stop()
      }
    })

    it.each([false, true])(
      'handles attachment responses independently of a delayed prompt (waiting for history: %s)',
      async (waiting) => {
        const request = {
          type: 'user',
          content: 'Old',
          correlation_id: 'old',
        } as const
        const { actor, ws } = await createReadyActor(
          {
            conversation: {
              exchanges: [{ ...completedConversation.exchanges[0], request }],
            },
            waitingForPrompt: waiting ? [] : undefined,
          },
          waiting
        )
        try {
          const fetch = () =>
            actor.send({
              type: ZookeeperManagerTransitions.AttachmentFetch,
              attachmentRef,
            })
          const key = getZookeeperAttachmentKey(attachmentRef)
          fetch()
          actor.send({
            type: ZookeeperManagerTransitions.SocketFrame,
            webSocket: ws,
            frame: { type: ZookeeperManagerTransitions.UserReceive, request },
          })
          const before = actor.getSnapshot().context
          actor.send({
            type: ZookeeperManagerTransitions.SocketFrame,
            webSocket: ws,
            frame: {
              type: ZookeeperManagerTransitions.ResponseReceive,
              response: {
                attachments_error: {
                  prompt_id: attachmentRef.prompt_id,
                  seq: attachmentRef.seq,
                  indices: [attachmentRef.index],
                  detail: 'Try again.',
                },
              },
            },
          })
          expect(
            actor.getSnapshot().context.attachmentFetches[key]?.status
          ).toBe('error')
          fetch()
          expect(ws.sentPayloads).toHaveLength(2)
          actor.send({
            type: ZookeeperManagerTransitions.SocketFrame,
            webSocket: ws,
            frame: {
              type: ZookeeperManagerTransitions.ResponseReceive,
              response: {
                attachments: {
                  prompt_id: attachmentRef.prompt_id,
                  seq: attachmentRef.seq,
                  role: 'client',
                  files: [loadedFile],
                },
              },
            },
          })
          const after = actor.getSnapshot().context
          expect(after.attachmentFetches[key]).toEqual({
            status: 'loaded',
            file: loadedFile,
          })
          expect(after.conversation).toBe(before.conversation)
          expect(after.replyTo).toBe(before.replyTo)
          expect(after.waitingForPrompt).toBe(before.waitingForPrompt)
        } finally {
          actor.stop()
        }
      }
    )

    it('retries a failed attachment and does not overwrite loaded bytes with an error', async () => {
      const { actor, ws } = await createReadyActor()
      try {
        const key = getZookeeperAttachmentKey(attachmentRef)
        const fetch = () =>
          actor.send({
            type: ZookeeperManagerTransitions.AttachmentFetch,
            attachmentRef,
          })
        const fail = () =>
          actor.send({
            type: ZookeeperManagerTransitions.ResponseReceive,
            response: {
              attachments_error: {
                prompt_id: attachmentRef.prompt_id,
                seq: attachmentRef.seq,
                indices: [attachmentRef.index],
                detail: 'Unable to load attachments. Please try again.',
              },
            },
          })

        fetch()
        fail()
        expect(actor.getSnapshot().context.attachmentFetches[key]?.status).toBe(
          'error'
        )
        fetch()
        fetch()
        expect(ws.sentPayloads).toHaveLength(2)
        expect(JSON.parse(ws.sentPayloads[1])).toEqual({
          type: 'fetch_attachments',
          prompt_id: attachmentRef.prompt_id,
          seq: attachmentRef.seq,
          indices: [attachmentRef.index],
          supports_attachments_error: true,
        })
        expect(actor.getSnapshot().context.attachmentFetches[key]).toEqual({
          status: 'loading',
        })

        actor.send({
          type: ZookeeperManagerTransitions.ResponseReceive,
          response: {
            attachments: {
              prompt_id: attachmentRef.prompt_id,
              seq: attachmentRef.seq,
              role: 'client',
              files: [loadedFile],
            },
          },
        })
        const before = actor.getSnapshot().context
        expect(before.attachmentFetches[key]).toEqual({
          status: 'loaded',
          file: loadedFile,
        })
        fail()
        const after = actor.getSnapshot().context
        expect(after.attachmentFetches[key]).toBe(before.attachmentFetches[key])
        expect(after.conversation).toBe(before.conversation)
        fetch()
        expect(ws.sentPayloads).toHaveLength(2)
      } finally {
        actor.stop()
      }
    })

    it('stores fetched bytes without changing conversation state', async () => {
      const { actor } = await createReadyActor()
      const before = actor.getSnapshot().context

      actor.send({
        type: ZookeeperManagerTransitions.AttachmentFetch,
        attachmentRef,
      })
      actor.send({
        type: ZookeeperManagerTransitions.ResponseReceive,
        response: {
          attachments: {
            prompt_id: attachmentRef.prompt_id,
            seq: attachmentRef.seq,
            role: 'client',
            files: [loadedFile],
          },
        },
      })

      await waitFor(
        actor,
        (state) =>
          state.context.attachmentFetches[
            getZookeeperAttachmentKey(attachmentRef)
          ]?.status === 'loaded'
      )

      const after = actor.getSnapshot().context
      expect(
        after.attachmentFetches[getZookeeperAttachmentKey(attachmentRef)]
      ).toEqual({ status: 'loaded', file: loadedFile })
      expect(after.conversation).toBe(before.conversation)
      expect(after.lastMessageId).toBe(before.lastMessageId)
      expect(after.awaitingResponse).toBe(before.awaitingResponse)

      actor.stop()
    })
  })

  describe('client-side actor errors', () => {
    it('reports local actor invocation failures', async () => {
      const { fetchMock, reports } = stubClientErrorFetch()
      const machine = zookeeperManagerMachine.provide({
        actors: {
          [ZookeeperManagerStates.Setup]: fromPromise<
            Partial<ZookeeperManagerContext>,
            SetupActorInput
          >(async () => ({
            conversation: { exchanges: [] },
            conversationId: 'conversation-id',
          })),
        },
      })
      const actor = createActor(machine, {
        input: {
          apiToken: 'token',
        },
      }).start()

      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        refParentSend: vi.fn(),
      })

      await waitFor(actor, (state) =>
        state.matches(ZookeeperManagerStates.WaitForContinueCheck)
      )

      actor.send({
        type: ZookeeperManagerStates.ContinueCheck,
        projectName: 'zoo-project',
        projectFiles: [],
      })

      await waitFor(actor, (state) => state.matches(S.Await))

      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(reports).toHaveLength(1)
      const report = reports[0]
      if (!report) {
        throw new Error('Expected a client error report')
      }
      expect(report).toMatchObject({
        code: 'zookeeper_actor_error',
        error_name: 'Error',
        message: 'WebSocket not present',
      })
      if (typeof report.stack !== 'string') {
        throw new Error('Expected client error report stack')
      }
      expect(JSON.parse(report.stack)).toMatchObject({
        source: 'ZookeeperManagerMachine',
        conversationId: 'conversation-id',
      })

      actor.stop()
    })
  })

  describe('ZookeeperConversationToMarkdown', () => {
    it('exports activity and legacy reasoning with code redacted', () => {
      const activities = [
        { kind: 'commentary', text: 'Checking the project.' },
        { kind: 'warning', text: 'One attachment was ignored.' },
        {
          kind: 'tool',
          call_id: 'read-file',
          name: 'read_project_file',
          status: 'completed',
          label: 'Read main.kcl',
        },
        {
          kind: 'tool',
          call_id: 'list-files',
          name: 'list_user_files',
          status: 'started',
        },
        { kind: 'commentary', text: 'Checked:\n```kcl\nsecret_code = 1\n```' },
      ] satisfies ZookeeperActivity[]
      const output = ZookeeperConversationToMarkdown({
        exchanges: [
          {
            deltasAggregated: 'Done.',
            responses: [
              ...activities.map((activity) => ({ activity })),
              { reasoning: { type: 'text', content: 'Legacy reasoning.' } },
              { end_of_stream: { whole_response: 'Done.' } },
            ],
          },
        ],
      })

      for (const text of [
        'Checking the project.',
        'One attachment was ignored.',
        'Read main.kcl',
        'list user files',
        '~~Code redacted~~',
        'Legacy reasoning.',
        'Done.',
      ]) {
        expect(output).toContain(text)
      }
      expect(output).not.toContain('secret_code')
    })

    it('has undefined conversation, return empty string', async () => {
      const output = ZookeeperConversationToMarkdown(undefined)
      expect(output.length).toBe(0)
    })
    it('has conversation, return non-empty string', async () => {
      const conversation: Conversation = {
        exchanges: [
          {
            deltasAggregated: '',
            request: {
              type: 'user',
              content: 'make me a sandwich',
            },
            responses: [
              {
                reasoning: {
                  type: 'updated_kcl_file',
                  file_name: 'main.kcl',
                  content: '// updated_kcl_file',
                },
              },
              {
                reasoning: {
                  type: 'kcl_code_error',
                  error: 'nonsense computation',
                },
              },
              {
                reasoning: {
                  type: 'generated_kcl_code',
                  code: '// code',
                },
              },
              {
                reasoning: {
                  type: 'design_plan',
                  steps: [
                    {
                      filepath_to_edit: 'main.kcl',
                      edit_instructions: 'instruction 1',
                    },
                    {
                      filepath_to_edit: 'main.kcl',
                      edit_instructions: 'instruction 2',
                    },
                    {
                      filepath_to_edit: 'main.kcl',
                      edit_instructions: 'instruction n',
                    },
                  ],
                },
              },
              {
                end_of_stream: {
                  whole_response: '// whole_response',
                },
              },
            ],
          },
        ],
      }
      const output = ZookeeperConversationToMarkdown(conversation)

      // All text is valid markdown so checking the validity is no-op.
      // All we can check is _some_ content made it through to the other side,
      // and that all code paths have been taken via the test.
      expect(output.length).toBeGreaterThan(0)
    })

    // Motivated by https://github.com/KittyCAD/modeling-app/issues/9912
    it('error is a end-of-stream signal as well, showing the full response', async () => {
      const conversation: Conversation = {
        exchanges: [
          {
            deltasAggregated: '',
            request: {
              type: 'user',
              content: 'make me a sandwich',
            },
            responses: [
              {
                reasoning: {
                  type: 'text',
                  content: 'jordan was here',
                },
              },
              {
                error: {
                  detail: 'interrupted',
                },
              },
              {
                end_of_stream: {
                  whole_response: '// whole_response',
                },
              },
            ],
          },
        ],
      }
      const output = ZookeeperConversationToMarkdown(conversation)

      expect(output).toContain('jordan was here')
      expect(output).toContain('interrupted')
      expect(output).toContain('whole_response')
    })
  })
})

describe('mirrored conversation messages', () => {
  const actors: ReturnType<typeof createZookeeperManagerActor>[] = []
  beforeEach(() => {
    ControllableSetupWebSocket.instances = []
    vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
  })
  afterEach(() => {
    for (const actor of actors.splice(0)) actor.stop()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const user = (content: string, correlation_id = 'peer-prompt') => ({
    type: 'user',
    content,
    correlation_id,
    current_files: {},
    source_ranges: [],
  })
  const reasoning = {
    reasoning: { type: 'markdown', content: 'Checking the model.' },
  }
  const activity = {
    activity: {
      kind: 'commentary',
      text: 'Reading the project.',
    } satisfies ZookeeperActivity,
  }
  const final = { end_of_stream: { whole_response: 'Finished.' } }
  const toolOutput = {
    tool_output: {
      result: {
        type: 'project_write_file',
        call_id: 'peer-write',
        project_id: 'cloud:one',
        ok: true,
        output: {
          id: 'one',
          revision: '2',
          path: 'main.kcl',
          contents: 'x = 2',
          encoding: 'utf-8',
        },
      },
    },
  }

  async function connect(
    format: 'json' | 'msgpack',
    conversationId = 'conversation-id',
    projectPath?: string
  ) {
    const actor = createActor(zookeeperManagerMachine, {
      input: { apiToken: 'token', projectPath },
    }).start()
    actors.push(actor)
    actor.send({
      type: ZookeeperManagerTransitions.CacheSetupAndConnect,
      conversationId,
      refParentSend: (event) => actor.send(event),
    })
    const socket = ControllableSetupWebSocket.instances[0]
    socket.open()
    await vi.waitFor(() =>
      expect(socket.sentPayloads).toContain(
        JSON.stringify({ type: 'list_modes' })
      )
    )
    const receive = (payload: unknown) => {
      socket.receive(payload, format)
    }
    const finishSetup = async () => {
      receive({ conversation_id: { conversation_id: conversationId } })
      await waitFor(actor, (state) =>
        state.matches(ZookeeperManagerStates.WaitForContinueCheck)
      )
    }
    const ready = async () => {
      await finishSetup()
      actor.send({
        type: ZookeeperManagerStates.ContinueCheck,
        projectName: 'demo',
        projectFiles: [],
      })
      await waitFor(actor, (state) =>
        state.matches(ZookeeperManagerStates.Ready)
      )
    }
    return { actor, socket, receive, finishSetup, ready }
  }

  it('normalizes binary page UUIDs before matching conversations or fetching older history', async () => {
    const conversationId = '00000000-0000-4000-8000-000000000001'
    const cursor = '00000000-0000-4000-8000-000000000002'
    const { actor, socket, receive, finishSetup } = await connect(
      'msgpack',
      conversationId
    )
    receive({
      replay_page: {
        conversation_id: uuidParse(conversationId),
        messages: [],
        next_cursor: uuidParse(cursor),
      },
    })
    expect(socket.close).not.toHaveBeenCalled()
    await finishSetup()
    expect(actor.getSnapshot().context.replayNextCursor).toBe(cursor)
    actor.send({ type: ZookeeperManagerTransitions.ReplayPageFetch })
    const requestId = actor.getSnapshot().context.replayPageRequestId
    expect(JSON.parse(socket.sentPayloads.at(-1) ?? '')).toEqual({
      type: 'fetch_replay_page',
      request_id: requestId,
      cursor,
    })
    receive({
      replay_page: {
        request_id: requestId,
        conversation_id: uuidParse(conversationId),
        messages: [],
      },
    })
    expect(actor.getSnapshot().context.replayPageRequestId).toBeUndefined()
    expect(actor.getSnapshot().context.replayNextCursor).toBeUndefined()
    expect(actor.getSnapshot().context.replayPageError).toBeUndefined()
  })

  it.each(['unavailable', 'load_failed'] as const)(
    'uses legacy replay only when the initial pagination error is unavailable (%s)',
    async (code) => {
      const { actor, socket, receive } = await connect('json')
      receive({ replay_page_error: { code, detail: 'History unavailable' } })
      await vi.waitFor(() =>
        expect(ControllableSetupWebSocket.instances).toHaveLength(2)
      )
      expect(socket.close).toHaveBeenCalledOnce()
      const retry = ControllableSetupWebSocket.instances[1]
      expect(new URL(retry.url).searchParams.has('replay_pagination')).toBe(
        code !== 'unavailable'
      )
      retry.open()
      await vi.waitFor(() =>
        expect(retry.sentPayloads).toContain(
          JSON.stringify({ type: 'list_modes' })
        )
      )
      const messages = [user('Saved question'), final].map(encodeReplayMessage)
      retry.receive(
        code === 'unavailable'
          ? { replay: { messages } }
          : { replay_page: { conversation_id: 'conversation-id', messages } },
        'msgpack'
      )
      retry.receive({ conversation_id: { conversation_id: 'conversation-id' } })
      await waitFor(actor, (state) =>
        state.matches(ZookeeperManagerStates.WaitForContinueCheck)
      )
      expect(actor.getSnapshot().context.conversation?.exchanges).toEqual([
        {
          request: user('Saved question'),
          responses: [final],
          deltasAggregated: 'Finished.',
        },
      ])
      expect(actor.getSnapshot().context.replayNextCursor).toBeUndefined()
      actor.send({ type: ZookeeperManagerTransitions.AbruptClose })
      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        conversationId: 'another-conversation',
        refParentSend: (event) => actor.send(event),
      })
      expect(
        new URL(
          ControllableSetupWebSocket.instances.at(-1)?.url ?? ''
        ).searchParams.get('replay_pagination')
      ).toBe('true')
    }
  )

  it('cancels a resume during file encoding without sending either message', async () => {
    const { actor, socket, receive, finishSetup } = await connect('json')
    receive({
      replay_page: {
        conversation_id: 'conversation-id',
        messages: [user('Finish the bracket'), reasoning].map(
          encodeReplayMessage
        ),
      },
    })
    await finishSetup()
    const bytes = Promise.withResolvers<ArrayBuffer>()
    const data = new Blob(['notes'])
    const read = vi.spyOn(data, 'arrayBuffer').mockReturnValue(bytes.promise)
    const before = [...socket.sentPayloads]
    actor.send({
      type: ZookeeperManagerStates.ContinueCheck,
      projectName: 'demo',
      projectFiles: [{ type: 'other', relPath: 'notes.txt', data }],
    })
    expect(read).toHaveBeenCalledOnce()
    actor.send({ type: ZookeeperManagerTransitions.Cancel })
    bytes.resolve(new ArrayBuffer(5))
    await vi.waitUntil(
      () => !actor.getSnapshot().matches(ZookeeperManagerStates.ContinueCheck)
    )
    expect(socket.sentPayloads).toEqual(before)
    expect(
      actor.getSnapshot().matches(ZookeeperManagerStates.WaitForContinueCheck)
    ).toBe(true)
    expect(actor.getSnapshot().context.awaitingResponse).toBe(false)
  })

  it('resumes an interrupted initial page even when its user message is on an older page', async () => {
    const { actor, socket, receive, finishSetup } = await connect('msgpack')
    receive({
      replay_page: {
        conversation_id: 'conversation-id',
        messages: [encodeReplayMessage(reasoning)],
        next_cursor: 'older-cursor',
      },
    })
    await finishSetup()
    expect(
      hasBeenInterruptedOnLast(
        actor.getSnapshot().context.conversation?.exchanges ?? []
      )
    ).toBe(true)
    actor.send({
      type: ZookeeperManagerStates.ContinueCheck,
      projectName: 'demo',
      projectFiles: [],
    })
    await waitFor(actor, (state) => state.matches(ZookeeperManagerStates.Ready))
    expect(socket.sentPayloads).toContain(
      JSON.stringify({ type: 'system', command: 'continue' })
    )
    expect(actor.getSnapshot().context.awaitingResponse).toBe(true)
    receive(final)
    expect(actor.getSnapshot().context.awaitingResponse).toBe(false)
    expect(actor.getSnapshot().context.replayNextCursor).toBe('older-cursor')
  })

  it('shows the final answer and original files for a resumed KCL migration', async () => {
    const conversationId = 'resumed-migration-conversation'
    const projectPath = '/demo/resumed-migration'
    const projectId = 'local:resumed-migration'
    const original = { requestId: 'migration-1', projectId, savedAt: 1 }
    const content = 'Migrate this project to KCL 3.0.'
    saveMigrationOriginal(conversationId, [], original)
    recordMigrationRestoreCandidate(projectPath, original.requestId)
    try {
      const { actor, receive, ready } = await connect(
        'msgpack',
        conversationId,
        projectPath
      )
      receive({
        replay_page: {
          conversation_id: conversationId,
          messages: [
            {
              type: 'user',
              content,
              project_name: projectId,
              active_file: 'main.kcl',
            },
            reasoning,
          ].map(encodeReplayMessage),
        },
      })
      await ready()
      expect(actor.getSnapshot().context.awaitingResponse).toBe(true)

      receive({ error: { detail: 'Migration could not complete.' } })
      expect(actor.getSnapshot().context.awaitingResponse).toBe(true)
      receive({
        end_of_stream: { whole_response: 'Partial edits may remain.' },
      })
      const restorableOriginal = () => {
        const { conversation, migrationOriginals } = actor.getSnapshot().context
        return getRestorableMigrationOriginal(
          projectPath,
          conversation?.exchanges.at(-1),
          migrationOriginals
        )
      }
      expect(
        actor.getSnapshot().context.conversation?.exchanges.at(-1)
      ).toHaveProperty('deltasAggregated', 'Partial edits may remain.')
      expect(restorableOriginal()).toEqual(original)

      receive({ ...user(content), project_name: projectId })
      receive({
        end_of_stream: { id: 'ordinary-prompt', whole_response: 'Done.' },
      })
      expect(restorableOriginal()).toBeUndefined()
    } finally {
      localStorage.removeItem(`zookeeper.migrationOriginals.${conversationId}`)
      localStorage.removeItem(
        `zookeeper.migrationRestoreCandidate.${projectPath}`
      )
    }
  })

  it('loads a 15,601-message history one requested page at a time', async () => {
    const { actor, socket, receive, finishSetup } = await connect('msgpack')
    const transcript = Array.from({ length: 15_601 }, (_, index) => {
      const message =
        index === 0
          ? { info: { text: 'Conversation started' } }
          : index % 2 === 1
            ? user(`Question ${index}`, `prompt-${index}`)
            : { end_of_stream: { whole_response: `Answer ${index}` } }
      return encodeReplayMessage(message)
    })
    receive({
      replay_page: {
        conversation_id: 'conversation-id',
        messages: transcript.slice(-100),
        next_cursor: 'older-cursor',
      },
    })
    await finishSetup()
    expect(actor.getSnapshot().context.conversation?.exchanges).toHaveLength(50)
    expect(
      socket.sentPayloads.some((payload) =>
        payload.includes('fetch_replay_page')
      )
    ).toBe(false)
    actor.send({ type: ZookeeperManagerTransitions.ReplayPageFetch })
    receive({
      replay_page: {
        request_id: actor.getSnapshot().context.replayPageRequestId,
        conversation_id: 'conversation-id',
        messages: transcript.slice(-200, -100),
        next_cursor: 'next-cursor',
      },
    })
    expect(actor.getSnapshot().context.conversation?.exchanges).toHaveLength(
      100
    )
    expect(
      socket.sentPayloads.filter((payload) =>
        payload.includes('fetch_replay_page')
      )
    ).toHaveLength(1)
    expect(actor.getSnapshot().context.replayNextCursor).toBe('next-cursor')
  })

  it('keeps pagination off when creating a new conversation', async () => {
    const actor = createActor(zookeeperManagerMachine, {
      input: { apiToken: 'token' },
    }).start()
    actors.push(actor)
    actor.send({
      type: ZookeeperManagerTransitions.CacheSetupAndConnect,
      refParentSend: (event) => actor.send(event),
    })
    const socket = ControllableSetupWebSocket.instances[0]
    const params = new URL(socket.url).searchParams
    expect(params.has('replay_pagination')).toBe(false)
    expect(params.has('replay')).toBe(false)
    socket.open()
    await vi.waitFor(() =>
      expect(socket.sentPayloads).toContain(
        JSON.stringify({ type: 'list_modes' })
      )
    )
    socket.receive({
      conversation_id: { conversation_id: 'new-conversation-id' },
    })
    await waitFor(actor, (state) =>
      state.matches(ZookeeperManagerStates.WaitForContinueCheck)
    )
    expect(actor.getSnapshot().context.replayNextCursor).toBeUndefined()
  })

  it('times out only the pending history request and preserves the conversation', async () => {
    const { actor, socket, receive, finishSetup } = await connect('msgpack')
    receive({
      replay_page: {
        conversation_id: 'conversation-id',
        messages: [],
        next_cursor: 'older-cursor',
      },
    })
    await finishSetup()
    vi.useFakeTimers()
    try {
      actor.send({ type: ZookeeperManagerTransitions.ReplayPageFetch })
      const requestId = actor.getSnapshot().context.replayPageRequestId
      expect(requestId).toBeTruthy()
      actor.send({
        type: ZookeeperManagerTransitions.ReplayPageTimeout,
        requestId: 'stale-request',
      })
      expect(actor.getSnapshot().context.replayPageRequestId).toBe(requestId)
      receive({ info: { text: 'Still connected' } })
      const before = actor.getSnapshot().context
      vi.advanceTimersByTime(ZOOKEEPER_REPLAY_PAGE_TIMEOUT_MS)
      const after = actor.getSnapshot().context
      expect(after.replayPageRequestId).toBeUndefined()
      expect(after.replayNextCursor).toBeUndefined()
      expect(after.replayPageError).toBe(
        'Loading older messages timed out. Please reconnect.'
      )
      expect(after.conversation).toBe(before.conversation)
      expect(after.lastMessageId).toBe(before.lastMessageId)
      expect(after.awaitingResponse).toBe(before.awaitingResponse)
      expect(socket.readyState).toBe(WebSocket.OPEN)
      receive({
        replay_page: {
          request_id: requestId,
          conversation_id: 'conversation-id',
          messages: [],
        },
      })
      expect(actor.getSnapshot().context.conversation).toBe(before.conversation)
    } finally {
      actor.stop()
      vi.useRealTimers()
    }
  })

  it.each(['response', 'disconnect', 'offline'] as const)(
    'cancels the history timeout after %s',
    async (outcome) => {
      const { actor, receive, finishSetup } = await connect('json')
      receive({
        replay_page: {
          conversation_id: 'conversation-id',
          messages: [],
          next_cursor: 'cursor',
        },
      })
      await finishSetup()
      vi.useFakeTimers()
      try {
        actor.send({ type: ZookeeperManagerTransitions.ReplayPageFetch })
        expect(vi.getTimerCount()).toBe(1)
        if (outcome === 'response') {
          receive({
            replay_page: {
              request_id: actor.getSnapshot().context.replayPageRequestId,
              conversation_id: 'conversation-id',
              messages: [],
            },
          })
        } else {
          actor.send({
            type:
              outcome === 'disconnect'
                ? ZookeeperManagerTransitions.AbruptClose
                : ZookeeperManagerTransitions.NetworkOffline,
          })
        }

        expect(vi.getTimerCount()).toBe(0)
        expect(actor.getSnapshot().context.replayPageError).toBeUndefined()
      } finally {
        actor.stop()
        vi.useRealTimers()
      }
    }
  )

  it.each(['json', 'msgpack'] as const)(
    'fetches UUIDs advertised by both replay pages over %s and keeps positional fallback',
    async (format) => {
      const { actor, socket, receive, finishSetup } = await connect(format)
      const firstId = '00000000-0000-4000-8000-000000000010'
      const olderId = '00000000-0000-4000-8000-000000000011'
      const promptId = '00000000-0000-4000-8000-000000000001'
      const first = { prompt_id: promptId, seq: 2, index: 0 }
      const older = { ...first, seq: 1 }
      const positional = { ...older, index: 1 }
      const wireRef = (ref: AttachmentRef) => ({
        ...ref,
        prompt_id:
          format === 'msgpack' ? uuidParse(ref.prompt_id) : ref.prompt_id,
      })
      receive({
        replay_page: {
          conversation_id: 'conversation-id',
          messages: [],
          next_cursor: 'first-cursor',
          attachment_ids: { [firstId]: wireRef(first) },
        },
      })
      await finishSetup()
      actor.send({
        type: ZookeeperManagerStates.ContinueCheck,
        projectName: 'demo',
        projectFiles: [],
      })
      await waitFor(actor, (state) =>
        state.matches(ZookeeperManagerStates.Ready)
      )

      actor.send({ type: ZookeeperManagerTransitions.ReplayPageFetch })
      const requestId = actor.getSnapshot().context.replayPageRequestId
      const olderPage = {
        conversation_id: 'conversation-id',
        messages: [],
        attachment_ids: { [olderId]: wireRef(older) },
      }
      receive({ replay_page: { ...olderPage, request_id: 'stale-request' } })
      expect(actor.getSnapshot().context.replayAttachmentIds).toEqual({
        [getZookeeperAttachmentKey(first)]: firstId,
      })
      receive({ replay_page: { ...olderPage, request_id: requestId } })

      const fetch = (attachmentRef: AttachmentRef) => {
        actor.send({
          type: ZookeeperManagerTransitions.AttachmentFetch,
          attachmentRef,
        })
        return JSON.parse(socket.sentPayloads.at(-1) ?? '')
      }
      expect(fetch(first)).toEqual({
        type: 'fetch_attachment_by_id',
        attachment_id: firstId,
      })
      expect(fetch(older)).toEqual({
        type: 'fetch_attachment_by_id',
        attachment_id: olderId,
      })
      expect(fetch(positional)).toEqual({
        type: 'fetch_attachments',
        prompt_id: promptId,
        seq: 1,
        indices: [1],
        supports_attachments_error: true,
      })
      const before = actor.getSnapshot().context
      const file = {
        name: 'snapshot.jpeg',
        mimetype: 'image/jpeg',
        data: [1, 2],
        attachment_ref: older,
      }
      receive({
        attachment_by_id: { attachment_id: olderId, role: 'server', file },
      })
      receive({
        attachment_by_id_error: { attachment_id: firstId, detail: 'Try again' },
      })
      const after = actor.getSnapshot().context
      expect(after.attachmentFetches).toMatchObject({
        [getZookeeperAttachmentKey(first)]: {
          status: 'error',
          message: 'Try again',
        },
        [getZookeeperAttachmentKey(older)]: { status: 'loaded', file },
        [getZookeeperAttachmentKey(positional)]: { status: 'loading' },
      })
      expect(after.conversation).toBe(before.conversation)
      expect(after.awaitingResponse).toBe(before.awaitingResponse)
    }
  )

  it.each(['json', 'msgpack'] as const)(
    'loads older history over %s without applying historical edits',
    async (format) => {
      const { actor, socket, receive, finishSetup } = await connect(format)
      const encode = (messages: unknown[]) => messages.map(encodeReplayMessage)
      receive({
        replay_page: {
          conversation_id: 'conversation-id',
          messages: encode([reasoning, final]),
          next_cursor: 'first-cursor',
        },
      })
      await finishSetup()
      const before = actor.getSnapshot().context
      const load = () =>
        actor.send({ type: ZookeeperManagerTransitions.ReplayPageFetch })
      load()
      const requestId = actor.getSnapshot().context.replayPageRequestId
      expect(requestId).toBeTruthy()
      expect(JSON.parse(socket.sentPayloads.at(-1) ?? '')).toEqual({
        type: 'fetch_replay_page',
        request_id: requestId,
        cursor: 'first-cursor',
      })
      const sentCount = socket.sentPayloads.length
      load()
      expect(socket.sentPayloads).toHaveLength(sentCount)
      const page = {
        request_id: requestId,
        conversation_id: 'conversation-id',
        messages: encode([user('Original question'), toolOutput]),
        next_cursor: 'second-cursor',
      }
      receive({ replay_page: { ...page, request_id: 'stale-request' } })
      receive({
        replay_page: { ...page, conversation_id: 'wrong-conversation' },
      })
      actor.send({
        type: ZookeeperManagerTransitions.ReplayPageReceive,
        webSocket: new WebSocket('wss://stale-connection'),
        page,
      })
      expect(actor.getSnapshot().context.replayPageRequestId).toBe(requestId)
      expect(actor.getSnapshot().context.conversation).toBe(before.conversation)

      receive({
        replay_page_error: {
          request_id: requestId,
          code: 'load_failed',
          detail: 'Please try again',
        },
      })
      expect(actor.getSnapshot().context.replayNextCursor).toBe('first-cursor')
      expect(actor.getSnapshot().context.replayPageRequestId).toBeUndefined()
      expect(actor.getSnapshot().context.replayPageError).toBe(
        'Please try again'
      )
      load()
      const retryId = actor.getSnapshot().context.replayPageRequestId
      expect(retryId).toBeTruthy()
      expect(retryId).not.toBe(requestId)
      receive({ replay_page: page })
      expect(actor.getSnapshot().context.replayPageRequestId).toBe(retryId)
      receive({ replay_page: { ...page, request_id: retryId } })
      const loaded = actor.getSnapshot().context
      expect(loaded.conversation?.exchanges).toEqual([
        {
          request: user('Original question'),
          responses: [toolOutput, reasoning, final],
          deltasAggregated: 'Finished.',
        },
      ])
      expect(loaded.replayNextCursor).toBe('second-cursor')
      expect(loaded.replayPageRequestId).toBeUndefined()
      expect(loaded.replayPageError).toBeUndefined()
      expect(loaded.lastMessageId).toBe(before.lastMessageId)
      expect(loaded.lastMessageType).toBe(before.lastMessageType)
      expect(loaded.awaitingResponse).toBe(before.awaitingResponse)
      receive({ replay_page: { ...page, request_id: retryId } })
      expect(actor.getSnapshot().context.conversation).toBe(loaded.conversation)

      load()
      receive({
        replay_page_error: {
          request_id: actor.getSnapshot().context.replayPageRequestId,
          code: 'invalid_cursor',
          detail: 'Please reconnect',
        },
      })
      expect(actor.getSnapshot().context.replayNextCursor).toBeUndefined()
      const exhaustedCount = socket.sentPayloads.length
      load()
      expect(socket.sentPayloads).toHaveLength(exhaustedCount)
    }
  )

  it.each(['json', 'msgpack'] as const)(
    'reflects a user, reasoning, and replies over %s without resending them',
    async (format) => {
      const { actor, socket, receive, ready } = await connect(format)
      await ready()
      receive(user('Previous question', 'previous-prompt'))
      receive({ delta: { delta: 'Previous answer' } })
      receive({ end_of_stream: { whole_response: 'Previous answer' } })
      const sent = [...socket.sentPayloads]

      receive(user('Make it brown'))
      expect(actor.getSnapshot().context.awaitingResponse).toBe(true)
      receive(reasoning)
      const beforeActivity = actor.getSnapshot().context.conversation
      receive(activity)
      const afterActivity = actor.getSnapshot().context.conversation
      expect(afterActivity).not.toBe(beforeActivity)
      expect(beforeActivity?.exchanges.at(-1)?.responses).toEqual([reasoning])
      const active = afterActivity?.exchanges.at(-1)
      expect(active?.request).toMatchObject({ content: 'Make it brown' })
      expect(active?.responses).toEqual([reasoning, activity])
      receive(toolOutput)
      expect(
        actor.getSnapshot().context.conversation?.exchanges.at(-1)?.responses
      ).toEqual([reasoning, activity, toolOutput])
      receive({ delta: { delta: 'Finished.' } })
      receive(final)

      const context = actor.getSnapshot().context
      expect(context.conversation?.exchanges).toHaveLength(2)
      expect(context.conversation?.exchanges[0].request).toMatchObject({
        content: 'Previous question',
      })
      expect(context.conversation?.exchanges[0].deltasAggregated).toBe(
        'Previous answer'
      )
      expect(context.conversation?.exchanges[1]).toMatchObject({
        request: user('Make it brown'),
        responses: [reasoning, activity, toolOutput, final],
        deltasAggregated: 'Finished.',
      })
      expect(context.awaitingResponse).toBe(false)
      expect(socket.sentPayloads).toEqual(sent)

      receive(user('Make it brown'))
      expect(actor.getSnapshot().context.conversation?.exchanges).toHaveLength(
        2
      )
      expect(actor.getSnapshot().context.awaitingResponse).toBe(false)
    }
  )

  it.each(['json', 'msgpack'] as const)(
    'buffers reflected user messages, reasoning, and activity during %s setup',
    async (format) => {
      const { actor, receive } = await connect(format)
      receive(user('Make it brown'))
      receive(reasoning)
      receive(activity)
      receive({ delta: { delta: 'Finished.' } })
      receive(final)
      receive({ conversation_id: { conversation_id: 'conversation-id' } })
      await waitFor(actor, (state) =>
        state.matches(ZookeeperManagerStates.Ready)
      )
      expect(actor.getSnapshot().context.awaitingResponse).toBe(false)
      expect(actor.getSnapshot().context.conversation?.exchanges).toMatchObject(
        [
          {
            request: user('Make it brown'),
            responses: [reasoning, activity, final],
            deltasAggregated: 'Finished.',
          },
        ]
      )
    }
  )

  it('restores a full answer when only the last words arrive live during setup', async () => {
    const { actor, receive, finishSetup } = await connect('json')
    receive({
      replay_page: {
        conversation_id: 'conversation-id',
        messages: [encodeReplayMessage(user('Check dimensions'))],
      },
    })
    receive({ delta: { delta: ' mm.' } })
    receive({ end_of_stream: { whole_response: 'Clearance is 9 mm.' } })
    await finishSetup()
    expect(actor.getSnapshot().context.conversation?.exchanges).toMatchObject([
      { deltasAggregated: 'Clearance is 9 mm.' },
    ])
  })

  it('keeps reasoning and replies received before the editor is Ready', async () => {
    const { actor, receive, finishSetup } = await connect('json')
    await finishSetup()
    receive(user('Make it brown'))
    receive(reasoning)
    expect(actor.getSnapshot().context.awaitingResponse).toBe(true)
    receive({ delta: { delta: 'Finished.' } })
    receive(final)
    expect(actor.getSnapshot().context.conversation?.exchanges).toMatchObject([
      {
        request: user('Make it brown'),
        responses: [reasoning, final],
        deltasAggregated: 'Finished.',
      },
    ])
    expect(actor.getSnapshot().context.awaitingResponse).toBe(false)
  })
})

async function completeSetupToReady(
  actor: ZookeeperManagerActor,
  socket: ControllableSetupWebSocket
) {
  await completeSetupToContinueCheck(actor, socket)
  actor.send({
    type: ZookeeperManagerStates.ContinueCheck,
    projectName: 'zoo-project',
    projectFiles: [],
  })
  await waitFor(actor, (state) => state.matches(ZookeeperManagerStates.Ready))
}

async function completeSetupToContinueCheck(
  actor: ZookeeperManagerActor,
  socket: ControllableSetupWebSocket
) {
  socket.open()
  await vi.waitFor(() => {
    expect(socket.sentPayloads).toContain(
      JSON.stringify({ type: 'list_modes' })
    )
  })
  socket.receive({
    conversation_id: { conversation_id: 'conversation-id' },
  })
  await waitFor(actor, (state) =>
    state.matches(ZookeeperManagerStates.WaitForContinueCheck)
  )
}
