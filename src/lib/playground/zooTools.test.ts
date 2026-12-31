import { createZooTools } from '@src/lib/playground/zooTools'
import { expect, it, vi } from 'vitest'

const seed = Object.freeze({ 'game.ts': 'let speed = 2', 'old.ts': 'old' })
const proposal = { say: 'Added a boat.', summary: 'Add a boat', changes: {} }

function setup(files: Record<string, string> = seed) {
  const token = vi.fn(() => 'test-token')
  const report = vi.fn()
  const { commands, finish } = createZooTools(files, token, report)
  const send = vi.fn<(data: string) => void>()
  const ws = { readyState: WebSocket.OPEN, send } as unknown as WebSocket
  commands.advertise(ws)
  const catalog = JSON.parse(send.mock.calls[0][0])
  let id = 0
  function invoke(command: string, args: unknown = {}) {
    const { promise, resolve } =
      Promise.withResolvers<Record<string, unknown>>()
    send.mockImplementationOnce((data) => resolve(JSON.parse(data)))
    expect(
      commands.handleRequest(ws, {
        client_command_request: {
          request_id: String(++id),
          catalog_revision: 1,
          command_id: command,
          arguments: args,
        },
      })
    ).toBe(true)
    return promise
  }
  return { invoke, finish, catalog, token, report }
}

it('stages literal edits in a private draft and returns only the final differences', async () => {
  const { invoke, finish, catalog } = setup()
  expect(catalog.type).toBe('update_client_command_schema')
  expect(catalog.commands.map((item: { id: string }) => item.id)).toEqual([
    'play.list',
    'play.read',
    'play.replace',
    'play.create',
    'play.delete',
  ])
  const path = 'game.ts'
  expect(
    await invoke('play.replace', { path, before: '2', after: '$&' })
  ).toMatchObject({ status: 'succeeded' })
  expect(await invoke('play.read', JSON.stringify({ path }))).toMatchObject({
    result: { content: 'let speed = $&' },
  })
  await invoke('play.replace', { path, before: '$&', after: '3' })
  await invoke('play.create', {
    path: 'live/boat.ts',
    content: 'export function mount() {}',
  })
  await invoke('play.delete', { path: 'old.ts' })
  expect(await invoke('play.list')).toMatchObject({
    result: { paths: ['game.ts', 'live/boat.ts'] },
  })
  expect(finish('Speed up the boat.')).toEqual({
    say: 'Speed up the boat.',
    summary: 'Speed up the boat.',
    changes: {
      'game.ts': 'let speed = 3',
      'live/boat.ts': 'export function mount() {}',
      'old.ts': null,
    },
  })
  expect(await invoke('play.delete', { path: 'live/boat.ts' })).toMatchObject({
    status: 'rejected',
  })
  expect(seed['game.ts']).toBe('let speed = 2')
})

it('pages long files without splitting a Unicode character or returning hidden files', async () => {
  const path = 'game.ts'
  const start = 'x'.repeat(11999)
  const { invoke } = setup({
    [path]: start + '\u{1F6F6}end',
    'auth.json': 'hidden',
    'main.kcl': 'CAD',
  })
  expect(await invoke('play.list')).toMatchObject({ result: { paths: [path] } })
  expect(await invoke('play.read', { path })).toMatchObject({
    result: { content: start, next: 11999 },
  })
  expect(await invoke('play.read', { path, offset: 11999 })).toMatchObject({
    result: { content: '\u{1F6F6}end' },
  })
  for (const offset of [-1, 0.5, 12000, 90000]) {
    expect(await invoke('play.read', { path, offset })).toMatchObject({
      status: 'rejected',
    })
  }
})

it('never reads or stages private paths, CAD, or prototype keys', async () => {
  for (const path of [
    '../a.ts',
    '/a.ts',
    'd:\\a.ts',
    '.zoo/chat.md',
    'credentials.json',
    'main.KCL',
    'aux.js',
    '__proto__',
    'constructor/prototype/attack.ts',
  ]) {
    const { invoke, finish } = setup({ ...seed, [path]: 'hidden' })
    expect(await invoke('play.read', { path })).toMatchObject({
      status: 'rejected',
    })
    expect(
      await invoke('play.replace', { path, before: 'hidden', after: 'bad' })
    ).toMatchObject({ status: 'rejected' })
    expect(finish('Done.')).toBeInstanceOf(Error)
    expect(
      setup().finish(
        JSON.stringify({ ...proposal, changes: { [path]: 'bad' } })
      )
    ).toBeInstanceOf(Error)
  }
})

it('discards earlier edits after an invalid operation', async () => {
  const path = 'game.ts'
  for (const [command, args] of [
    ['play.delete', { path }],
    ['play.delete', { path: 'old.ts', extra: true }],
    ['play.create', { path, content: 'overwrite' }],
    ['play.create', { path: 'new.ts', content: 'x'.repeat(512 * 1024 + 1) }],
    ['play.replace', { path, before: 'e', after: 'a' }],
    ['play.replace', { path, before: '1', after: '2' }],
    ['play.replace', '{'],
    ['application.run', {}],
  ] as const) {
    const { invoke, finish } = setup()
    await invoke('play.create', { path: 'first.ts', content: 'partial' })
    expect(await invoke(command, args)).toMatchObject({ status: 'rejected' })
    expect(finish('Changes made.')).toBeInstanceOf(Error)
  }
})

it('rejects commands after an account change', async () => {
  const { token, invoke, report } = setup()
  token.mockReturnValue('different')
  expect(await invoke('play.read', { path: 'game.ts' })).toMatchObject({
    status: 'rejected',
  })
  expect(report).not.toHaveBeenCalled()
})

it('distinguishes plain chat, structured game replacements and reviewed CAD handoffs', () => {
  expect(setup().finish('Try the lake.')).toMatchObject({
    say: expect.stringContaining('No game changes were saved.'),
    changes: {},
  })
  const edit = { ...proposal, changes: { 'game.ts': 'draw()', 'old.ts': null } }
  expect(setup().finish('```json\n' + JSON.stringify(edit) + '\n```')).toEqual(
    edit
  )
  for (const action of [
    { command: 'follow' },
    { cad: 'generate' },
    { cad: 'import' },
    { cad: 'export' },
  ]) {
    const result = { ...proposal, ...action }
    expect(setup().finish(JSON.stringify(result))).toEqual(result)
  }
})

it('rejects malformed JSON, mixed actions and proposals that combine tools and file replacements', async () => {
  for (const invalid of [
    { changes: { 'old.ts': 5 } },
    { changes: { 'game.ts': null } },
    { changes: { 'missing.ts': null } },
    { changes: { 'dir/game.ts': 'a\0b' } },
    { changes: { 'old.ts': null }, cad: 'generate' },
    { command: 'stay', cad: 'generate' },
    { cad: 'run' },
    { unknown: 'x' },
  ]) {
    expect(
      setup().finish(JSON.stringify({ ...proposal, ...invalid }))
    ).toBeInstanceOf(Error)
  }
  expect(setup().finish('{"changes":')).toBeInstanceOf(Error)
  const { invoke, finish } = setup()
  await invoke('play.delete', { path: 'old.ts' })
  expect(
    finish(JSON.stringify({ ...proposal, changes: { 'game.ts': 'draw()' } }))
  ).toBeInstanceOf(Error)
})
