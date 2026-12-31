import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentResponse } from '@src/lib/playground/agentProtocol'
import {
  createProjectStudio,
  installExample,
  standaloneProject,
} from '@src/lib/playground/projectWorld'
import { openWorldRepo } from '@src/lib/playground/worldRepo'
import { openWorldSource } from '@src/lib/playground/worldSource'
import { expect, it, onTestFinished, vi } from 'vitest'

const seed = {
  'game.ts': 'globalThis.lake=true',
  'portals/moonvale/game.ts': 'globalThis.moon=true',
  'portals/moonvale/track.json': '[]',
}
const world = { type: 'world' }
const probe = { type: 'hasWorld' }
const missing = { ok: true, type: 'hasWorld', exists: false }
const present = { ok: true, type: 'hasWorld', exists: true }
const moon = (request: unknown = world) => ({
  type: 'destination',
  path: ['moonvale'],
  request,
})
const storage = (project: string) => join(project, '.zoo', 'playground')
const repo = (project: string) => join(storage(project), 'world.git')
const child = (project: string) => join(project, 'projects', 'moonvale')
const revision = (answer: AgentResponse) => {
  if (!answer.ok || answer.type !== 'world' || !answer.revision) {
    throw Error('Missing world')
  }
  return answer.revision
}
async function temporaryProject() {
  const project = await mkdtemp(join(tmpdir(), 'Play test-'))
  onTestFinished(() =>
    rm(project, { recursive: true, force: true, maxRetries: 3 })
  )
  return project
}

it('leaves CAD projects untouched and skips the starter when probing absent or linked worlds', async () => {
  const project = await temporaryProject()
  await writeFile(join(project, 'main.kcl'), 'cad')
  const readSeed = vi.fn(() => seed)
  const studio = createProjectStudio(project, readSeed)
  onTestFinished(() => studio.close())
  expect(await studio.request(probe)).toEqual(missing)
  expect(await studio.request(moon(probe))).toMatchObject({ ok: false })
  expect(await readdir(project)).toEqual(['main.kcl'])
  const outside = await temporaryProject()
  await openWorldRepo(repo(outside), seed)
  await symlink(join(outside, '.zoo'), join(project, '.zoo'), 'junction')
  expect(await studio.request(probe)).toEqual(missing)
  expect(readSeed).not.toHaveBeenCalled()
}, 15000)

it('does not initialize or repair an incomplete Play repository while probing', async () => {
  const project = await temporaryProject()
  const readSeed = vi.fn(() => seed)
  const studio = createProjectStudio(project, readSeed)
  onTestFinished(() => studio.close())
  await mkdir(repo(project), { recursive: true })
  expect(await studio.request(probe)).toEqual(missing)
  expect(await readdir(repo(project))).toEqual([])
  await openWorldRepo(repo(project), seed)
  const ref = join(repo(project), 'refs', 'heads', 'main')
  await rename(ref, join(project, 'original'))
  const before = await readdir(project, { recursive: true })
  expect(await studio.request(probe)).toMatchObject({ ok: false })
  expect(await readdir(project, { recursive: true })).toEqual(before)
  expect(readSeed).not.toHaveBeenCalled()
}, 15000)

it('recognizes an untouched starter while preserving games and history that return to the starter', async () => {
  const project = await temporaryProject()
  const blank = { 'game.ts': 'globalThis.blank=true', 'README.md': 'Café' }
  const history = await openWorldRepo(repo(project), blank)
  const studio = createProjectStudio(project, blank)
  onTestFinished(() => studio.close())
  expect(await studio.request(probe)).toEqual(missing)
  expect(await history.history()).toHaveLength(1)
  await history.commit(
    { ...blank, 'game.ts': 'globalThis.blank=false' },
    'Edit',
    1
  )
  expect(await studio.request(probe)).toEqual(present)
  await history.commit(blank, 'Restore', 2)
  expect(await studio.request(probe)).toEqual(present)
  expect(await history.history()).toHaveLength(3)
}, 15000)

