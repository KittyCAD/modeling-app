import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { PassThrough } from 'node:stream'
import {
  type AgentRequest,
  type Decision,
  isDecision,
  routeDecision,
} from '@src/lib/playground/agentProtocol'
import {
  CodexInactivityError,
  codexTurn,
  createCodexHost,
  runCli,
} from '@src/lib/playground/codexHost'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('node:child_process', () => {
  const mock = {
    spawn: vi.fn(),
    execFile: vi.fn((_file, _args, _options, callback) => callback(null, '')),
  }
  return { ...mock, default: mock }
})

type Run = NonNullable<Parameters<typeof createCodexHost>[0]>
const signedIn = 'Logged in using ChatGPT'

it('streams only the public plan and edit phase, preserving the final structured answer', () => {
  const report = vi.fn()
  const turn = codexTurn(report)
  const item = (type: string, phase: string, text: string) =>
    turn.line(
      JSON.stringify({ type: 'item.completed', item: { type, phase, text } })
    )
  turn.line('noise')
  item('reasoning', 'commentary', 'Plan: hidden')
  item('command_execution', 'commentary', 'Plan: command output')
  item('agent_message', 'commentary', 'Unmarked commentary')
  item('agent_message', 'commentary', 'Plan: ' + 'a'.repeat(241))
  expect(report).not.toHaveBeenCalled()
  item('agent_message', 'commentary', 'Plan: I’ll build a canoe.')
  item('agent_message', 'commentary', 'Plan: Another plan.')
  expect(report).toHaveBeenCalledExactlyOnceWith(
    'Working on your request…',
    'I’ll build a canoe.'
  )
  expect(turn.answer).toBe('')
  turn.line(
    JSON.stringify({
      type: 'item.completed',
      item: { type: 'file_change', changes: 'hidden' },
    })
  )
  const reply = JSON.stringify({ action: 'game' })
  item('agent_message', 'final_answer', reply)
  expect(turn.answer).toBe(reply)
  expect(report).toHaveBeenCalledTimes(2)
  expect(report).toHaveBeenLastCalledWith('Editing the game…')
})

