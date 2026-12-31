import type {
  AgentProgress,
  AgentRequest,
  GameRevision,
  WrappedRequest,
} from '@src/lib/playground/agentProtocol'
import type { ZooAgent } from '@src/lib/playground/bridge'
import { useKeeper } from '@src/lib/playground/useKeeper'
import { zooTurn } from '@src/lib/playground/zooTurn'
import { ControllableSetupWebSocket as Socket } from '@src/lib/zookeeper/testUtils'
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  Socket.instances = []
})

async function hostedGame() {
  const agent = { current: vi.fn(() => true), run: vi.fn<ZooAgent['run']>() }
  const bridge = {
    projectId: 'parent',
    projectRoot: '/parent',
    attach: vi.fn(),
    isCurrent: vi.fn(() => true),
    requestKcl: vi.fn(async () => 'Sent to Zoo'),
  }
  const calls: AgentRequest[] = []
  vi.stubGlobal('electron', {
    playgroundCodex: async (envelope: WrappedRequest) => {
      expect(envelope.projectRoot).toBe('/parent')
      const destination = envelope.request
      if (
        destination.type !== 'destination' ||
        destination.path[0] !== 'forest'
      )
        throw new Error('Missing portal')
      const request = destination.request
      calls.push(request)
      const project = { id: 'forest-id', name: 'Forest' }
      if (request.type === 'status')
        return { ok: false, error: 'Codex not installed' }
      if (request.type === 'world')
        return { ok: true, type: 'world', revision: { version: 3, project } }
      if (request.type === 'chat') return { ok: true, type: 'chat', chats: [] }
      if (request.type === 'source')
        return { ok: true, type: 'source', files: { 'game.ts': 'title = "A"' } }
      if (request.type === 'apply')
        return {
          ok: true,
          type: 'world',
          say: request.say,
          revision: { version: 4, project, summary: request.summary },
        }
      return { ok: true, type: 'world', say: 'Done' }
    },
  })
  const captureView = vi.fn().mockResolvedValue(undefined)
  const viewport = { ...draftViewport(), captureView }
  const { result, unmount } = renderHook(() =>
    useKeeper(
      bridge,
      true,
      'forest',
      undefined,
      undefined,
      () => viewport,
      agent
    )
  )
  await waitFor(() =>
    expect(result.current.codexConnection).toBe('unavailable')
  )
  expect(result.current.connection).toBe('connected')
  return { agent, bridge, result, unmount, calls, captureView }
}

it('edits the current portal with Zoo without Codex and keeps rollbacks local', async () => {
  const { agent, result, calls, captureView } = await hostedGame()
  const changes = { 'game.ts': 'title = "B"' }
  agent.run.mockResolvedValue({
    say: 'New title',
    summary: 'New title',
    changes,
  })
  await act(() => result.current.submit('Rename', undefined))
  expect(agent.run).toHaveBeenCalledWith(
    expect.objectContaining({ prompt: 'Rename', version: 3 }),
    'forest-id',
    { 'game.ts': 'title = "A"' },
    expect.any(AbortSignal),
    expect.any(Function),
    expect.objectContaining({ setSteer: expect.any(Function) })
  )
  expect(calls).toContainEqual(
    expect.objectContaining({ type: 'apply', version: 3, changes })
  )
  expect(result.current.log).toEqual([
    { prompt: 'Rename', reply: 'New title\nSaved v4' },
  ])
  await act(() => result.current.submit('Restore v2', undefined))
  expect(calls).toContainEqual(
    expect.objectContaining({ type: 'restore', target: 2, version: 4 })
  )
  expect(agent.run).toHaveBeenCalledOnce()
  expect(captureView).not.toHaveBeenCalled()
  expect(calls.some(({ type }) => type === 'design')).toBe(false)
})

