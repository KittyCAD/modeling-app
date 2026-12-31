import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import {
  mkdir,
  mkdtemp,
  readFile,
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
  standaloneProject,
} from '@src/lib/playground/projectWorld'
import { openWorldRepo } from '@src/lib/playground/worldRepo'
import { expect, it, onTestFinished, vi } from 'vitest'

const seed = {
  'game.ts': 'globalThis.lake=true',
  'portals/moonvale/game.ts': 'globalThis.moon=true',
  'portals/moonvale/track.json': '[]',
}
const world = { type: 'world' }
const moon = (request: unknown = world) => ({
  type: 'destination',
  path: ['moonvale'],
  request,
})
const storage = (project: string) => join(project, '.zoo', 'playground')
const repo = (project: string) => join(storage(project), 'world.git')
const child = (project: string) => join(storage(project), 'portals', 'moonvale')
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

it('creates independent editable examples without overwriting any existing project', async () => {
  const project = await temporaryProject()
  const examples = {
    directory: join(project, 'Zoo'),
    file: join(project, 'examples.json'),
  }
  const existing = join(examples.directory, 'Warehouse 01')
  await mkdir(existing, { recursive: true })
  await writeFile(join(existing, 'main.kcl'), 'original')
  const files = { 'main.kcl': 'hall', 'projects/m01/main.kcl': 'bay' }
  await writeFile(
    examples.file,
    JSON.stringify({
      warehouse: { game: seed, files },
      pinewater: { game: seed, files: {} },
    })
  )
  const blank = { 'game.ts': 'globalThis.blank=true' }
  const studio = createProjectStudio(project, blank, { examples })
  onTestFinished(() => studio.close())
  expect(revision(await studio.request(world)).starter).toBe(true)
  const request = { type: 'createExample', example: 'warehouse' }
  expect(
    await studio.request({ ...request, example: '../evil' })
  ).toMatchObject({ ok: false })
  const result = await studio.request(request)
  const path = join(examples.directory, 'Warehouse 01 (2)')
  expect(result).toEqual({ ok: true, type: 'example', path })
  expect(await readFile(join(existing, 'main.kcl'), 'utf8')).toBe('original')
  expect(await readFile(join(path, 'projects/m01/main.kcl'), 'utf8')).toBe(
    'bay'
  )
  expect((await (await openWorldRepo(repo(project), {})).head()).files).toEqual(
    blank
  )
  const lake = await studio.request({ ...request, example: 'pinewater' })
  const lakePath = join(examples.directory, 'Pinewater Lake')
  expect(lake).toEqual({ ok: true, type: 'example', path: lakePath })
  const opened = createProjectStudio(lakePath, blank, { examples })
  onTestFinished(() => opened.close())
  const game = revision(await opened.request(world))
  expect(game.starter).toBeUndefined()
  expect(game.version).toBe(1)
  expect(game.script).toContain('globalThis.lake')
  expect(revision(await opened.request(moon())).script).toContain(
    'globalThis.moon'
  )
  expect(await opened.request(moon(request))).toMatchObject({ ok: false })
}, 30000)

it('rejects a bundled example with unsafe CAD paths and keeps the current world available', async () => {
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
  const studio = createProjectStudio(project, seed, { examples })
  onTestFinished(() => studio.close())
  expect(
    await studio.request({ type: 'createExample', example: 'warehouse' })
  ).toMatchObject({ ok: false })
  expect(existsSync(examples.directory)).toBe(false)
  expect(revision(await studio.request(world)).version).toBe(1)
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
  expect(first.project?.name).toBe('Pinewater Lake')
  expect(
    await readFile(join(repo(opts.project), 'refs', 'heads', 'main'), 'utf8')
  ).toEqual(await readFile(join(legacy, 'refs', 'heads', 'main'), 'utf8'))
  expect(
    revision(
      await host.request({ type: 'restore', version: 2, id: 'undo', target: 1 })
    ).version
  ).toBe(3)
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
