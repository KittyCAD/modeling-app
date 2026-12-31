import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import type {
  AgentProgress,
  AgentResponse,
  StudioRequest,
} from '@src/lib/playground/agentProtocol'
import { CodexInactivityError, type Run } from '@src/lib/playground/codexHost'
import { openWorldRepo } from '@src/lib/playground/worldRepo'
import { createStudioHost } from '@src/lib/playground/worldStudio'
import { expect, it, onTestFinished, vi } from 'vitest'

const seed = {
  'game.ts': 'globalThis.objects = []',
  'interface.css': '.hud { color: white }',
  'README.md': 'Lake house',
}
const boat = {
  'game.ts':
    "import { boat } from './objects/boat'; globalThis.objects = [boat]",
  'objects/boat.ts': "export const boat: { name: string } = { name: 'Canoe' }",
}
const design = {
  type: 'design',
  id: 'boat-1',
  version: 1,
  context: 'Looking toward the dock',
  history: [{ prompt: 'What should we try?', reply: 'A boat.' }],
  prompt: 'Build me a canoe',
} satisfies StudioRequest
const result = {
  action: 'game',
  say: 'The canoe is ready.',
  summary: 'Build a canoe',
  command: '',
  target: 0,
}
const apply = {
  type: 'apply',
  id: 'hosted-boat',
  version: 1,
  changes: { ...boat, 'README.md': null },
  summary: result.summary,
  say: result.say,
} satisfies StudioRequest

function revision(response: AgentResponse) {
  if (!response.ok || response.type !== 'world' || !response.revision) {
    throw new Error(`Expected a revision, got ${JSON.stringify(response)}`)
  }
  return response.revision
}

async function setup(initial: Record<string, string> = seed) {
  const root = await mkdtemp(join(tmpdir(), 'Zoo Studio test-'))
  const edit = vi.fn<Run>()
  const run = vi.fn<Run>(async (args, signal, cwd, stdin, report) => {
    if (args[0] === 'login' && args[1] === 'status') {
      return 'Logged in using ChatGPT'
    }
    return edit(args, signal, cwd, stdin, report)
  })
  const host = createStudioHost(root, initial, run)
  onTestFinished(async () => {
    host.close()
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  })
  return { root, host, edit, run }
}

it('reads the current Play source and publishes a hosted edit without starting Codex', async () => {
  const { host, run, root } = await setup()
  const source = { type: 'source', version: 1 }
  expect(await host.request(source)).toEqual({
    ok: true,
    type: 'source',
    files: seed,
  })
  const saved = await host.request(apply)
  expect(saved).toMatchObject({ ok: true, say: result.say })
  expect(revision(saved)).toMatchObject({
    version: 2,
    summary: result.summary,
    script: expect.stringContaining('Canoe'),
  })
  for (const stale of [source, apply]) {
    expect(await host.request(stale)).toMatchObject({
      ok: false,
      error: expect.stringContaining('Reload'),
    })
  }
  const files = { ...boat, 'interface.css': seed['interface.css'] }
  expect(await host.request({ ...source, version: 2 })).toEqual({
    ok: true,
    type: 'source',
    files,
  })
  expect(await (await openWorldRepo(root, {})).head()).toMatchObject({
    version: 2,
    files,
  })
  expect(run).not.toHaveBeenCalled()
}, 20_000)

it('checks a new portal as an independent project before saving the hosted edit', async () => {
  const { host } = await setup()
  const changes = {
    'portals.json': '{"t04":{"destination":"welding"}}',
    'portals/welding/game.ts': "import './torch'",
    'torch.ts': 'globalThis.torch = true',
  }
  const attempt = await host.request({ ...apply, changes })
  expect(attempt).toMatchObject({
    ok: false,
    error: expect.stringContaining('portals/welding/game.ts'),
  })
  expect(await host.request({ type: 'source', version: 1 })).toMatchObject({
    files: seed,
  })
  const saved = await host.request({
    ...apply,
    changes: {
      ...changes,
      'portals/welding/torch.ts': 'globalThis.flame = true',
    },
  })
  expect(revision(saved).version).toBe(2)
  expect(revision(saved).script).not.toContain('globalThis.flame')
}, 20_000)

it('keeps unsupported source out of hosted requests', async () => {
  const { host } = await setup({ ...seed, 'secrets.json': 'private' })
  const response = await host.request({ type: 'source', version: 1 })
  expect(response.ok).toBe(false)
  expect(JSON.stringify(response)).not.toContain('private')
})

it('rejects invalid hosted changes before running them or writing the game', async () => {
  const { root, run } = await setup()
  const preview = vi.fn(async () => [])
  const studio = createStudioHost(root, seed, run, preview)
  onTestFinished(() => studio.close())
  for (const changes of [
    [],
    { 'game.ts': false },
    { 'game.ts': null },
    { 'game.ts': 'const bad =' },
    { 'private/.env': null },
    { '../game.ts': '' },
    { 'credentials.json': '{}' },
    { 'GAME.ts': 'collision' },
    { 'README.md/more.ts': '' },
    { 'Dir/a.md': '', 'dir/b.md': '' },
    { 'notes.md': '\0' },
    { 'notes.md': 'x'.repeat(5 * 1024 * 1024) },
  ]) {
    expect((await studio.request({ ...apply, changes })).ok).toBe(false)
  }
  expect(preview).not.toHaveBeenCalled()
  expect(run).not.toHaveBeenCalled()
  expect(await (await openWorldRepo(root, {})).head()).toMatchObject({
    version: 1,
    files: seed,
  })
}, 20_000)