it('steers a queued instruction in the current Zoo portal and saves one corrected revision', async () => {
  vi.stubGlobal('WebSocket', Socket)
  const { agent, result, calls } = await hostedGame()
  agent.run.mockImplementation((...args) =>
    zooTurn({ send: vi.fn() }, 'test-token', ...args)
  )
  let done: Promise<void> | undefined
  act(() => {
    done = result.current.submit('Rename', undefined)
  })
  await waitFor(() => expect(Socket.instances).toHaveLength(1))
  const socket = Socket.instances[0]
  socket.open()
  await waitFor(() =>
    expect(socket.sentPayloads).toContainEqual(
      expect.stringContaining('update_client_command_schema')
    )
  )
  socket.receive({ conversation_id: { conversation_id: crypto.randomUUID() } })
  await waitFor(() => expect(result.current.canSteer).toBe(true))
  await act(() => result.current.submit('Use C', undefined))
  const item = result.current.queue[0]
  act(() => {
    expect(result.current.steer(item.prompt, item.id)).toBe(true)
  })
  expect(result.current.queue).toEqual([])
  expect(result.current.canSteer).toBe(false)
  const finish = (title: string) =>
    socket.receive({
      end_of_stream: {
        whole_response: JSON.stringify({
          changes: { 'game.ts': 'title = "' + title + '"' },
          say: title,
          summary: title,
        }),
      },
    })
  finish('B')
  await waitFor(() => expect(result.current.canSteer).toBe(true))
  expect(calls.some(({ type }) => type === 'apply')).toBe(false)
  await act(async () => {
    finish('C')
    await done
  })
  expect(calls.filter(({ type }) => type === 'apply')).toMatchObject([
    { version: 3, changes: { 'game.ts': 'title = "C"' } },
  ])
  expect(result.current.log).toEqual([
    { prompt: 'Rename\n\nUse C', reply: 'C\nSaved v4' },
  ])
  expect(result.current.canSteer).toBe(false)
  expect(agent.run).toHaveBeenCalledOnce()
})

it('retains a failed Zoo correction for manual retry ahead of other follow-ups', async () => {
  const { agent, result } = await hostedGame()
  const pending = Promise.withResolvers<Error>()
  agent.run.mockImplementationOnce((...args) => {
    args[5].setSteer(() => true)
    return pending.promise
  })
  let done: Promise<void> | undefined
  act(() => {
    done = result.current.submit('Rename', undefined)
  })
  await waitFor(() => expect(result.current.canSteer).toBe(true))
  await act(() => result.current.submit('Next', undefined))
  act(() => {
    expect(result.current.steer('Use C')).toBe(true)
  })
  await act(async () => {
    pending.resolve(new Error('Limit reached'))
    await done
  })
  expect(result.current.queue).toMatchObject([
    { prompt: 'Rename\n\nUse C', error: 'Limit reached' },
    { prompt: 'Next' },
  ])
  expect(agent.run).toHaveBeenCalledOnce()
})

it('archives the latest guidance before cancellation without sending an incomplete turn as history', async () => {
  const { agent, result, calls } = await hostedGame()
  const pending = Promise.withResolvers<Error>()
  agent.run.mockImplementationOnce((...args) => {
    args[5].setSteer(() => true)
    return pending.promise
  })
  let done: Promise<void> | undefined
  act(() => {
    done = result.current.submit('Fix the doors', undefined, [
      'data:image/png;base64,AA==',
    ])
  })
  await waitFor(() => expect(result.current.canSteer).toBe(true))
  await act(async () => {
    expect(result.current.steer('Every door')).toBe(true)
  })
  const writes = calls.filter((r) => r.type === 'chat' && r.action === 'append')
  const id = writes[0].turn.turnId
  expect(id).toBeTruthy()
  expect(writes.map((r) => r.turn)).toEqual([
    { turnId: id, prompt: 'Fix the doors', reply: '', includeInContext: false },
    {
      turnId: id,
      prompt: 'Fix the doors\n\nEvery door',
      reply: '',
      includeInContext: false,
    },
  ])
  await act(async () => {
    result.current.cancel()
    pending.resolve(new Error('Cancelled'))
    await done
  })
  expect(result.current.log).toMatchObject([
    { prompt: 'Fix the doors\n\nEvery door', reply: '' },
  ])
  agent.run.mockResolvedValueOnce({ say: 'Ready', changes: {}, summary: '' })
  await act(() => result.current.submit('Next', undefined))
  expect(agent.run.mock.calls[1][0].history).toEqual([])
})

