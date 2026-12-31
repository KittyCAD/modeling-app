import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { convertWarehouse } from './warehouse-cad.mjs'

const root = new URL('../src/lib/playground/warehouse/', import.meta.url)
const source = await readFile(new URL('cad/main.kcl', root), 'utf8')

test('the child project pallet converts a millimetre schedule to metres', async () => {
  const pallet = await convertWarehouse(
    await readFile(new URL('cad/station.kcl', root), 'utf8')
  )
  assert.deepEqual(
    pallet,
    JSON.parse(await readFile(new URL('pallet.json', root), 'utf8'))
  )
  const [skids, blocks, rails, deck] = pallet.families
  assert.deepEqual(
    [skids, blocks, rails, deck].map((f) => f.elements.length),
    [3, 9, 3, 7]
  )
  assert.equal(blocks.elements[0][5], 0.078)
  const [, , z, width, , thickness] = deck.elements[0]
  assert.equal(width, 1.2)
  assert.ok(Math.abs(z + thickness / 2 - 0.144) < 1e-6)
})

test('the committed game model matches the KCL schedule and solid counts', async () => {
  const saved = JSON.parse(
    await readFile(new URL('building.json', root), 'utf8')
  )
  const model = await convertWarehouse(source)
  assert.deepEqual(model, saved)
  assert.equal(model.units, 'm')
  const elements = (id) => model.families.find((f) => f.id === id).elements
  const grid = (id) => elements(id).map(([x, y]) => [x, y])
  assert.equal(grid('footing').length, 27)
  assert.deepEqual(grid('columnWeb'), grid('footing'))
  assert.deepEqual(grid('basePlate'), grid('footing'))
  for (const fill of ['subbase', 'vaporBarrier']) {
    for (const [x, y, , width, depth] of elements(fill)) {
      for (const [px, py, , dx, dy] of elements('pedestal')) {
        assert.ok(
          2 * Math.abs(px - x) >= dx + width - 1e-6 ||
            2 * Math.abs(py - y) >= dy + depth - 1e-6
        )
      }
    }
  }
  assert.deepEqual(
    elements('dockDoor').map(([x]) => x),
    [66, 78, 90]
  )
  for (const [, , z, , , height] of elements('trussBottom')) {
    assert.equal(z - height / 2, 10.4)
  }
  // Each diagonal meets both chords despite the changing depth of the truss.
  for (const [, y, z, , length, , angle] of elements('trussWeb')) {
    const theta = (angle * Math.PI) / 180
    const topY = y + (Math.sign(angle) * Math.cos(theta) * length) / 2
    const halfRise = (Math.abs(Math.sin(theta)) * length) / 2
    assert.ok(Math.abs(z - halfRise - 10.52) < 1e-6)
    assert.ok(
      Math.abs(z + halfRise - (12.15 + 0.03 * Math.min(topY, 60 - topY))) < 1e-6
    )
  }
})

test('KCL handles a mixed-unit edit and returns degrees, metres and patterns', async () => {
  const helpers = source.slice(0, source.indexOf('// F01.'))
  const model = await convertWarehouse(`${helpers}
    schedule = [
      member("test", finish = zinc, at = [0, 0, 300mm], size = [50cm, 1, 2], roll = atan(1), ny = 2, sy = 1200mm),
    ]
    structure = map(schedule, f = build)
  `)
  assert.deepEqual(model.families, [
    {
      id: 'test',
      material: 'zinc',
      elements: [
        [0, 0, 0.3, 0.5, 1, 2, 45, 0, 0],
        [0, 1.2, 0.3, 0.5, 1, 2, 45, 0, 0],
      ],
    },
  ])
})

test('malformed or unrelated KCL cannot replace the game model', async () => {
  await assert.rejects(convertWarehouse('broken = ['))
  await assert.rejects(convertWarehouse('length = 1'), /schedule/)
})