it('discards a hosted edit on startup failure, cancellation or conflicting save without retrying', async () => {
  const { root, run } = await setup()
  const preview = vi.fn(async () => [])
  const studio = createStudioHost(root, seed, run, preview)
  onTestFinished(() => studio.close())
  const other = await openWorldRepo(root, seed)
  for (const action of ['failure', 'cancel', 'conflict', 'success']) {
    const ready = Promise.withResolvers<NonNullable<AgentProgress['stage']>>()
    const version = (await other.head()).version
    const pending = studio.request(
      { ...apply, stage: true, version },
      (update) => {
        if (update.stage) ready.resolve(update.stage)
      }
    )
    const { token, script } = await ready.promise
    if (action === 'cancel') {
      await studio.request({ type: 'cancel', id: apply.id })
    }
    if (action === 'conflict') {
      await other.commit(
        { ...seed, 'README.md': 'Updated' },
        'Other window',
        version
      )
    }
    await studio.request({
      type: 'stageResult',
      id: apply.id,
      token,
      error: action === 'failure' ? 'No camera' : '',
    })
    const response = await pending
    if (action === 'success') {
      expect(revision(response)).toMatchObject({ version: version + 1, script })
    } else {
      expect(response.ok).toBe(false)
      expect((await other.head()).files['game.ts']).toBe(seed['game.ts'])
    }
  }
  expect(preview).not.toHaveBeenCalled()
  expect(run).not.toHaveBeenCalled()
}, 20_000)

it('steers one unpublished draft, waits for the old writer and publishes only the corrected edit', async () => {
  const { host, edit, root } = await setup()
  const started = Promise.withResolvers<AbortSignal>()
  const stopped = Promise.withResolvers<undefined>()
  const steer = { type: 'steer', id: design.id, prompt: 'Make it blue' }
  const progress = vi.fn()
  let late: Promise<AgentResponse> | undefined
  edit
    .mockImplementationOnce(async (_, signal, cwd, __, report) => {
      await writeFile(join(cwd, 'game.ts'), 'globalThis.boat = "red"')
      report?.('Editing…', 'Making a red canoe.')
      started.resolve(signal)
      await stopped.promise
      report?.('Obsolete progress')
      return JSON.stringify(result)
    })
    .mockImplementationOnce(async (_, signal, cwd, stdin, report) => {
      expect(signal.aborted).toBe(false)
      expect(cwd).toBe(edit.mock.calls[0][2])
      expect(await readFile(join(cwd, 'game.ts'), 'utf8')).toContain('red')
      expect(JSON.parse(stdin?.split('\n').at(-1) ?? '')).toMatchObject({
        request: design.prompt + '\n\nMake it blue\n\nAdd a sail',
        history: design.history,
      })
      report?.('Editing…', 'Making a blue sailboat.')
      await writeFile(join(cwd, 'game.ts'), 'globalThis.boat = "blue sailboat"')
      return JSON.stringify({ ...result, summary: 'Add a blue sailboat' })
    })
  expect((await host.request(steer)).ok).toBe(false)
  const pending = host.request(design, (event) => {
    progress(event)
    if (event.status === 'Saving the revision…') late = host.request(steer)
  })
  const first = await started.promise
  try {
    for (const invalid of [
      { id: 'other' },
      { prompt: ' ' },
      { prompt: 'x'.repeat(4000) },
    ]) {
      expect((await host.request({ ...steer, ...invalid })).ok).toBe(false)
    }
    expect(first.aborted).toBe(false)
    for (const prompt of [steer.prompt, 'Add a sail']) {
      expect(await host.request({ ...steer, prompt })).toEqual({
        ok: true,
        type: 'steered',
      })
    }
    expect(first.aborted).toBe(true)
    expect(edit).toHaveBeenCalledOnce()
  } finally {
    stopped.resolve(undefined)
  }
  expect(revision(await pending)).toMatchObject({
    version: 2,
    summary: 'Add a blue sailboat',
  })
  expect(await late).toMatchObject({ ok: false })
  expect(edit).toHaveBeenCalledTimes(2)
  expect(progress).toHaveBeenCalledWith(expect.objectContaining({ plan: '' }))
  expect(progress).not.toHaveBeenCalledWith(
    expect.objectContaining({ status: 'Obsolete progress' })
  )
  expect(progress).toHaveBeenLastCalledWith(
    expect.objectContaining({ plan: 'Making a blue sailboat.' })
  )
  const committed = await (await openWorldRepo(root, {})).head()
  expect(committed.files['game.ts']).toContain('blue sailboat')
}, 20_000)