it('attaches a fresh view and matching telemetry on retry without archiving the pixels', async () => {
  const { agent, result, calls, captureView } = await hostedGame()
  const first = 'data:image/png;base64,AA=='
  const second = 'data:image/png;base64,AQ=='
  const references = ['data:image/jpeg;base64,Ag==']
  captureView
    .mockResolvedValueOnce({ image: first, scene: { yaw: 1 } })
    .mockResolvedValueOnce({ image: second, scene: { yaw: 2 } })
  agent.run
    .mockResolvedValueOnce(new Error('Disconnected'))
    .mockResolvedValueOnce({ say: 'Lilacs', changes: {}, summary: '' })
  await act(() => result.current.submit('What is here?', undefined, references))
  expect(captureView).toHaveBeenCalledWith('forest-id', 3)
  const original = agent.run.mock.calls[0][0]
  expect(original).toMatchObject({ playerView: first, references })
  expect(JSON.parse(original.context).scene).toEqual({ yaw: 1 })
  expect(JSON.stringify(result.current.queue)).not.toContain(first)
  act(() => result.current.retryQueued(result.current.queue[0].id))
  await waitFor(() => expect(result.current.log).toHaveLength(1))
  const retry = agent.run.mock.calls[1][0]
  expect(retry).toMatchObject({ playerView: second, references })
  expect(JSON.parse(retry.context).scene).toEqual({ yaw: 2 })
  expect(JSON.stringify([calls, result.current.log])).not.toContain(
    'data:image'
  )
})

it('uses telemetry when capture fails and keeps all six manual references', async () => {
  const { agent, result, captureView } = await hostedGame()
  agent.run.mockResolvedValue({ say: 'OK', changes: {}, summary: '' })
  const world = {
    inspect: vi.fn().mockReturnValue({ location: 'Forest' }),
    execute: vi.fn(),
  }
  captureView.mockRejectedValueOnce(new Error('Frame unavailable'))
  await act(() => result.current.submit('What am I looking at?', world))
  const first = agent.run.mock.calls[0][0]
  expect(first.playerView).toBeUndefined()
  expect(JSON.parse(first.context).scene).toEqual({ location: 'Forest' })
  const references = Array<string>(6).fill('data:image/png;base64,AA==')
  await act(() => result.current.submit('Can you see them?', world, references))
  expect(captureView).toHaveBeenCalledOnce()
  expect(agent.run.mock.calls[1][0].references).toEqual(references)
})

it('does not send a late frame after the Zoo account changes', async () => {
  const { agent, result, captureView } = await hostedGame()
  const pending = Promise.withResolvers<unknown>()
  captureView.mockReturnValueOnce(pending.promise)
  let turn: Promise<void> | undefined
  act(() => {
    turn = result.current.submit('Look here', undefined)
  })
  await waitFor(() => expect(captureView).toHaveBeenCalledOnce())
  agent.current.mockReturnValue(false)
  await act(async () => {
    pending.resolve({ image: 'data:image/png;base64,AA==', scene: {} })
    await turn
  })
  expect(agent.run).not.toHaveBeenCalled()
})

it('pauses the queue on a billing stop without sending a second request', async () => {
  const { agent, result, calls } = await hostedGame()
  agent.run.mockResolvedValue(new Error('Limit reached'))
  await act(() => result.current.submit('Start', undefined))
  await act(() => result.current.submit('Next', undefined))
  expect(result.current.queue).toMatchObject([
    { prompt: 'Start', error: 'Limit reached' },
    { prompt: 'Next' },
  ])
  expect(agent.run).toHaveBeenCalledOnce()
  expect(calls.some(({ type }) => type === 'apply' || type === 'design')).toBe(
    false
  )
})

it.each(['cancel', 'account', 'tab', 'unmount'])(
  'discards late edits on %s',
  async (reason) => {
    const { agent, bridge, result, unmount, calls } = await hostedGame()
    const done = Promise.withResolvers<Awaited<ReturnType<ZooAgent['run']>>>()
    agent.run.mockReturnValue(done.promise)
    let turn: Promise<void> | undefined
    act(() => {
      turn = result.current.submit('Change', undefined)
    })
    await waitFor(() => expect(agent.run).toHaveBeenCalledOnce())
    expect(result.current.canSteer).toBe(false)
    expect(result.current.steer('Steer')).toBe(false)
    if (reason === 'unmount') unmount()
    if (reason === 'tab') bridge.isCurrent.mockReturnValue(false)
    if (reason === 'account') agent.current.mockReturnValue(false)
    if (reason === 'cancel') act(() => result.current.cancel())
    if (reason === 'cancel' || reason === 'unmount')
      expect(agent.run.mock.calls[0][3].aborted).toBe(true)
    await act(async () => {
      done.resolve({
        say: 'Changed',
        summary: 'New',
        changes: { 'game.ts': 'late' },
      })
      await turn
    })
    expect(calls.some((r) => r.type === 'apply' || r.type === 'design')).toBe(
      false
    )
    expect(
      calls.filter((r) => r.type === 'chat' && r.action === 'append')
    ).toEqual([
      expect.objectContaining({
        turn: {
          turnId: expect.any(String),
          prompt: 'Change',
          reply: '',
          includeInContext: false,
        },
      }),
    ])
  }
)

