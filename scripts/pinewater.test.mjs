import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { Script } from 'node:vm'
import { runnerImport } from 'vite'
import { pinewaterSeed } from './pinewater.mjs'

test('the example is editable and excludes local project data', async () => {
  const { module } = await runnerImport('./src/lib/playground/worldDraft.ts', {
    configFile: false,
  })
  const files = await pinewaterSeed()
  assert.equal(module.validateDraftFiles(files), undefined)
  for (const [path, text] of Object.entries(files)) {
    assert.doesNotMatch(path, /(?:^|\/)(?:chats|history|world\.git)\//i)
    assert.doesNotMatch(
      text,
      /file:\/\/|[a-z]:[\\/]Users[\\/]|\/(?:home|Users)\/|app\.zoo\.dev\/project\//i,
      path
    )
  }
  assert.match(files['portals/pocket-rally/README.md'], /The MIT License/)
})

test('the saved game owns the workbench wheel and accepts live style edits', async () => {
  const { module } = await runnerImport('./src/lib/playground/worldCompiler.ts', {
    configFile: false,
  })
  const files = await pinewaterSeed()
  const cache = new Map()
  module.compileWorld(files, cache)
  assert.ok(cache.has('benchWheel.ts'))
  assert.ok(cache.has('benchWheel.css'))
  const css = files['benchWheel.css'] + '\n.pw-bench-wheel { color: gold }'
  const patch = module.worldPatch(
    { version: 1, files },
    { ...files, 'benchWheel.css': css },
    cache
  )
  assert.deepEqual(patch?.styles, { 'benchWheel.css': css })
})

test('Pinewater and both portals compile as independent, fresh projects', async (t) => {
  const { module } = await runnerImport(
    './src/lib/playground/projectWorld.ts',
    {
      configFile: false,
      resolve: { alias: { '@src': resolve('src') } },
    }
  )
  const seed = await pinewaterSeed()
  const project = await mkdtemp(join(tmpdir(), 'pinewater-'))
  const studio = module.createProjectStudio(project, seed)
  t.after(async () => {
    studio.close()
    await rm(project, { recursive: true, force: true, maxRetries: 3 })
  })

  async function open(path) {
    const response = await studio.request({
      type: 'destination',
      path,
      request: { type: 'world' },
    })
    assert.ok(response.ok, response.error)
    const { revision } = response
    assert.equal(revision.version, 1)
    assert.equal(revision.history.length, 1)
    new Script(revision.script)
    return revision
  }

  const lake = await open([])
  assert.ok(lake.tools.travel.some(({ id }) => id === 'Workshop'))
  assert.ok(lake.script.includes('live/fishing.ts'))
  const moon = await open(['moonvale'])
  assert.equal(moon.project.name, 'Moonvale')
  const rally = await open(['pocket-rally'])
  assert.equal(rally.project.name, 'Pocket Rally')
  assert.ok(rally.tools.controls.some((line) => line.includes('difficulty')))
  assert.equal((await open([])).project.id, lake.project.id)
})