it('retests a draft steered after the CLI finished but before startup checks finished', async () => {
  const { root, run, edit } = await setup()
  const preview = vi.fn(async () => [] as string[])
  const studio = createStudioHost(root, seed, run, preview)
  onTestFinished(() => studio.close())
  preview.mockImplementationOnce(async () => {
    expect(
      await studio.request({
        type: 'steer',
        id: design.id,
        prompt: 'Use cedar',
      })
    ).toEqual({ ok: true, type: 'steered' })
    return []
  })
  edit
    .mockImplementationOnce(async (_, __, cwd) => {
      await writeFile(join(cwd, 'game.ts'), 'globalThis.boat = "pine"')
      return JSON.stringify(result)
    })
    .mockImplementationOnce(async (_, __, cwd, stdin) => {
      expect(await readFile(join(cwd, 'game.ts'), 'utf8')).toContain('pine')
      expect(stdin).toContain('Use cedar')
      await writeFile(join(cwd, 'game.ts'), 'globalThis.boat = "cedar"')
      return JSON.stringify(result)
    })
  const v = revision(await studio.request(design))
  expect(v.version).toBe(2)
  expect(v.script).toContain('cedar')
  expect(preview).toHaveBeenCalledTimes(2)
}, 20_000)

async function stagedTurn() {
  const { root, run, edit } = await setup()
  const preview = vi.fn(async () => [] as string[])
  const studio = createStudioHost(root, seed, run, preview)
  onTestFinished(() => studio.close())
  edit.mockImplementation(async (_, __, cwd, ___, report) => {
    report?.('Editing…', 'I’ll build a canoe.')
    await writeFile(
      join(cwd, 'game.ts'),
      `globalThis.boat = ${String(edit.mock.calls.length)}`
    )
    return JSON.stringify(result)
  })
  type Stage = AgentProgress & { stage: NonNullable<AgentProgress['stage']> }
  const first = Promise.withResolvers<Stage>()
  const second = Promise.withResolvers<Stage>()
  let initial = true
  const pending = studio.request({ ...design, stage: true }, (event) => {
    if (event.stage) {
      const next = initial ? first : second
      initial = false
      next.resolve({ ...event, stage: event.stage })
    }
  })
  const update = await first.promise
  const reply = {
    type: 'stageResult',
    id: update.id,
    token: update.stage.token,
  }
  return {
    root,
    studio,
    edit,
    preview,
    pending,
    update,
    reply,
    next: second.promise,
  }
}

it('requires the matching viewport startup result before committing the exact staged script', async () => {
  const { root, studio, pending, preview, update, reply } = await stagedTurn()
  expect(update).toMatchObject({
    id: design.id,
    status: 'Testing game startup…',
    plan: 'I’ll build a canoe.',
    stage: { script: expect.stringContaining('boat') },
  })
  for (const invalid of [
    { id: 'other' },
    { token: 'unknown' },
    { error: false },
  ]) {
    expect((await studio.request({ ...reply, ...invalid })).ok).toBe(false)
  }
  expect((await (await openWorldRepo(root, {})).head()).version).toBe(1)
  const accepted = studio.request({ ...reply, error: '' })
  expect((await studio.request(reply)).ok).toBe(false)
  expect(await accepted).toEqual({ ok: true, type: 'staged' })
  expect(revision(await pending)).toMatchObject({
    version: 2,
    script: update.stage.script,
  })
  expect(preview).not.toHaveBeenCalled()
}, 20_000)

it.each(['steer', 'repair'])(
  'replaces the pending viewport startup check on %s and ignores an obsolete result',
  async (action) => {
    const { studio, edit, pending, preview, update, reply, next } =
      await stagedTurn()
    if (action === 'steer') {
      expect(
        await studio.request({
          type: 'steer',
          id: design.id,
          prompt: 'Use cedar',
        })
      ).toEqual({ ok: true, type: 'steered' })
    } else {
      expect(
        await studio.request({
          ...reply,
          error: `No camera${'.'.repeat(500)}ignored`,
        })
      ).toEqual({ ok: true, type: 'staged' })
    }
    const replacement = (await next).stage
    expect(replacement.token).not.toBe(reply.token)
    expect(replacement.script).not.toBe(update.stage.script)
    expect(edit.mock.calls[1][3]).toContain(
      action === 'steer' ? 'Use cedar' : 'No camera'
    )
    expect(edit.mock.calls[1][3]).not.toContain('ignored')
    expect((await studio.request(reply)).ok).toBe(false)
    expect(
      (await studio.request({ ...reply, token: replacement.token })).ok
    ).toBe(true)
    expect(revision(await pending)).toMatchObject({
      version: 2,
      script: replacement.script,
    })
    expect(preview).not.toHaveBeenCalled()
  },
  20_000
)

it('keeps both failed viewport startup attempts out of history', async () => {
  const { studio, pending, preview, reply, edit, next, root } =
    await stagedTurn()
  const failure = { ...reply, error: 'No camera' }
  expect((await studio.request(failure)).ok).toBe(true)
  const { token } = (await next).stage
  expect((await studio.request({ ...failure, token })).ok).toBe(true)
  expect(await pending).toMatchObject({
    ok: false,
    error: expect.stringContaining('v1'),
  })
  expect(edit).toHaveBeenCalledTimes(2)
  expect(preview).not.toHaveBeenCalled()
  expect((await (await openWorldRepo(root, {})).head()).version).toBe(1)
}, 20_000)