it('shows a plan during edits and ignores late progress after cancellation', async () => {
  const done = Promise.withResolvers<undefined>()
  let update = () => {}
  vi.stubGlobal('electron', {
    playgroundCodex: async (
      request: AgentRequest,
      report: (message: AgentProgress) => void
    ) => {
      if (request.type === 'status')
        return { ok: true, type: 'status', signedIn: true }
      if (request.type === 'chat') return { ok: true, type: 'chat', chats: [] }
      if (request.type === 'world')
        return { ok: true, type: 'world', revision: { version: 1 } }
      if (request.type === 'design') {
        update = () => report({ id: request.id, status: 'Testing…' })
        report({
          id: request.id,
          plan: 'I’ll update the dock.',
          status: 'Editing…',
        })
        await done.promise
      }
      return { ok: true, type: 'world', say: 'Done' }
    },
  })
  const { result } = renderHook(() => useKeeper(undefined, true))
  await waitFor(() => expect(result.current.connection).toBe('connected'))
  let turn: Promise<void> | undefined
  act(() => {
    turn = result.current.submit('Update', {
      inspect: vi.fn(),
      execute: vi.fn(),
    })
  })
  act(update)
  expect(result.current.progress).toMatchObject({
    plan: 'I’ll update the dock.',
    status: 'Testing…',
  })
  act(() => result.current.cancel())
  act(update)
  done.resolve(undefined)
  await act(async () => {
    await turn
  })
  expect(result.current.progress).toBeUndefined()
  expect(result.current.log).toMatchObject([{ prompt: 'Update', reply: '' }])
})

function draftViewport() {
  return {
    prepare: vi
      .fn<
        (
          revision: GameRevision,
          visibility: (visible: boolean) => void
        ) => Promise<string>
      >()
      .mockResolvedValue(''),
    discard: vi.fn(),
  }
}

async function withQueue(viewport?: ReturnType<typeof draftViewport>) {
  const turns: Extract<AgentRequest, { type: 'design' }>[] = []
  const first = Promise.withResolvers<{
    ok: boolean
    type?: string
    revision?: { version: number; script?: string }
    say?: string
    error?: string
  }>()
  const steer = vi.fn().mockResolvedValue({ ok: true, type: 'steered' })
  const acknowledge = vi.fn().mockResolvedValue({ ok: true, type: 'staged' })
  const visibility = vi.fn().mockResolvedValue({ ok: true, type: 'staged' })
  let stage: (token: string) => void = () => {}
  const append = vi.fn()
  vi.stubGlobal('electron', {
    playgroundCodex: async (
      request: AgentRequest,
      report: (update: AgentProgress) => void
    ) => {
      if (request.type === 'status')
        return { ok: true, type: 'status', signedIn: true }
      if (request.type === 'world')
        return { ok: true, type: 'world', revision: { version: 1 } }
      if (request.type === 'chat') {
        if (request.action === 'append') append(request)
        return { ok: true, type: 'chat', chats: [] }
      }
      if (request.type === 'steer') return steer(request)
      if (request.type === 'stageVisibility') return visibility(request)
      if (request.type === 'stageResult') {
        return acknowledge(request)
      }
      if (request.type === 'design') {
        stage = (token) =>
          report({
            id: request.id,
            status: 'Testing game startup…',
            stage: { token, script: 'script-' + token },
          })
        turns.push(request)
        if (turns.length === 1) return first.promise
      }
      return { ok: true, type: 'world', say: 'Done' }
    },
  })
  const world = {
    inspect: vi.fn(() => ({
      location: 'Old dock',
      following: false,
      objects: [],
      results: {},
      testing: false,
      availableSpots: 8,
    })),
    execute: vi.fn(),
  }
  const { result, unmount } = renderHook(() =>
    useKeeper(
      undefined,
      true,
      undefined,
      undefined,
      () => world,
      () => viewport
    )
  )
  await waitFor(() => expect(result.current.connection).toBe('connected'))
  act(() => result.current.setRunningVersion(1))
  act(() => {
    void result.current.submit('Add a boat', world)
  })
  return {
    result,
    world,
    turns,
    first,
    steer,
    append,
    stage,
    visibility,
    acknowledge,
    unmount,
  }
}