it('installs independent editable examples without opening or overwriting an existing project', async () => {
  const project = await temporaryProject()
  const examples = {
    directory: join(project, 'Zoo'),
    file: join(project, 'examples.json'),
    thumbnailToPng: vi.fn(() => Buffer.from('png')),
  }
  const existing = join(examples.directory, 'Warehouse 01')
  await mkdir(existing, { recursive: true })
  await writeFile(join(existing, 'main.kcl'), 'original')
  const files = { 'main.kcl': 'hall', 'projects/m01/main.kcl': 'bay' }
  await writeFile(
    examples.file,
    JSON.stringify({
      warehouse: { game: seed, files, thumbnail: 'jpeg' },
      pinewater: { game: seed, files: {} },
    })
  )
  const result = await installExample(examples, 'warehouse', () => true)
  const path = join(examples.directory, 'Warehouse 01 (2)')
  expect(result).toEqual({ ok: true, type: 'example', path })
  expect(await readFile(join(path, '.zoo', 'thumbnail.png'), 'utf8')).toBe(
    'png'
  )
  expect(await readFile(join(existing, 'main.kcl'), 'utf8')).toBe('original')
  expect(await readFile(join(path, 'projects/m01/main.kcl'), 'utf8')).toBe(
    'bay'
  )
  expect(existsSync(repo(project))).toBe(false)
  expect(existsSync(repo(path))).toBe(false)
  expect(await readFile(join(path, 'play', 'game.ts'), 'utf8')).toBe(
    seed['game.ts']
  )
  const lake = await installExample(examples, 'pinewater', () => true)
  const lakePath = join(examples.directory, 'Pinewater Lake')
  expect(lake).toEqual({ ok: true, type: 'example', path: lakePath })
  expect(existsSync(join(lakePath, '.zoo', 'thumbnail.png'))).toBe(false)
  expect(examples.thumbnailToPng).toHaveBeenCalledExactlyOnceWith('jpeg')
  const readSeed = vi.fn(() => ({
    'game.ts': 'globalThis.blank=true',
  }))
  const opened = createProjectStudio(lakePath, readSeed)
  onTestFinished(() => opened.close())
  expect(await opened.request(probe)).toEqual(present)
  const game = revision(await opened.request(world))
  expect(readSeed).not.toHaveBeenCalled()
  expect(game.version).toBe(1)
  expect(game.script).toContain('globalThis.lake')
  const request = { type: 'createExample', example: 'warehouse' }
  expect(await opened.request(request)).toMatchObject({ ok: false })
  expect(revision(await opened.request(moon())).script).toContain(
    'globalThis.moon'
  )
  expect(await opened.request(moon(request))).toMatchObject({ ok: false })
}, 30000)

it('rejects a bundled example with unsafe CAD paths', async () => {
  const project = await temporaryProject()
  const examples = {
    directory: join(project, 'Zoo'),
    file: join(project, 'examples.json'),
  }
  await writeFile(
    examples.file,
    JSON.stringify({
      warehouse: { game: seed, files: { '../other.kcl': 'invalid' } },
    })
  )
  expect(await installExample(examples, 'warehouse', () => true)).toMatchObject(
    { ok: false }
  )
  expect(existsSync(examples.directory)).toBe(false)
})

it('round trips external edits, saves and restores without overwriting stale files', async () => {
  const project = await temporaryProject()
  const play = join(project, 'play')
  const game = join(play, 'game.ts')
  const files = await openWorldSource(repo(project), seed, play)
  await writeFile(game, 'edited')
  await writeFile(join(play, '.local'), 'mine')
  await expect(files.commit(seed, 'Stale', 1)).rejects.toThrow('World changed')
  expect((await files.head()).version).toBe(2)
  expect(await readFile(game, 'utf8')).toBe('edited')
  const changed = { 'game.ts': 'new', 'assets/sign.svg': '<svg/>' }
  await files.commit(changed, 'Add sign', 2)
  expect(await readFile(join(play, 'assets/sign.svg'), 'utf8')).toBe('<svg/>')
  expect(existsSync(join(play, 'portals/moonvale/game.ts'))).toBe(false)
  await files.rollback(1, 3)
  expect(await readFile(game, 'utf8')).toBe(seed['game.ts'])
  expect(await readFile(join(play, '.local'), 'utf8')).toBe('mine')
  expect(existsSync(join(play, 'assets/sign.svg'))).toBe(false)
  expect((await files.head()).version).toBe(4)
  const legacy = await openWorldRepo(repo(project), {})
  await legacy.commit(changed, 'Older player', 4)
  await writeFile(game, 'local edit')
  await expect(files.head()).rejects.toThrow('Play files changed')
  expect((await files.head()).files['game.ts']).toBe('local edit')
  expect((await legacy.head(5)).files).toEqual(changed)
}, 30000)