it('keeps the exact draft through long or repeated hidden periods and publishes once', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const { studio, edit, reply, root, pending, update, preview } =
    await stagedTurn()
  const visible = (sequence: number, visible: boolean) =>
    studio.request({ ...reply, type: 'stageVisibility', visible, sequence })
  // The renderer can receive the initial IPC after the old one-minute limit.
  vi.advanceTimersByTime(65_000)
  expect((await visible(0, false)).ok).toBe(true)
  vi.advanceTimersByTime(60 * 60_000)
  expect((await visible(1, true)).ok).toBe(true)
  vi.advanceTimersByTime(10_000)
  expect((await visible(3, false)).ok).toBe(true)
  await visible(2, true)
  vi.advanceTimersByTime(60 * 60_000)
  expect((await visible(4, true)).ok).toBe(true)
  vi.advanceTimersByTime(34_000)
  vi.useRealTimers()
  const repo = await openWorldRepo(root, {})
  expect((await repo.head()).version).toBe(1)
  expect(await studio.request(reply)).toEqual({ ok: true, type: 'staged' })
  expect((await studio.request(reply)).ok).toBe(false)
  expect(revision(await pending)).toMatchObject({
    version: 2,
    script: update.stage.script,
  })
  expect((await repo.head()).version).toBe(2)
  expect(edit).toHaveBeenCalledOnce()
  expect(preview).not.toHaveBeenCalled()
}, 20_000)

it.each(['cancel', 'close', 'timeout'])(
  'discards staged drafts on %s without trying another renderer or publishing',
  async (action) => {
    if (action === 'timeout') {
      vi.useFakeTimers({
        toFake: ['setTimeout', 'clearTimeout', 'performance'],
      })
      onTestFinished(() => {
        vi.useRealTimers()
      })
    }
    const { root, studio, pending, preview, reply, edit } = await stagedTurn()
    const visibility = {
      ...reply,
      type: 'stageVisibility',
      sequence: 0,
      visible: false,
    }
    expect((await studio.request(visibility)).ok).toBe(true)
    if (action === 'timeout') {
      await studio.request({ ...visibility, sequence: 1, visible: true })
      vi.advanceTimersByTime(10_000)
      await studio.request({ ...visibility, sequence: 2 })
      vi.advanceTimersByTime(90_000)
      await studio.request({ ...visibility, sequence: 3, visible: true })
      // Stale or malformed messages must not be able to stall a live draft.
      for (const invalid of [
        { token: 'old' },
        { id: 'other' },
        { visible: 0 },
        { sequence: -1 },
      ]) {
        expect(
          (await studio.request({ ...visibility, sequence: 4, ...invalid })).ok
        ).toBe(false)
      }
      vi.advanceTimersByTime(50_000)
      vi.useRealTimers()
    } else if (action === 'close') {
      studio.close()
    } else {
      await studio.request({ type: 'cancel', id: design.id })
    }
    expect((await studio.request(visibility)).ok).toBe(false)
    expect((await studio.request(reply)).ok).toBe(false)
    expect((await pending).ok).toBe(false)
    expect(edit).toHaveBeenCalledOnce()
    expect(preview).not.toHaveBeenCalled()
    expect((await (await openWorldRepo(root, {})).head()).version).toBe(1)
  },
  20_000
)

it('cancelling a redirected turn stops the replacement writer and discards all drafts', async () => {
  const { host, edit } = await setup()
  const steer = { type: 'steer', id: design.id, prompt: 'Make it blue' }
  const redirect = Promise.withResolvers<undefined>()
  edit
    .mockImplementationOnce(async (_, signal, cwd) => {
      await writeFile(join(cwd, 'game.ts'), 'globalThis.boat = "red"')
      await host.request(steer)
      signal.throwIfAborted()
      return JSON.stringify(result)
    })
    .mockImplementationOnce(async (_, signal) => {
      redirect.resolve(undefined)
      await new Promise((resolve) =>
        signal.addEventListener('abort', resolve, { once: true })
      )
      return JSON.stringify(result)
    })
  const pending = host.request(design)
  await redirect.promise
  expect(await host.request({ type: 'cancel', id: design.id })).toEqual({
    ok: true,
    type: 'cancelled',
  })
  expect((await host.request(steer)).ok).toBe(false)
  expect((await pending).ok).toBe(false)
  expect(revision(await host.request({ type: 'world' })).version).toBe(1)
}, 20_000)

it('reports inactivity without exposing other CLI error details', async () => {
  const { host, edit } = await setup()
  const timeout = new CodexInactivityError()
  edit
    .mockRejectedValueOnce(timeout)
    .mockRejectedValueOnce(new Error('private details'))
  expect(await host.request(design)).toEqual({
    ok: false,
    error: timeout.message,
  })
  expect(await host.request(design)).toMatchObject({
    ok: false,
    error: expect.not.stringContaining('private details'),
  })
  expect(revision(await host.request({ type: 'world' })).version).toBe(1)
}, 20_000)

it('lets Zookeeper correct a rejected proposal once before publishing', async () => {
  const { host, edit } = await setup({
    'game.ts': 'globalThis.score=require("./score.json")',
    'score.json': '25',
  })
  const batch = (before: number) =>
    JSON.stringify({
      ...result,
      action: 'edit',
      command: JSON.stringify([
        { file: 'score.json', path: [], before, after: 50 },
      ]),
    })
  edit.mockResolvedValueOnce(batch(12)).mockResolvedValueOnce(batch(25))
  const fixed = revision(await host.request(design))
  expect(fixed.version).toBe(2)
  expect(fixed.patch?.json).toEqual({ 'score.json': 50 })
  expect(edit).toHaveBeenCalledTimes(2)
  expect(edit.mock.calls[1][3]).toContain('rejectedEdit')
}, 20_000)