it('prepares a draft once and waits for matching publication before exposing it', async () => {
  const viewport = draftViewport()
  const { result, turns, first, stage, acknowledge } = await withQueue(viewport)
  expect(turns[0].stage).toBe(true)
  await act(async () => {
    stage('one')
    stage('one')
  })
  expect(viewport.prepare).toHaveBeenCalledExactlyOnceWith(
    { version: 1, script: 'script-one', patch: undefined },
    expect.any(Function)
  )
  expect(acknowledge).toHaveBeenCalledExactlyOnceWith({
    type: 'stageResult',
    id: turns[0].id,
    token: 'one',
    error: '',
  })
  expect(result.current.progress).not.toHaveProperty('stage')
  expect(result.current.revision?.version).toBe(1)
  await act(async () =>
    first.resolve({
      ok: true,
      type: 'world',
      revision: { version: 2, script: 'script-one' },
    })
  )
  expect(result.current.revision?.version).toBe(2)
  expect(viewport.discard).not.toHaveBeenCalled()
})

it('keeps the queue behind a hidden draft and resumes validation without a new design turn', async () => {
  const viewport = draftViewport()
  const boot = Promise.withResolvers<string>()
  viewport.prepare.mockReturnValueOnce(boot.promise)
  const { result, world, turns, first, stage, visibility, acknowledge } =
    await withQueue(viewport)
  act(() => stage('one'))
  const notify = viewport.prepare.mock.calls[0][1]
  act(() => notify(false))
  await act(async () => result.current.submit('Add a dock', world))
  expect(result.current.progress?.status).toContain('Waiting for Play')
  expect(result.current.queue).toHaveLength(1)
  expect(acknowledge).not.toHaveBeenCalled()
  act(() => notify(true))
  expect(result.current.progress?.status).toBe('Testing game startup…')
  const message = { type: 'stageVisibility', token: 'one', id: turns[0].id }
  expect(visibility.mock.calls).toEqual([
    [{ ...message, sequence: 0, visible: false }],
    [{ ...message, sequence: 1, visible: true }],
  ])
  await act(async () => boot.resolve(''))
  expect(acknowledge).toHaveBeenCalledOnce()
  await act(async () =>
    first.resolve({
      ok: true,
      type: 'world',
      revision: { version: 2, script: 'script-one' },
    })
  )
  act(() => notify(false))
  expect(visibility).toHaveBeenCalledTimes(2)
  expect(turns).toHaveLength(1)
  await act(async () => result.current.setRunningVersion(2))
  expect(turns.map(({ prompt }) => prompt)).toEqual([
    'Add a boat',
    'Add a dock',
  ])
  expect(viewport.prepare).toHaveBeenCalledOnce()
  expect(viewport.discard).not.toHaveBeenCalled()
})

it.each([
  { ok: false, error: 'Save failed' },
  { ok: true, type: 'world', say: 'No change' },
  { ok: true, type: 'world', revision: { version: 2, script: 'different' } },
])('discards a staged frame without matching publication %j', async (reply) => {
  const viewport = draftViewport()
  const { stage, first } = await withQueue(viewport)
  await act(async () => stage('one'))
  await act(async () => first.resolve(reply))
  expect(viewport.discard).toHaveBeenCalledOnce()
})

it('reports startup errors and drops a ready draft when the host rejects its token', async () => {
  const viewport = draftViewport()
  viewport.prepare
    .mockRejectedValueOnce(new Error('Broken draft'))
    .mockResolvedValueOnce('Boot failed')
  const { stage, acknowledge } = await withQueue(viewport)
  await act(async () => stage('one'))
  await act(async () => stage('two'))
  acknowledge.mockResolvedValueOnce({ ok: false, error: 'Superseded' })
  await act(async () => stage('three'))
  expect(acknowledge.mock.calls.map(([request]) => request.error)).toEqual([
    'Broken draft',
    'Boot failed',
    '',
  ])
  expect(viewport.discard).toHaveBeenCalledTimes(3)
})

