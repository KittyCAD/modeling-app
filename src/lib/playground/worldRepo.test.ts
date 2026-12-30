import { execFileSync } from 'node:child_process'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  isWorldPath,
  openWorldRepo,
  WorldConflictError,
} from '@src/lib/playground/worldRepo'
import { expect, it, onTestFinished } from 'vitest'

const seed = {
  'game.ts': '\uFEFF// Pinewater 🦊\r\n',
  'scenes/lake shore.json': '{}\n',
  'scenes/props/empty.txt': '',
}

async function temporaryRoot() {
  const folder = await mkdtemp(join(tmpdir(), 'Zoo Playground test-'))
  onTestFinished(() =>
    rm(folder, { recursive: true, force: true, maxRetries: 3 })
  )
  return folder
}

function git(root: string, args: string[], input = '') {
  return execFileSync(
    'git',
    [
      `--git-dir=${root}`,
      '-c',
      'user.name=Playground',
      '-c',
      'user.email=playground@localhost',
      '-c',
      'core.hooksPath=/dev/null',
      ...args,
    ],
    {
      input,
      encoding: 'utf8',
      windowsHide: true,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
      },
    }
  ).trim()
}

it('keeps exact text across launches, skips identical edits and restores by adding a commit', async () => {
  const root = await temporaryRoot()
  const repo = await openWorldRepo(root, seed)
  const initial = await repo.head()
  expect(initial).toEqual({ version: 1, summary: 'Initial world', files: seed })
  const files = { 'game.ts': '// new scene', 'props/boat.ts': '// ⛵' }
  const title = '--message="Add boat" & more'
  const edited = await repo.commit(files, title, 1)
  expect(edited).toEqual({ version: 2, summary: title, files })
  const reopened = await openWorldRepo(root, { 'other.ts': 'ignored' })
  expect(await reopened.head()).toEqual(edited)
  expect(
    await reopened.commit(
      Object.fromEntries(Object.entries(files).reverse()),
      'No change',
      2
    )
  ).toEqual(edited)
  expect(await repo.rollback(1, 2)).toEqual({
    version: 3,
    summary: 'Restore v1',
    files: seed,
  })
  expect(await reopened.history()).toEqual([
    { version: 3, summary: 'Restore v1' },
    { version: 2, summary: title },
    { version: 1, summary: 'Initial world' },
  ])
  expect((await repo.rollback(2, 3)).files).toEqual(files)
  expect(await reopened.head()).toEqual({
    version: 4,
    summary: 'Restore v2',
    files,
  })
  expect(git(root, ['rev-parse', '--is-bare-repository'])).toBe('true')
  expect(git(root, ['rev-list', '--count', 'main'])).toBe('4')
  expect(git(root, ['rev-parse', 'main^{tree}'])).toBe(
    git(root, ['rev-parse', 'main~2^{tree}'])
  )
  expect(
    (await readdir(root)).filter(
      (name) => name === 'index' || name.startsWith('stage-')
    )
  ).toEqual([])
}, 20_000)

it('reuses validated blobs without aliasing caller data or carrying deleted entries forward', async () => {
  const root = await temporaryRoot()
  const original = { 'game.ts': 'import "./trees"', 'trees.ts': '// old' }
  const repo = await openWorldRepo(root, original)
  const initial = await repo.head()
  initial.files['game.ts'] = 'tampered'
  expect((await repo.head()).files).toEqual(original)

  const files = { ...original, 'trees.ts': '\uFEFF// 🌳\r\n' }
  const edit = await repo.commit(files, 'Move trees', 1)
  edit.files['trees.ts'] = 'not saved'
  const reopened = await openWorldRepo(root, {})
  expect((await reopened.head()).files).toEqual(files)
  files['trees.ts'] = 'also not saved'
  expect(await repo.head()).toEqual(await reopened.head())

  // A removal can have zero new blobs. Exercise both directions across the
  // boundary between a flat tree and a tree with subdirectories.
  const one = { 'game.ts': original['game.ts'] }
  await repo.commit(one, 'Remove trees', 2)
  expect((await reopened.head()).files).toEqual(one)
  const nested = { ...one, 'forest/trees.ts': '' }
  await repo.commit(nested, 'Add forest', 3)
  expect((await reopened.head()).files).toEqual(nested)
  await repo.commit({}, 'Clear', 4)
  expect((await reopened.head()).files).toEqual({})
}, 20_000)