it('commits one verified data batch on a cold host, with matching patches and rollback', async () => {
  const rules = { rounds: [{ duration: 90 }, { duration: 60 }] }
  const colors = ['red', 'amber']
  const { host, edit, root } = await setup({
    'game.ts':
      'globalThis.rules=require("./race/rules.json"); globalThis.colors=require("./lights.json")',
    'race/rules.json': JSON.stringify(rules),
    'lights.json': JSON.stringify(colors),
  })
  const command = JSON.stringify([
    {
      file: 'race/rules.json',
      path: ['rounds', 1, 'duration'],
      before: 60,
      after: 45,
    },
    { file: 'lights.json', path: [1], before: 'amber', after: 'green' },
  ])
  const batch = JSON.stringify({ ...result, action: 'edit', command })
  edit.mockResolvedValue(batch)
  const moved = revision(await host.request(design))
  const expected = { rounds: [{ duration: 90 }, { duration: 45 }] }
  expect(moved.patch).toEqual({
    base: 1,
    json: { 'race/rules.json': expected, 'lights.json': ['red', 'green'] },
  })
  const scene = {}
  runInNewContext(moved.script, scene)
  expect(scene).toMatchObject({ rules: expected, colors: ['red', 'green'] })
  // A stale proposal cannot overwrite a newer value.
  expect(await host.request({ ...design, version: 2 })).toMatchObject({
    ok: false,
  })
  expect(edit).toHaveBeenCalledTimes(3)
  expect((await (await openWorldRepo(root, {})).head()).version).toBe(2)
  const undo = revision(
    await host.request({ type: 'restore', id: 'undo', version: 2, target: 1 })
  )
  expect(undo.patch).toEqual({
    base: 2,
    json: { 'race/rules.json': rules, 'lights.json': colors },
  })
  edit.mockImplementationOnce(async (_, __, cwd) => {
    await writeFile(join(cwd, 'game.ts'), 'globalThis.mixed=true')
    return batch
  })
  expect(await host.request({ ...design, version: 3 })).toMatchObject({
    ok: false,
  })
  expect(edit).toHaveBeenCalledTimes(4)
  expect((await (await openWorldRepo(root, {})).head()).version).toBe(3)
  edit.mockImplementationOnce(async (_, __, cwd) => {
    await writeFile(join(cwd, 'race/rules.json'), JSON.stringify(expected))
    await writeFile(
      join(cwd, 'game.ts'),
      'globalThis.layout=require("./race/rules.json")'
    )
    return JSON.stringify(result)
  })
  const mixed = revision(await host.request({ ...design, version: 3 }))
  expect(mixed.patch).toBeUndefined()
}, 30000)

it('lets a new game replace the original controls, with no legacy hooks or renderer', async () => {
  const { root, host, edit, run } = await setup({
    'game.ts': 'function openScene() {}\nopenScene()',
    'workbench.ts': '// old game',
    'world.ts': '// old game',
  })
  const original = revision(await host.request({ type: 'world' }))
  expect(original.tools?.objects).toBe(true)
  const tools = {
    controls: ['Press J to orbit.'],
    travel: [{ id: 'mars', label: 'Mars' }],
  }
  edit.mockImplementationOnce(async (_, __, cwd) => {
    await writeFile(join(cwd, 'game.ts'), 'window.playground.ready()')
    await writeFile(join(cwd, 'play.json'), JSON.stringify(tools))
    return JSON.stringify({ ...result, summary: 'New orbit game' })
  })
  const game = revision(await host.request(design))
  expect(game.tools).toEqual(tools)
  const ready = vi.fn()
  runInNewContext(
    game.script,
    { window: { playground: { ready } } },
    { timeout: 1000 }
  )
  expect(ready).toHaveBeenCalledOnce()
  const reopened = createStudioHost(root, seed, run)
  expect(revision(await reopened.request({ type: 'world' })).tools).toEqual(
    tools
  )
  const restored = revision(
    await reopened.request({
      type: 'restore',
      id: 'revert-game',
      version: 2,
      target: 1,
    })
  )
  expect(restored.tools).toEqual(original.tools)
  reopened.close()
}, 30000)