it.each(['cancel', 'unmount'] as const)(
  'retires an in-flight draft on %s',
  async (action) => {
    const viewport = draftViewport()
    const boot = Promise.withResolvers<string>()
    viewport.prepare.mockReturnValueOnce(boot.promise)
    const { result, stage, acknowledge, unmount } = await withQueue(viewport)
    act(() => stage('one'))
    act(() => {
      if (action === 'cancel') {
        result.current.cancel()
      } else {
        unmount()
      }
    })
    expect(viewport.discard).toHaveBeenCalledOnce()
    await act(async () => {
      boot.resolve('')
      stage('late')
    })
    expect(viewport.prepare).toHaveBeenCalledOnce()
    expect(acknowledge).not.toHaveBeenCalled()
  }
)

it('discards on steering without letting late preparation or acknowledgements touch a newer draft', async () => {
  const viewport = draftViewport()
  const boot = Promise.withResolvers<string>()
  viewport.prepare.mockReturnValueOnce(boot.promise)
  const { result, stage, acknowledge, first } = await withQueue(viewport)
  act(() => stage('one'))
  await act(async () => {
    result.current.steer('Move it')
  })
  expect(viewport.discard).toHaveBeenCalledOnce()
  const ack = Promise.withResolvers<{ ok: false; error: string }>()
  acknowledge.mockReturnValueOnce(ack.promise)
  await act(async () => stage('two'))
  await act(async () => {
    result.current.steer('Move it again')
  })
  expect(viewport.discard).toHaveBeenCalledTimes(2)
  await act(async () => stage('three'))
  await act(async () => {
    ack.resolve({ ok: false, error: 'Too late' })
    boot.resolve('')
  })
  expect(acknowledge.mock.calls.map(([request]) => request.token)).toEqual([
    'two',
    'three',
  ])
  await act(async () =>
    first.resolve({
      ok: true,
      type: 'world',
      revision: { version: 2, script: 'script-three' },
    })
  )
  expect(viewport.discard).toHaveBeenCalledTimes(2)
})

it('steers the active edit and dispatches follow-ups in order on the newly visible revision', async () => {
  const { result, world, turns, first, steer, append } = await withQueue()
  expect(turns[0]).not.toHaveProperty('stage')
  const references = ['data:image/png;base64,SGVsbG8=']
  await act(async () => {
    await result.current.submit('Keep it red', world)
    await result.current.submit('Name it', world, references)
    await result.current.submit('Try it', world)
  })
  await act(async () => {
    expect(
      result.current.steer('Keep it red', result.current.queue[0].id)
    ).toBe(true)
  })
  expect(steer).toHaveBeenCalledExactlyOnceWith({
    type: 'steer',
    id: turns[0].id,
    prompt: 'Keep it red',
  })
  expect(result.current.queue).toHaveLength(2)
  await act(async () =>
    first.resolve({
      ok: true,
      type: 'world',
      say: 'Built',
      revision: { version: 2 },
    })
  )
  expect(turns).toHaveLength(1)
  expect(append.mock.calls.map(([request]) => request.turn)).toMatchObject([
    { prompt: 'Add a boat', reply: '', includeInContext: false },
    { prompt: 'Add a boat\n\nKeep it red', reply: '', includeInContext: false },
    { prompt: 'Add a boat\n\nKeep it red', includeInContext: true },
  ])
  expect(
    new Set(append.mock.calls.map(([request]) => request.turn.turnId)).size
  ).toBe(1)
  world.inspect.mockReturnValue({ ...world.inspect(), location: 'New dock' })
  act(() => result.current.setRunningVersion(2))
  await waitFor(() => expect(result.current.log).toHaveLength(3))
  expect(turns.map((turn) => turn.prompt)).toEqual([
    'Add a boat',
    'Name it',
    'Try it',
  ])
  expect(turns[1]).toMatchObject({
    version: 2,
    references,
    history: [{ prompt: 'Add a boat\n\nKeep it red' }],
  })
  expect(turns[1].context).toContain('New dock')
  expect(turns[2].references).toBeUndefined()
  expect(turns[2].history).toHaveLength(2)
  expect(
    new Set(append.mock.calls.map(([request]) => request.chatId)).size
  ).toBe(1)
})

