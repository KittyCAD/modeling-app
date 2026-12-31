import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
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
  const cleared = await place(hub, 'm02', true)
  assert.deepEqual(JSON.parse(cleared.files['layout.json']).placements, {})
  assert.match(await readFile(child, 'utf8'), /palletLength = 1800/)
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