it('preserves case-only file renames on save and restore', async () => {
  const project = await temporaryProject()
  const play = join(project, 'play')
  const original = { 'game.ts': 'import "./Door"', 'Door.ts': 'open()' }
  const renamed = { 'game.ts': 'import "./door"', 'door.ts': 'close()' }
  const files = await openWorldSource(repo(project), original, play)
  await files.commit(renamed, 'Rename door', 1)
  expect(await readdir(play)).toContain('door.ts')
  const reopened = await openWorldSource(repo(project), {}, play)
  expect(await reopened.head()).toMatchObject({ version: 2, files: renamed })
  await reopened.rollback(1, 2)
  expect(await readdir(play)).toContain('Door.ts')
  expect(await files.head()).toMatchObject({ version: 3, files: original })
}, 15000)

it('cleans up the staged game and CAD files if the window changes before publication', async () => {
  const project = await temporaryProject()
  let active = true
  const examples = {
    directory: join(project, 'Zoo'),
    file: join(project, 'examples.json'),
    thumbnailToPng() {
      active = false
      return Buffer.from('png')
    },
  }
  await writeFile(
    examples.file,
    JSON.stringify({
      warehouse: {
        game: seed,
        files: { 'main.kcl': 'hall' },
        thumbnail: 'jpeg',
      },
    })
  )
  expect(
    await installExample(examples, 'warehouse', () => active)
  ).toMatchObject({ ok: false })
  expect(await readdir(examples.directory)).toEqual([])
}, 30000)

it('migrates exactly once, preserving versions and keeping explicit projects independent', async () => {
  const dir = await temporaryProject()
  const opts = standaloneProject([], dir, dir)
  const legacy = join(dir, 'worlds', 'pinewater.git')
  const old = await openWorldRepo(legacy, seed)
  const v2 = { ...seed, 'game.ts': 'globalThis.changed=true' }
  await old.commit(v2, 'Change world', 1)
  const host = createProjectStudio(opts.project, seed, opts)
  const first = revision(await host.request(world))
  expect(first.version).toBe(2)
  expect(await readFile(join(opts.project, 'play', 'game.ts'), 'utf8')).toEqual(
    v2['game.ts']
  )
  expect(await readFile(join(opts.project, 'project.toml'), 'utf8')).toEqual(
    'default_workspace = "playground"\n'
  )
  expect(first.project?.name).toBe('Pinewater Lake')
  expect(
    await readFile(join(repo(opts.project), 'refs', 'heads', 'main'), 'utf8')
  ).toEqual(await readFile(join(legacy, 'refs', 'heads', 'main'), 'utf8'))
  expect(
    revision(
      await host.request({ type: 'restore', version: 2, id: 'undo', target: 1 })
    ).version
  ).toBe(3)
  expect(await readFile(join(opts.project, 'play', 'game.ts'), 'utf8')).toEqual(
    seed['game.ts']
  )
  host.close()
  const opened = createProjectStudio(opts.project, seed, opts)
  expect(revision(await opened.request(world))).toMatchObject({
    version: 3,
    project: first.project,
  })
  expect((await old.head()).version).toBe(2)
  opened.close()

  const fresh = join(dir, 'New project')
  const second = standaloneProject(['--project', fresh], dir, dir)
  expect(second).toEqual(standaloneProject([`--project=${fresh}`], dir, dir))
  const other = createProjectStudio(second.project, seed, second)
  const independent = revision(await other.request(world))
  expect(independent.version).toBe(1)
  expect(independent.project?.legacy).toBeUndefined()
  expect(independent.project?.id).not.toBe(first.project?.id)
  expect(independent.script).not.toContain('globalThis.changed')
  other.close()
}, 30000)

