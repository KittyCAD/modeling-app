import assert from 'node:assert/strict'
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkEnvelope, createWarehouse, place, rebuild } from './warehouse.mjs'

test('keeps CAD files, station placements and game history independent', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'warehouse-project-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  const hub = join(dir, 'Test hub')
  await createWarehouse(hub)
  const main = join(hub, 'main.kcl')
  const child = join(hub, 'projects', 'm02', 'main.kcl')
  const settings = join(hub, 'project.toml')
  assert.equal(
    await readFile(settings, 'utf8'),
    'default_workspace = "playground"\n'
  )
  await writeFile(settings, 'default_workspace = "design"\n')
  assert.match(
    await readFile(join(hub, 'design', 'warehouse.ifc'), 'utf8'),
    /IFCFOOTING/
  )
  const original = await readFile(main, 'utf8')
  assert.match(original, /kclVersion = 3.0/)
  const station = await readFile(child, 'utf8')
  await writeFile(
    child,
    station.replace('palletLength = 1200', 'palletLength = 1800')
  )
  const first = await place(hub, 'm02')
  assert.equal(first.version, 2)
  const layout = first.files['layout.json']
  assert.equal(await readFile(join(hub, 'play', 'layout.json'), 'utf8'), layout)
  assert.equal(JSON.parse(layout).placements.m02[0].elements[0][3], 1.8)
  await assert.rejects(() => place(hub, '../main'))
  await assert.rejects(() => place(hub, 'd01'))
  await assert.rejects(() => createWarehouse(hub), /already exists/)
  await writeFile(main, 'broken(')
  await assert.rejects(() => rebuild(hub))
  await writeFile(
    main,
    original.replace('slabDepth = 0.20', 'slabDepth = 0.24')
  )
  const next = await rebuild(hub)
  assert.equal(next.version, 3)
  assert.equal(next.files['layout.json'], layout)
  assert.notEqual(next.files['building.json'], first.files['building.json'])
  assert.equal(
    await readFile(join(hub, 'play', 'building.json'), 'utf8'),
    next.files['building.json']
  )
  assert.equal(
    await readFile(settings, 'utf8'),
    'default_workspace = "design"\n'
  )
  const larger = original
    .replace('manufacturingCount = 3', 'manufacturingCount = 8')
    .replace('deliveryCount = 2', 'deliveryCount = 1')
  await writeFile(main, larger)
  const expanded = await rebuild(hub)
  const grown = JSON.parse(expanded.files['layout.json'])
  assert.equal(grown.width, 120)
  assert.deepEqual(grown.portals[1], {
    id: 't02',
    label: 'Portal 2',
    x: 109,
    y: 32,
    width: 8,
    depth: 4,
  })
  const drawings = join(hub, 'design', `play-v${expanded.version}`)
  assert.match(await readFile(join(drawings, 'floor-plan.svg'), 'utf8'), /M08/)
  assert.match(
    await readFile(join(drawings, 'warehouse.ifc'), 'utf8'),
    /IFCFOOTING/
  )
  assert.equal((await rebuild(hub)).version, expanded.version)
  assert.deepEqual(grown.placements, JSON.parse(layout).placements)
  assert.equal(
    grown.bays.some(({ id }) => id === 'd02'),
    false
  )
  const extra = join(hub, 'projects', 'm08', 'main.kcl')
  assert.equal(await readFile(extra, 'utf8'), station)
  await writeFile(
    extra,
    station.replace('palletLength = 1200', 'palletLength = 1300')
  )
  await place(hub, 'm08')
  await writeFile(main, original)
  await assert.rejects(() => rebuild(hub), /Clear the placement in M08/)
  await place(hub, 'm08', true)
  await rebuild(hub)
  await writeFile(main, larger)
  await rebuild(hub)
  assert.match(await readFile(extra, 'utf8'), /palletLength = 1300/)
  const cleared = await place(hub, 'm02', true)
  assert.deepEqual(JSON.parse(cleared.files['layout.json']).placements, {})
  assert.match(await readFile(child, 'utf8'), /palletLength = 1800/)
})

test('accepts a hub shared without history and preserves local game edits', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'warehouse-share-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  const hub = join(dir, 'Shared hub')
  await createWarehouse(hub)
  await rename(join(hub, '.zoo'), join(dir, 'history'))
  const entry = join(hub, 'play', 'game.ts')
  const source = await readFile(entry, 'utf8')
  const placed = await place(hub, 'm01')
  assert.equal(placed.files['game.ts'], source)
  const edited = source + '\n// Local game edit\n'
  await writeFile(entry, edited)
  const cleared = await place(hub, 'm01', true)
  assert.equal(cleared.files['game.ts'], edited)
  assert.equal(await readFile(entry, 'utf8'), edited)
})

test('checks rotated equipment extents, centre offsets and contact with the floor', () => {
  const fits = (x, z, angle) =>
    checkEnvelope({ width: 10, depth: 8 }, [
      { elements: [[x, 0, z, 8, 2, 2, 0, 0, angle]] },
    ])
  fits(0, 1, 0)
  assert.throws(() => fits(0, 1, 90))
  assert.throws(() => fits(1, 1, 0))
  assert.throws(() => fits(0, 3, 0))
})
