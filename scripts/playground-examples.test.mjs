import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import {
  characterChanged,
  compileWorld,
} from '../src/lib/playground/worldCompiler.ts'
import { isDraftPath } from '../src/lib/playground/worldPath.ts'
import { playgroundAssets } from './playground-assets.mjs'
import { projectSeed, worldSeed } from './playground-seed.mjs'

test('the desktop bundle keeps the blank starter separate from the editable examples', async () => {
  const assets = new Map()
  await playgroundAssets().generateBundle.call({
    emitFile: ({ fileName, source }) => assets.set(fileName, source),
  })
  assert.deepEqual(JSON.parse(assets.get('world.json')), await projectSeed())
  const examples = JSON.parse(assets.get('examples.json'))
  assert.deepEqual(Object.keys(examples).sort(), ['pinewater', 'warehouse'])
  for (const { game, files, thumbnail } of Object.values(examples)) {
    assert.equal(Buffer.from(thumbnail, 'base64').readUInt16BE(), 0xffd8)
    assert.equal(files['project.toml'], 'default_workspace = "playground"\n')
    compileWorld(game)
    for (const name of Object.keys(game)) {
      assert.ok(isDraftPath(name), name)
      assert.doesNotMatch(name, /(?:^|\/)(?:chats|history)\//)
    }
    for (const [name, content] of Object.entries({ ...game, ...files })) {
      assert.doesNotMatch(
        content,
        /(?:[A-Z]:[\\/]+Users[\\/]|\/(?:Users|home)\/[^/]+\/)/i,
        name
      )
    }
  }
  assert.deepEqual(Object.keys(examples.pinewater.files), ['project.toml'])
  const { game, files } = examples.warehouse
  const source = new URL('../src/lib/playground/warehouse/', import.meta.url)
  const text = (name) => readFile(new URL(name, source), 'utf8')
  const { bays } = JSON.parse(game['layout.json'])
  assert.equal(bays.length, 7)
  assert.equal(files['main.kcl'], await text('cad/main.kcl'))
  const station = await text('cad/station.kcl')
  for (const { id } of bays) {
    assert.equal(files[`projects/${id}/main.kcl`], station)
  }
  for (const name of ['floor-plan.svg', 'foundation.svg', 'README.md']) {
    assert.equal(files[`design/${name}`], await text(`design/${name}`))
  }
  assert.match(files['design/warehouse.ifc'], /IFCFOOTING/)
  assert.equal(Object.keys(files).length, bays.length + 6)
})

test('every hub uses the sandbox keeper, while the blank game stays independent', async () => {
  const assets = new Map()
  await playgroundAssets().generateBundle.call({
    emitFile: ({ fileName, source }) => assets.set(fileName, source),
  })
  const { pinewater, warehouse } = JSON.parse(assets.get('examples.json'))
  for (const [game, outfit] of [
    [pinewater.game, 'ranger'],
    [await worldSeed(), 'ranger'],
    [warehouse.game, 'workwear'],
  ]) {
    assert.match(compileWorld(game), /require\("@zoo\/keeper"\)/)
    assert.ok(game['keeper.ts'].includes(`'${outfit}'`))
    assert.ok(!Object.keys(game).some((file) => file.startsWith('ranger')))
  }
  assert.ok(!(await projectSeed())['keeper.ts'])
  assert.equal(
    characterChanged(warehouse.game, {
      ...warehouse.game,
      'layout.json': '{}',
    }),
    false
  )
  assert.equal(
    characterChanged(warehouse.game, {
      ...warehouse.game,
      'keeper.ts': pinewater.game['keeper.ts'],
    }),
    true
  )
})