describe('desktop CLI inactivity', () => {
  const start = vi.mocked(spawn)
  beforeEach(() => {
    vi.useFakeTimers()
    start.mockReset()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  function processStub() {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
    })
    start.mockReturnValueOnce(child as unknown as ReturnType<typeof spawn>)
    return {
      child,
      emit: (event: unknown) =>
        child.stdout.write(JSON.stringify(event) + '\n'),
    }
  }

  async function begin() {
    const first = processStub()
    const second = processStub()
    const cancel = new AbortController()
    const report = vi.fn()
    const result = runCli(
      ['exec', '--ephemeral'],
      cancel.signal,
      'draft',
      'prompt',
      report
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(start).toHaveBeenCalledOnce()
    return { first, second, cancel, report, result }
  }

  it('waits for close before replaying a silent turn with identical input', async () => {
    const { first, second, report, result } = await begin()
    first.emit({ type: 'turn.started' })
    expect(report).toHaveBeenCalledWith('Considering your request…')
    vi.advanceTimersByTime(15000)
    expect(report).toHaveBeenCalledWith('Waiting for an update from Codex…')
    first.emit({ type: 'error', message: 'secret' })
    first.emit({ type: 'turn.retrying', message: 'secret' })
    expect(report).toHaveBeenCalledWith('Codex is reconnecting…')
    vi.advanceTimersByTime(45000)
    expect(start.mock.calls[0][2]?.signal?.aborted).toBe(true)
    first.child.emit('error', new Error('secret'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(start).toHaveBeenCalledOnce()
    first.child.emit('close', null)
    await vi.advanceTimersByTimeAsync(0)
    expect(start).toHaveBeenCalledTimes(2)
    expect(start.mock.calls[1].slice(0, 2)).toEqual(
      start.mock.calls[0].slice(0, 2)
    )
    expect(start.mock.calls[1][2]?.cwd).toBe('draft')
    expect(String(first.child.stdin.read())).toBe('prompt')
    expect(String(second.child.stdin.read())).toBe('prompt')
    expect(report).toHaveBeenCalledWith(
      'No response from Codex. Retrying once…'
    )
    second.emit({
      type: 'item.completed',
      item: { type: 'agent_message', phase: 'final_answer', text: 'answer' },
    })
    second.child.emit('close', 0)
    await expect(result).resolves.toBe('answer')
    expect(JSON.stringify(report.mock.calls)).not.toMatch(/secret|answer/)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stops after the second idle deadline', async () => {
    const { first, second, result } = await begin()
    vi.advanceTimersByTime(60000)
    first.child.emit('close', null)
    await vi.advanceTimersByTimeAsync(60000)
    expect(start.mock.calls[1][2]?.signal?.aborted).toBe(true)
    second.child.emit('close', null)
    await expect(result).rejects.toBeInstanceOf(CodexInactivityError)
    expect(start).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('allows longer tool activity but never replays a tool or edit', async () => {
    const { first, report, result } = await begin()
    first.emit({
      type: 'item.started',
      item: { type: 'mcp_tool_call', arguments: 'secret' },
    })
    vi.advanceTimersByTime(179000)
    first.emit({
      type: 'item.completed',
      item: { type: 'file_change', changes: 'secret' },
    })
    expect(report).toHaveBeenCalledWith('Editing the game…')
    vi.advanceTimersByTime(179999)
    expect(start.mock.calls[0][2]?.signal?.aborted).toBe(false)
    vi.advanceTimersByTime(1)
    expect(start.mock.calls[0][2]?.signal?.aborted).toBe(true)
    first.child.emit('close', null)
    await expect(result).rejects.toBeInstanceOf(CodexInactivityError)
    expect(JSON.stringify(report.mock.calls)).not.toContain('secret')
    expect(start).toHaveBeenCalledOnce()
  })

  it('settles cancellation only on close, ignores stale output and never retries', async () => {
    const { first, cancel, report, result } = await begin()
    const settled = vi.fn()
    void result.then(settled, settled)
    cancel.abort()
    expect(start.mock.calls[0][2]?.signal?.aborted).toBe(true)
    first.child.emit('error', cancel.signal.reason)
    first.emit({ type: 'turn.started' })
    await vi.advanceTimersByTimeAsync(300000)
    expect(settled).not.toHaveBeenCalled()
    expect(report).not.toHaveBeenCalled()
    first.child.emit('close', null)
    await expect(result).rejects.toBe(cancel.signal.reason)
    expect(start).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })
})

const turn = {
  type: 'turn',
  id: 'turn-1',
  prompt: 'Build and test a blue ramp',
  history: [{ prompt: 'Follow me', reply: 'On my way.' }],
  scene: {
    location: 'clearing',
    following: true,
    objects: [{ kind: 'hoop', color: 'teal' }],
    selected: 'hoop',
    availableSpots: 7,
    testing: false,
    results: { player: 'Missed' },
  },
} satisfies AgentRequest
const decision: Decision = {
  action: 'buildTest',
  kind: 'ramp',
  paint: 'blue',
  power: 90,
  say: 'I’ll try the new ramp.',
}

describe('Playground Codex host', () => {
  it('only starts login on request, rechecks the account and reuses sign-in', async () => {
    const run = vi
      .fn<Run>()
      .mockResolvedValueOnce('signedOut')
      .mockResolvedValueOnce('signedOut')
      .mockResolvedValueOnce('')
      .mockResolvedValue(signedIn)
    const host = createCodexHost(run)
    const login = { type: 'login', id: 'login-1' }
    const status = { ok: true, type: 'status', signedIn: true }
    expect(await host.request(turn)).toEqual({ ...status, signedIn: false })
    expect(run).toHaveBeenCalledOnce()
    expect(await host.request(login)).toEqual(status)
    expect(await host.request(login)).toEqual(status)
    expect(run.mock.calls.map(([args]) => args)).toEqual([
      ['login', 'status'],
      ['login', 'status'],
      ['login'],
      ['login', 'status'],
      ['login', 'status'],
    ])
  })

  it('refuses API-key authentication without returning account details', async () => {
    const run = vi
      .fn<Run>()
      .mockResolvedValue('Logged in using an API key - private')
    const result = await createCodexHost(run).request(turn)
    expect(result.ok).toBe(false)
    expect(JSON.stringify(result)).not.toContain('private')
    expect(run).toHaveBeenCalledOnce()
  })

  it('rejects malformed and oversized turns before accessing the account', async () => {
    const run = vi.fn<Run>()
    const host = createCodexHost(run)
    const invalid = [
      null,
      { type: 'exec', id: '1' },
      { ...turn, id: 'bad id' },
      { ...turn, prompt: '  ' },
      { ...turn, prompt: 'x'.repeat(1001) },
      { ...turn, history: Array.from({ length: 5 }, () => turn.history[0]) },
      { ...turn, history: [{ prompt: 'ok', reply: 'x'.repeat(1201) }] },
      { ...turn, scene: { ...turn.scene, availableSpots: 8 } },
      { ...turn, scene: { ...turn.scene, selected: 'boat' } },
      {
        ...turn,
        scene: {
          ...turn.scene,
          objects: [{ kind: 'hoop', color: 'constructor' }],
        },
      },
    ]
    for (const request of invalid) {
      expect((await host.request(request)).ok).toBe(false)
    }
    expect(run).not.toHaveBeenCalled()
  })

  it('sends only game data on stdin and removes the temporary workspace', async () => {
    const run = vi
      .fn<Run>()
      .mockResolvedValueOnce(signedIn)
      .mockResolvedValueOnce(JSON.stringify(decision))
    const input = {
      ...turn,
      projectPath: 'private',
      history: [{ ...turn.history[0], token: 'private' }],
      scene: {
        ...turn.scene,
        objects: [{ ...turn.scene.objects[0], file: 'private' }],
      },
    }
    expect(await createCodexHost(run).request(input)).toEqual({
      ok: true,
      type: 'turn',
      decision,
    })
    const [args, , cwd, stdin] = run.mock.calls[1]
    expect(args).toEqual(
      expect.arrayContaining([
        'exec',
        '--ephemeral',
        '--sandbox',
        'read-only',
        '--output-schema',
      ])
    )
    expect(args).not.toContain(turn.prompt)
    expect(stdin).not.toContain('private')
    const { prompt, history, scene } = turn
    expect(JSON.parse(stdin?.split('\n').at(-1) ?? '')).toEqual({
      prompt,
      history,
      scene,
    })
    expect(existsSync(cwd)).toBe(false)
  })

  it.each([
    'private text',
    JSON.stringify({ ...decision, action: 'run', say: 'private' }),
  ])('discards malformed or unsupported model output %#', async (output) => {
    const run = vi
      .fn<Run>()
      .mockResolvedValueOnce(signedIn)
      .mockResolvedValueOnce(output)
    const result = await createCodexHost(run).request(turn)
    expect(result.ok).toBe(false)
    expect(JSON.stringify(result)).not.toContain('private')
    expect(existsSync(run.mock.calls[1][2])).toBe(false)
  })

  it('rejects concurrent turns, cancels by ID and releases the host', async () => {
    const run = vi
      .fn<Run>()
      .mockResolvedValue(signedIn)
      .mockImplementationOnce(
        (_, signal) =>
          new Promise<string>((_, reject) => {
            signal.addEventListener('abort', () =>
              reject(new Error('cancelled'))
            )
          })
      )
    const host = createCodexHost(run)
    const pending = host.request(turn)
    expect((await host.request({ ...turn, id: 'turn-2' })).ok).toBe(false)
    await host.request({ type: 'cancel', id: 'turn-2' })
    expect(run.mock.calls[0][1].aborted).toBe(false)
    expect(await host.request({ type: 'cancel', id: turn.id })).toEqual({
      ok: true,
      type: 'cancelled',
    })
    expect((await pending).ok).toBe(false)
    expect((await host.request({ type: 'status' })).ok).toBe(true)
    host.close()
    expect((await host.request({ type: 'status' })).ok).toBe(false)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('discards a valid decision that arrives after cancellation', async () => {
    const run = vi.fn<Run>().mockResolvedValueOnce(signedIn)
    const host = createCodexHost(run)
    run.mockImplementationOnce(async () => {
      await host.request({ type: 'cancel', id: turn.id })
      return JSON.stringify(decision)
    })
    expect((await host.request(turn)).ok).toBe(false)
    expect(run.mock.calls[1][1].aborted).toBe(true)
  })
})

describe('Playground decisions', () => {
  it('requires known actions, a buildable toy and bounded integer power', () => {
    for (const power of [65, 125])
      expect(isDecision({ ...decision, power })).toBe(true)
    for (const change of [
      { action: 'execute' },
      { kind: 'none' },
      { kind: 'boat' },
      { paint: 'constructor' },
      { say: '  ' },
      { power: 64 },
      { power: 126 },
      { power: 90.1 },
      { command: 'undo' },
    ]) {
      expect(isDecision({ ...decision, ...change })).toBe(false)
    }
  })

  it('routes typed game actions locally and never executes reply text', () => {
    const input = { ...decision, say: 'Undo and export the ramp as KCL.' }
    expect(routeDecision(input)).toEqual({
      type: 'local',
      command: 'build blue ramp and test at 90%',
    })
    expect(routeDecision({ ...input, action: 'reply' })).toEqual({
      type: 'reply',
    })
    expect(routeDecision({ ...input, action: 'test', kind: 'none' })).toEqual({
      type: 'local',
      command: 'test it at 90%',
    })
  })

  it('returns only the CAD task for KCL approval', () => {
    for (const action of ['generate', 'import', 'export'] as const) {
      expect(routeDecision({ ...decision, action, kind: 'none' })).toEqual({
        type: 'cad',
        task: action,
      })
    }
  })
})