it('publishes a new game module and a UI-only change, reopens them, and restores from chat and history', async () => {
  const { root, host, edit, run } = await setup()
  const initial = revision(await host.request({ type: 'world' }))
  expect(initial.version).toBe(1)
  expect(run).not.toHaveBeenCalled()

  const hud = '.hud { color: gold }'
  edit
    .mockImplementationOnce(async (_, __, cwd) => {
      await mkdir(join(cwd, 'objects'))
      for (const [file, source] of Object.entries(boat)) {
        await writeFile(join(cwd, file), source)
      }
      return JSON.stringify(result)
    })
    .mockImplementationOnce(async (_, __, cwd) => {
      await writeFile(join(cwd, 'interface.css'), hud)
      return JSON.stringify({ ...result, summary: 'Gold scoreboard' })
    })
  const built = revision(await host.request(design))
  expect(built).toMatchObject({
    version: 2,
    summary: 'Build a canoe',
    style: seed['interface.css'],
  })
  const scene = {}
  runInNewContext(built.script, scene, {
    contextCodeGeneration: { strings: false, wasm: false },
    timeout: 1000,
  })
  expect(scene).toEqual({ objects: [{ name: 'Canoe' }] })
  const [args, , cwd, stdin] = edit.mock.calls[0]
  expect(args[0]).toBe('exec')
  expect(args[args.indexOf('--model') + 1]).toBe('gpt-6.3-astra')
  expect(args).toContain('model_reasoning_effort="medium"')
  expect(args[args.indexOf('--sandbox') + 1]).toBe('workspace-write')
  expect(args).toContain('approval_policy="never"')
  expect(args).not.toContain(design.prompt)
  expect(JSON.parse(stdin?.split('\n').at(-1) ?? '')).toMatchObject({
    revisions: initial.history,
    view: design.context,
    history: design.history,
    request: design.prompt,
  })
  expect(cwd).not.toBe(root)
  expect(existsSync(cwd)).toBe(false)
  const styled = revision(
    await host.request({
      ...design,
      id: 'hud',
      version: 2,
      prompt: 'Make the scoreboard gold',
    })
  )
  expect(styled).toMatchObject({ version: 3, style: hud, script: built.script })
  const repo = await openWorldRepo(root, {})
  expect((await repo.head()).files).toEqual({
    ...seed,
    ...boat,
    'interface.css': hud,
  })
  host.close()
  const reopened = createStudioHost(root, { 'game.ts': '// unused seed' }, run)
  onTestFinished(() => reopened.close())
  expect(revision(await reopened.request({ type: 'world' }))).toEqual(styled)

  run.mockClear()
  const text = revision(
    await reopened.request({
      ...design,
      version: 3,
      prompt: 'Please roll back to version 2!',
    })
  )
  expect(text).toMatchObject({
    version: 4,
    style: built.style,
    script: built.script,
  })
  const ui = revision(
    await reopened.request({
      type: 'restore',
      id: 'restore',
      version: 4,
      target: 1,
    })
  )
  expect(ui).toMatchObject({
    version: 5,
    style: initial.style,
    script: initial.script,
  })
  expect((await repo.head()).files).toEqual(seed)
  const undo = revision(
    await reopened.request({
      ...design,
      version: 5,
      prompt: 'Undo the last change',
    })
  )
  expect(undo.history).toEqual([
    { version: 6, summary: 'Restore v4' },
    { version: 5, summary: 'Restore v1' },
    { version: 4, summary: 'Restore v2' },
    { version: 3, summary: 'Gold scoreboard' },
    { version: 2, summary: 'Build a canoe' },
    ...initial.history,
  ])
  expect(undo.script).toBe(built.script)
  expect(run).not.toHaveBeenCalled()
}, 30_000)

it('keeps chat replies, commands, compilation failures and broken agent replies out of history', async () => {
  const { host, edit, run } = await setup()
  const initial = await host.request({ type: 'world' })
  run.mockResolvedValueOnce('signedOut')
  expect(await host.request(design)).toEqual({
    ok: true,
    type: 'status',
    signedIn: false,
  })
  expect(edit).not.toHaveBeenCalled()
  edit
    .mockResolvedValueOnce(
      JSON.stringify({ ...result, say: 'How about fishing?' })
    )
    .mockResolvedValueOnce(
      JSON.stringify({ ...result, say: 'Ready!', command: 'follow' })
    )
    .mockImplementationOnce(async (_, __, cwd) => {
      await writeFile(join(cwd, 'game.ts'), 'const difficulty = ;')
      return JSON.stringify(result)
    })
    .mockResolvedValueOnce('private diagnostics')
    .mockResolvedValueOnce('{}')
    .mockRejectedValueOnce(new Error('private diagnostics'))
  const reply = await host.request({
    ...design,
    prompt: 'Any ideas for this lake?',
  })
  expect(reply).toMatchObject({
    ok: true,
    type: 'world',
    say: 'How about fishing?',
  })
  expect(reply).not.toHaveProperty('revision')
  expect(await host.request(design)).toEqual({
    ok: true,
    type: 'world',
    say: 'Ready!',
    command: 'follow',
  })
  expect(await host.request(design)).toEqual({
    ok: false,
    error: expect.stringMatching(/v1.*compile.*game\.ts/),
  })
  for (let i = 0; i < 3; i++) {
    const failed = await host.request(design)
    expect(failed.ok).toBe(false)
    expect(JSON.stringify(failed)).not.toContain('private diagnostics')
  }
  expect(await host.request({ type: 'world' })).toEqual(initial)
}, 20_000)

it('routes KCL requests without publishing incidental changes from those drafts', async () => {
  const { host, edit, root } = await setup()
  for (const action of ['generate', 'import', 'export']) {
    edit.mockImplementationOnce(async (_, __, cwd) => {
      await writeFile(join(cwd, 'game.ts'), 'globalThis.changed = true')
      return JSON.stringify({ ...result, action, say: 'Open Zoo.' })
    })
    expect(
      await host.request({ ...design, prompt: `${action} a KCL model` })
    ).toEqual({
      ok: true,
      type: 'world',
      cad: action,
      say: 'Open Zoo.',
    })
  }
  const repo = await openWorldRepo(root, {})
  expect(await repo.head()).toMatchObject({ version: 1, files: seed })
}, 20_000)