it('queues a late correction once if the save already started', async () => {
  const { result, turns, first, steer } = await withQueue()
  steer.mockResolvedValueOnce({ ok: false, error: 'Already publishing' })
  await act(async () => {
    result.current.steer('Use blue')
    first.resolve({ ok: true, type: 'world', say: 'Saved' })
  })
  await waitFor(() => expect(result.current.log).toHaveLength(2))
  expect(turns.map(({ prompt }) => prompt)).toEqual(['Add a boat', 'Use blue'])
  expect(result.current.queue).toEqual([])
})

it('keeps a failed request ahead of follow-ups until retry or removal', async () => {
  const { result, world, turns, first } = await withQueue()
  await act(async () => {
    await result.current.submit('Name it', world)
    await result.current.submit('Remove me', world)
    first.resolve({ ok: false, error: 'No update' })
  })
  expect(turns).toHaveLength(1)
  expect(result.current.queue[0].error).toBe('No update')
  act(() => {
    result.current.removeQueued(result.current.queue[2].id)
    result.current.retryQueued(result.current.queue[0].id)
  })
  await waitFor(() => expect(result.current.log).toHaveLength(2))
  expect(turns.map(({ prompt }) => prompt)).toEqual([
    'Add a boat',
    'Add a boat',
    'Name it',
  ])
})

it('uses image references for a single design turn only', async () => {
  const calls: AgentRequest[] = []
  vi.stubGlobal('electron', {
    playgroundCodex: async (request: AgentRequest) => {
      if (request.type === 'status') {
        return { ok: true, type: 'status', signedIn: true }
      }
      if (request.type === 'world') {
        return { ok: true, type: 'world', revision: { version: 1 } }
      }
      if (request.type === 'chat') {
        return { ok: true, type: 'chat', chats: [] }
      }
      calls.push(request)
      return { ok: true, type: 'world', say: 'Done' }
    },
  })
  const world = {
    execute: vi.fn(),
    inspect: vi.fn(),
  }
  const { result } = renderHook(() => useKeeper(undefined, true))
  await waitFor(() => expect(result.current.connection).toBe('connected'))
  const references = ['data:image/png;base64,SGVsbG8=']
  await act(() => result.current.submit('Use these', world, references))
  await act(() => result.current.submit('Add a bow', world))
  expect(calls).toHaveLength(2)
  expect(calls[0]).toMatchObject({ type: 'design', references })
  expect(calls[1]).not.toHaveProperty('references')
  expect(calls[1]).toMatchObject({
    type: 'design',
    history: [{ prompt: 'Use these', reply: 'Done' }],
  })
  expect(JSON.stringify(calls[1])).not.toContain(references[0])
  expect(JSON.stringify(result.current.log)).not.toContain(references[0])
})

it('discards a late chat response after switching projects', async () => {
  let finish: () => void = () => {}
  const waiting = new Promise<void>((resolve) => {
    finish = resolve
  })
  vi.stubGlobal('electron', {
    playgroundCodex: async ({ request, projectRoot }: WrappedRequest) => {
      if (request.type === 'world') {
        return { ok: true, type: 'world', revision: { version: 1 } }
      }
      if (request.type === 'status') {
        return { ok: true, type: 'status', signedIn: true }
      }
      if (projectRoot === 'first') {
        await waiting
      }
      return {
        ok: true,
        type: 'chat',
        chats: [],
        conversation: {
          id: projectRoot,
          turns: [{ prompt: projectRoot, reply: 'Hi', includeInContext: true }],
        },
      }
    },
  })
  const { result, rerender } = renderHook(
    (projectRoot: string) =>
      useKeeper({ projectId: projectRoot, projectRoot, attach: vi.fn() }, true),
    { initialProps: 'first' }
  )
  expect(result.current.chatBusy).toBe(true)
  rerender('second')
  await waitFor(() => expect(result.current.chatId).toBe('second'))
  await act(async () => {
    finish()
    await waiting
  })
  expect(result.current.chatId).toBe('second')
  expect(result.current.log).toEqual([{ prompt: 'second', reply: 'Hi' }])
})