it('pairs history with a snapshot even when another window saves a change', async () => {
  const root = await temporaryRoot()
  const left = await openWorldRepo(root, seed)
  const right = await openWorldRepo(root, {})
  const first = await left.head()
  const edit = await left.commit({ ...seed, 'game.ts': 'v2' }, 'New', 1)
  const restore = await right.rollback(1, 2)
  expect(await left.history(first)).toEqual([
    { version: 1, summary: 'Initial world' },
  ])
  const log = await left.history(edit)
  expect(log).toHaveLength(2)
  log[0].summary = 'edited by caller'
  expect((await left.history(edit))[0]).toEqual({ version: 2, summary: 'New' })
  expect(await left.history()).toEqual(await right.history(restore))
  expect(await left.head()).toEqual(restore)
}, 20_000)

it('publishes a single seed and rejects conflicting saves across independent writers', async () => {
  const root = join(await temporaryRoot(), 'new', 'world.git')
  const [left, right] = await Promise.all([
    openWorldRepo(root, seed),
    openWorldRepo(root, seed),
  ])
  const writes = await Promise.allSettled([
    left.commit({ 'game.ts': 'left' }, 'Left', 1),
    right.commit({ 'game.ts': 'right' }, 'Right', 1),
  ])
  const latest = await right.head()
  expect(latest.version).toBe(2)
  expect(writes).toEqual(
    expect.arrayContaining([
      { status: 'fulfilled', value: latest },
      { status: 'rejected', reason: expect.any(WorldConflictError) },
    ])
  )
  await expect(
    left.commit(latest.files, 'Stale no-op', 1)
  ).rejects.toBeInstanceOf(WorldConflictError)
  await expect(right.rollback(1, 1)).rejects.toBeInstanceOf(WorldConflictError)
  await expect(right.rollback(99, 2)).rejects.toThrow('Unknown world version')
  expect(await left.head()).toEqual(latest)
}, 20_000)

it('refuses non-world directories, unsafe paths, conflicting names and binary data', async () => {
  const root = await temporaryRoot()
  await writeFile(join(root, 'untouched'), 'existing')
  await expect(openWorldRepo(root, seed)).rejects.toThrow('dedicated')
  expect(await readdir(root)).toEqual(['untouched'])
  const repo = await openWorldRepo(join(root, 'world'), {})
  expect(isWorldPath('scenes/water-01/props.json')).toBe(true)
  for (const name of [
    '',
    '/outside',
    '../escape',
    'lib/../file',
    'a//file',
    'a\\b',
    'C:/bad',
    'AUX.txt',
    '.git/config',
    'foo/.GiT/ref',
    'trail.',
    'a\0b',
    'lib/\nfile',
    '__proto__',
  ]) {
    expect(isWorldPath(name)).toBe(false)
    await expect(
      repo.commit({ [name]: 'invalid' }, 'Unsafe', 1)
    ).rejects.toThrow()
  }
  await expect(
    repo.commit({ a: 'file', 'a/b': 'conflict' }, 'Unsafe', 1)
  ).rejects.toThrow()
  await expect(
    repo.commit({ A: 'first', a: 'second' }, 'Unsafe', 1)
  ).rejects.toThrow()
  await expect(repo.commit({ a: '\0' }, 'Binary', 1)).rejects.toThrow()
  expect((await repo.head()).files).toEqual({})
}, 20_000)

it('refuses nonregular entries even in a tree changed outside the app', async () => {
  const root = await temporaryRoot()
  const repo = await openWorldRepo(root, seed)
  const blob = git(root, ['hash-object', '-w', '--stdin'], '../other')
  const tree = git(root, ['mktree'], `120000 blob ${blob}\tlink\n`)
  const commit = git(root, ['commit-tree', tree, '-p', 'main'], 'Linked\n')
  git(root, ['update-ref', 'refs/heads/main', commit])
  await expect(repo.head()).rejects.toThrow('regular world files')
  await expect(repo.rollback(2, 2)).rejects.toThrow('regular world files')
  expect((await repo.history())[0].version).toBe(2)
}, 20_000)