it('rejects concurrent edits and drops late writes after cancellation or closing the studio', async () => {
  const { host, edit, root } = await setup()
  const initial = await host.request({ type: 'world' })
  for (const action of ['cancel', 'close']) {
    const started = Promise.withResolvers<AbortSignal>()
    const finish = Promise.withResolvers<undefined>()
    edit.mockImplementationOnce(async (_, signal, cwd) => {
      await writeFile(join(cwd, 'game.ts'), 'globalThis.late = true')
      started.resolve(signal)
      await finish.promise
      return JSON.stringify(result)
    })
    const pending = host.request(design)
    const signal = await started.promise
    try {
      expect((await host.request({ ...design, id: 'other' })).ok).toBe(false)
      await host.request({ type: 'cancel', id: 'other' })
      expect(signal.aborted).toBe(false)
      if (action === 'cancel') {
        expect(await host.request({ type: 'cancel', id: design.id })).toEqual({
          ok: true,
          type: 'cancelled',
        })
      } else {
        host.close()
      }
      expect(signal.aborted).toBe(true)
    } finally {
      finish.resolve(undefined)
    }
    expect((await pending).ok).toBe(false)
    if (action === 'cancel') {
      expect(await host.request({ type: 'world' })).toEqual(initial)
    }
  }
  expect((await host.request({ type: 'world' })).ok).toBe(false)
  expect(edit).toHaveBeenCalledTimes(2)
  const repo = await openWorldRepo(root, {})
  expect(await repo.head()).toMatchObject({ version: 1, files: seed })
}, 20_000)

it('preserves another window’s commit when an older edit finishes and refreshes stale requests', async () => {
  const { host, edit, root, run } = await setup()
  const other = createStudioHost(root, seed, run)
  onTestFinished(() => other.close())
  edit
    .mockImplementationOnce(async (_, __, cwd) => {
      await writeFile(join(cwd, 'game.ts'), 'globalThis.lost = true')
      await other.request({ ...design, id: 'second' })
      return JSON.stringify(result)
    })
    .mockImplementationOnce(async (_, __, cwd) => {
      await writeFile(join(cwd, 'game.ts'), 'globalThis.won = true')
      return JSON.stringify({ ...result, summary: 'Second window' })
    })
  expect(await host.request(design)).toMatchObject({
    ok: false,
    error: expect.stringMatching(/v1.*v2/),
  })
  run.mockClear()
  const latest = revision(await host.request(design))
  expect(latest).toMatchObject({
    version: 2,
    summary: 'Second window',
    script: expect.stringContaining('won'),
  })
  expect(
    (await host.request({ type: 'restore', version: 2, id: 'bad', target: 2 }))
      .ok
  ).toBe(false)
  expect(
    (await host.request({ ...design, version: 2, context: 'a'.repeat(12001) }))
      .ok
  ).toBe(false)
  expect(run).not.toHaveBeenCalled()
}, 20_000)

it('gives the agent private reference files and actual draft feedback before committing a single final edit', async () => {
  const { root, run, edit } = await setup()
  const image =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const preview = vi.fn(async (_script: string) => [image])
  const studio = createStudioHost(root, seed, run, preview)
  onTestFinished(() => studio.close())
  const paths: string[] = []
  edit.mockImplementation(async (args, _, cwd, prompt) => {
    const images = args.flatMap((a, i) =>
      a === '--image' ? [args[i + 1]] : []
    )
    expect(images).toHaveLength(edit.mock.calls.length)
    for (const path of images) {
      expect(path.startsWith(cwd)).toBe(false)
      expect((await readFile(path)).toString('base64')).toBe(
        image.split(',')[1]
      )
      paths.push(path)
    }
    expect(existsSync(join(cwd, '.studio', 'rig.md'))).toBe(true)
    if (images.length === 1) {
      await writeFile(join(cwd, 'keeper.ts'), 'export const outfit="coat"')
      await writeFile(
        join(cwd, 'game.ts'),
        "import {outfit} from './keeper'; globalThis.look=outfit"
      )
    } else {
      expect(prompt).toContain('Draft views')
      expect(await readFile(join(cwd, 'keeper.ts'), 'utf8')).toContain('coat')
      await writeFile(join(cwd, 'keeper.ts'), 'export const outfit="jacket"')
    }
    return JSON.stringify({ ...result, summary: 'Tailor jacket' })
  })
  const sharedKeeper = { hairStyle: 'bob', hairColor: '#3377d6' } as const
  const v = revision(
    await studio.request({ ...design, references: [image], sharedKeeper })
  )
  expect(v.version).toBe(2)
  expect(v.script).toContain('jacket')
  expect(preview).toHaveBeenCalledTimes(2)
  expect(preview.mock.calls[0][0]).toContain('coat')
  expect(preview).toHaveBeenNthCalledWith(
    1,
    expect.any(String),
    expect.anything(),
    'preview',
    sharedKeeper
  )
  expect(preview).toHaveBeenLastCalledWith(v.script, expect.anything(), 'boot')
  expect(paths.some((file) => existsSync(file))).toBe(false)
  const snapshot = await (await openWorldRepo(root, {})).head()
  expect(Object.keys(snapshot.files).sort()).toEqual([
    'README.md',
    'game.ts',
    'interface.css',
    'keeper.ts',
  ])
  expect(JSON.stringify(snapshot.files)).not.toContain(image)
}, 20_000)