it('opens child history and chat separately, preserves child edits on return and cancels stale work', async () => {
  const dir = await temporaryProject()
  const ready = Promise.withResolvers<undefined>()
  const resume = Promise.withResolvers<undefined>()
  const studio = createProjectStudio(dir, seed, {
    run: async (args, _signal, cwd, _, report) => {
      if (args[0] === 'login') {
        return 'Logged in using ChatGPT'
      }
      await writeFile(join(cwd, 'game.ts'), 'globalThis.bad=true')
      report?.('Editing…', 'I’ll update the world.')
      ready.resolve(undefined)
      await resume.promise
      report?.('Too late')
      return JSON.stringify({
        action: 'game',
        say: 'Changed',
        summary: 'Change',
        command: '',
        target: 0,
      })
    },
  })
  const parent = revision(await studio.request(world))
  expect(parent.version).toBe(1)
  const save = {
    type: 'chat',
    action: 'append',
    chatId: randomUUID(),
    turn: { prompt: 'Hello', reply: 'Hi', includeInContext: true },
  }
  expect(await studio.request(save)).toMatchObject({ ok: true })
  const progress = vi.fn()
  const start = studio.request(
    {
      type: 'design',
      id: 'late',
      prompt: 'Change',
      context: '',
      version: 1,
      history: [],
    },
    progress
  )
  await ready.promise
  const plan = {
    id: 'late',
    status: 'Editing…',
    plan: 'I’ll update the world.',
  }
  expect(progress).toHaveBeenLastCalledWith(plan)
  const next = studio.request(moon())
  resume.resolve(undefined)
  expect(await start).toMatchObject({ ok: false })
  expect(progress).toHaveBeenLastCalledWith(plan)
  const destination = revision(await next)
  expect(destination.project?.name).toBe('Moonvale')
  expect(destination.project?.id).not.toBe(parent.project?.id)
  const file = await openWorldRepo(repo(child(dir)), {})
  const source = await file.head()
  expect(source.files).toEqual({
    'game.ts': seed['portals/moonvale/game.ts'],
    'track.json': '[]',
  })
  const list = { type: 'chat', action: 'list' }
  expect(await studio.request(moon(list))).toMatchObject({
    ok: true,
    chats: [],
  })
  await file.commit({ 'game.ts': 'globalThis.moon=2' }, 'Play moon', 1)
  expect(
    revision(
      await studio.request({ type: 'destination', path: [], request: world })
    )
  ).toMatchObject({ version: 1, project: parent.project })
  expect(await studio.request(list)).toMatchObject({
    chats: [{ id: save.chatId }],
  })
  expect(revision(await studio.request(moon()))).toMatchObject({
    version: 2,
    project: destination.project,
  })
  expect(await readFile(join(child(dir), 'play', 'game.ts'), 'utf8')).toBe(
    'globalThis.moon=2'
  )
  studio.close()
}, 30000)

it('rejects unregistered, nested, unsafe and linked project destinations', async () => {
  const project = await temporaryProject()
  const outside = await temporaryProject()
  const studio = createProjectStudio(project, seed)
  await studio.request(world)
  for (const path of [
    ['..'],
    ['NO'],
    ['moonvale', 'other'],
    ['CON'],
    ['unregistered'],
    ['x/y'],
  ]) {
    expect(
      await studio.request({ type: 'destination', path, request: world })
    ).toMatchObject({ ok: false })
  }
  expect(await studio.request(moon(moon()))).toMatchObject({ ok: false })
  await symlink(outside, join(storage(project), 'portals'), 'junction')
  expect(await studio.request(moon())).toMatchObject({ ok: false })
  expect(existsSync(join(outside, 'moonvale'))).toBe(false)
  const root = join(project, 'linked')
  await mkdir(root)
  await symlink(outside, join(root, '.zoo'), 'junction')
  expect(await createProjectStudio(root, seed).request(world)).toMatchObject({
    ok: false,
  })
  expect(existsSync(join(outside, 'playground'))).toBe(false)
  expect(
    await createProjectStudio('relative', seed).request(world)
  ).toMatchObject({ ok: false })
  studio.close()
}, 15000)

it('does not initialize over an invalid import or follow a replaced folder on the next request', async () => {
  const dir = await temporaryProject()
  const opts = standaloneProject([], dir, dir)
  const legacy = join(dir, 'worlds', 'pinewater.git')
  await mkdir(legacy, { recursive: true })
  await writeFile(join(legacy, 'partial'), 'original')
  const imported = createProjectStudio(opts.project, seed, opts)
  expect(await imported.request(world)).toMatchObject({ ok: false })
  expect(existsSync(repo(opts.project))).toBe(false)
  expect(await readFile(join(legacy, 'partial'), 'utf8')).toBe('original')
  imported.close()

  const other = await temporaryProject()
  const active = createProjectStudio(dir, seed)
  expect(await active.request(world)).toMatchObject({ ok: true })
  await rename(storage(dir), join(dir, 'backup'))
  await symlink(other, storage(dir), 'junction')
  expect(await active.request(moon())).toMatchObject({ ok: false })
  expect(existsSync(join(other, 'world.git'))).toBe(false)
  expect(existsSync(join(other, 'portals'))).toBe(false)
  active.close()
}, 15000)