it('keeps approved KCL handoffs out of future model requests and saves their submitted status', async () => {
  const calls: AgentRequest[] = []
  const bridge = {
    projectId: 'one',
    attach: vi.fn(),
    requestKcl: vi.fn(async () => 'Sent to Zoo'),
  }
  vi.stubGlobal('electron', {
    playgroundCodex: async (request: AgentRequest) => {
      calls.push(request)
      if (request.type === 'world') {
        return { ok: true, type: 'world', revision: { version: 1 } }
      }
      if (request.type === 'status') {
        return { ok: true, type: 'status', signedIn: true }
      }
      if (request.type === 'chat') {
        return { ok: true, type: 'chat', chats: [] }
      }
      return { ok: true, type: 'world', cad: 'export' }
    },
  })
  const world = { execute: vi.fn(), inspect: vi.fn() }
  const { result } = renderHook(() => useKeeper(bridge, true))
  await waitFor(() => expect(result.current.connection).toBe('connected'))
  await act(() => result.current.submit('Export KCL', world))
  expect(result.current.review?.task).toBe('export')
  expect(bridge.requestKcl).not.toHaveBeenCalled()
  await act(() => result.current.approve())
  expect(bridge.requestKcl).toHaveBeenCalledWith('export', 'Export KCL')
  expect(calls.at(-1)).toMatchObject({
    type: 'chat',
    action: 'append',
    turn: {
      prompt: 'Export KCL',
      reply: 'Sent to Zoo',
      includeInContext: false,
    },
  })
  await act(() => result.current.submit('More', world))
  expect(calls.at(-1)).toMatchObject({ type: 'design', history: [] })
})

it('scopes every request to the active project and portal, restoring full logs but only recent model context', async () => {
  const bridge = {
    projectId: 'one',
    projectRoot: 'project-one',
    attach: vi.fn(),
  }
  const turns = Array.from({ length: 15 }, (_, i) => ({
    prompt: String(i),
    reply: 'Done',
    includeInContext: true,
  }))
  const recent = turns
    .slice(-12)
    .map(({ prompt, reply }) => ({ prompt, reply }))
  turns.push({ prompt: 'travel', reply: 'Home', includeInContext: false })
  const calls: WrappedRequest[] = []
  const viewport = draftViewport()
  const checked = Promise.withResolvers<undefined>()
  vi.stubGlobal('electron', {
    playgroundCodex: async (
      envelope: WrappedRequest,
      report: (update: AgentProgress) => void
    ) => {
      calls.push(envelope)
      const destination = envelope.request
      if (destination.type !== 'destination') {
        throw new Error('Missing destination')
      }
      const request = destination.request
      if (request.type === 'status') {
        return { ok: true, type: 'status', signedIn: true }
      }
      if (request.type === 'world') {
        return { ok: true, type: 'world', revision: { version: 1 } }
      }
      if (request.type === 'chat') {
        return {
          ok: true,
          type: 'chat',
          chats: [],
          conversation: { id: 'old', turns },
        }
      }
      if (request.type === 'design' && request.prompt === 'More') {
        report({
          id: request.id,
          status: 'Testing',
          stage: { token: 'forest-token', script: 'forest' },
        })
        await checked.promise
      }
      if (request.type === 'stageResult') {
        checked.resolve(undefined)
        return { ok: true, type: 'staged' }
      }
      return { ok: true, type: 'world', say: 'Done' }
    },
  })
  const world = { execute: vi.fn(), inspect: vi.fn() }
  const { result } = renderHook(() =>
    useKeeper(bridge, true, 'forest', undefined, undefined, () => viewport)
  )
  await waitFor(() => expect(result.current.connection).toBe('connected'))
  expect(result.current.log).toHaveLength(16)
  await act(() => result.current.submit('More', world))
  expect(calls.at(-3)?.request).toMatchObject({
    request: { type: 'design', history: recent, stage: true },
  })
  expect(calls.at(-2)?.request).toMatchObject({
    request: { type: 'stageResult', token: 'forest-token' },
  })
  expect(calls.at(-1)?.request).toMatchObject({
    request: {
      type: 'chat',
      action: 'append',
      chatId: 'old',
      turn: { prompt: 'More', includeInContext: true },
    },
  })
  act(() => result.current.newChat())
  expect(result.current.log).toEqual([])
  await act(() => result.current.submit('Fresh', world))
  expect(calls.at(-2)?.request).toMatchObject({
    request: { type: 'design', history: [] },
  })
  expect(result.current.chatId).not.toBe('old')
  await act(() => result.current.openChat('old'))
  expect(result.current.chatId).toBe('old')
  await act(() => result.current.archiveChat('old', true))
  expect(result.current.log).toEqual([])
  for (const envelope of calls) {
    expect(envelope).toMatchObject({
      type: 'project',
      projectRoot: bridge.projectRoot,
      request: { type: 'destination', path: ['forest'] },
    })
  }
})