it('rejects attachment paths, malformed bytes and too many images before calling Codex', async () => {
  const { host, run } = await setup()
  for (const references of [
    ['file:///private.png'],
    ['data:image/jpeg;base64,abcd'],
    ['https://example.org/image'],
    ['data:image/png;base64,' + 'A'.repeat(5_000_000)],
    Array(7).fill('data:image/png;base64,iVBORw0KGgo='),
  ]) {
    expect((await host.request({ ...design, references })).ok).toBe(false)
  }
  expect(run).not.toHaveBeenCalled()
})

it('returns a compiler failure to the agent for repair without running an invalid draft', async () => {
  const { root, run, edit } = await setup()
  const preview = vi.fn(async () => [])
  const studio = createStudioHost(root, seed, run, preview)
  onTestFinished(() => studio.close())
  edit
    .mockImplementationOnce(async (_, __, cwd) => {
      await writeFile(join(cwd, 'game.ts'), 'const bad =')
      return JSON.stringify({ ...result, action: 'preview' })
    })
    .mockImplementationOnce(async (_, __, cwd, prompt) => {
      expect(prompt).toContain('Draft compilation failed')
      await writeFile(join(cwd, 'game.ts'), 'globalThis.repaired = true')
      return JSON.stringify(result)
    })
  // A client without a progress channel still gets a real boot check.
  const { script } = revision(await studio.request({ ...design, stage: true }))
  expect(script).toContain('repaired')
  expect(preview).toHaveBeenCalledExactlyOnceWith(
    script,
    expect.anything(),
    'boot'
  )
}, 20_000)

it('skips startup checks for chat, live edits and unchanged bundles', async () => {
  const { root, run, edit } = await setup()
  const preview = vi.fn(async () => [])
  const studio = createStudioHost(root, seed, run, preview)
  onTestFinished(() => studio.close())
  edit
    .mockResolvedValueOnce(JSON.stringify(result))
    .mockImplementationOnce(async (_, __, cwd) => {
      await mkdir(join(cwd, 'live'))
      await writeFile(join(cwd, 'live/hud.ts'), 'export const score = 1')
      return JSON.stringify(result)
    })
    .mockImplementationOnce(async (_, __, cwd) => {
      await writeFile(join(cwd, 'interface.css'), 'body { color: red }')
      return JSON.stringify(result)
    })
  expect(await studio.request(design)).toMatchObject({
    ok: true,
    say: result.say,
  })
  expect(revision(await studio.request(design)).patch?.layers).toContain(
    'score'
  )
  expect(
    revision(await studio.request({ ...design, version: 2 })).version
  ).toBe(3)
  expect(preview).not.toHaveBeenCalled()
}, 20_000)

it('reuses an exact preview that successfully started without staging it again', async () => {
  const { root, run, edit } = await setup()
  const preview = vi.fn(async () => ['data:image/png;base64,iVBORw0KGgo='])
  const studio = createStudioHost(root, seed, run, preview)
  onTestFinished(() => studio.close())
  edit
    .mockImplementationOnce(async (_, __, cwd) => {
      await writeFile(join(cwd, 'game.ts'), 'globalThis.score = 1')
      return JSON.stringify({ ...result, action: 'preview' })
    })
    .mockResolvedValueOnce(JSON.stringify(result))
  const progress = vi.fn()
  const { script } = revision(
    await studio.request({ ...design, stage: true }, progress)
  )
  expect(progress).not.toHaveBeenCalledWith(
    expect.objectContaining({ stage: expect.anything() })
  )
  expect(preview).toHaveBeenCalledExactlyOnceWith(
    script,
    expect.anything(),
    'preview',
    undefined
  )
}, 20_000)

it.each([true, false])(
  'keeps failed boots out of Git and retries once (repair succeeds = %s)',
  async (fixed) => {
    const { root, run, edit } = await setup()
    const preview = vi
      .fn(async () => [])
      .mockRejectedValueOnce(new Error('Camera failed'))
    if (!fixed) preview.mockRejectedValueOnce(new Error('Still broken'))
    const studio = createStudioHost(root, seed, run, preview)
    onTestFinished(() => studio.close())
    edit
      .mockImplementationOnce(async (_, __, cwd) => {
        await writeFile(join(cwd, 'game.ts'), 'globalThis.camera = null')
        return JSON.stringify(result)
      })
      .mockImplementationOnce(async (_, __, cwd, prompt) => {
        expect(prompt).toContain('Camera failed')
        expect(await readFile(join(cwd, 'game.ts'), 'utf8')).toContain('null')
        await writeFile(join(cwd, 'game.ts'), 'globalThis.camera = 1')
        return JSON.stringify(result)
      })
    const progress = vi.fn()
    const response = await studio.request(design, progress)
    expect(progress).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'Fixing a startup error…' })
    )
    expect(edit).toHaveBeenCalledTimes(2)
    expect(preview).toHaveBeenCalledTimes(2)
    expect(response.ok).toBe(fixed)
    const head = await (await openWorldRepo(root, {})).head()
    expect(head.version).toBe(fixed ? 2 : 1)
    expect(head.files['game.ts']).toBe(
      fixed ? 'globalThis.camera = 1' : seed['game.ts']
    )
  },
  20_000
)
