import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { convertHub, convertWarehouse } from './warehouse-cad.mjs'

import { warehouseDrawings } from './warehouse-drawings.mjs'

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
  const { building: model, layout } = await convertHub(source)
  assert.deepEqual(
    layout,
    JSON.parse(await readFile(new URL('layout.json', root), 'utf8'))
  )
  assert.deepEqual(
    layout.bays.map(({ id }) => id),
    ['m01', 'm02', 'm03', 'a01', 'a02', 'd01', 'd02']
  )
  assert.deepEqual([layout.width, layout.depth, layout.apronX], [60, 48, 36])
  assert.deepEqual(layout.portals, [
    { id: 't01', label: 'Portal 1', x: 49, y: 36, width: 8, depth: 4 },
    { id: 't02', label: 'Portal 2', x: 49, y: 32, width: 8, depth: 4 },
    { id: 't03', label: 'Portal 3', x: 49, y: 28, width: 8, depth: 4 },
  ])
  assert.deepEqual(model, saved)
  for (const [file, drawing] of Object.entries(
    warehouseDrawings(model, layout)
  )) {
    const sheet = await readFile(new URL(file, root), 'utf8')
    assert.equal(drawing, sheet.replaceAll('\r\n', '\n'))
    if (file === 'design/floor-plan.svg') {
      assert.match(sheet, />DFM portal pads</)
      assert.match(sheet, />UNLINKED DFM PORTALS</)
      assert.match(sheet, />860 m²</)
    }
  }
  assert.equal(model.units, 'm')
  assert.equal(
    model.families.find((f) => f.id === 'portalTape').material,
    'portalTape'
  )
  const elements = (id) => model.families.find((f) => f.id === id).elements
  const grid = (id) => elements(id).map(([x, y]) => [x, y])
  assert.equal(grid('footing').length, 18)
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
    [42, 54]
  )
  assert.deepEqual(
    elements('officeRoof')[0].slice(0, 6),
    [7, 33.5, 3.425, 8, 11, 0.15]
  )
  assert.deepEqual(
    elements('packTop')[0].slice(0, 6),
    [30, 11, 0.91, 3.6, 1.2, 0.08]
  )
  assert.equal(elements('officeGlass').length, 3)
  const clear = (family, x, y, z) =>
    !elements(family).some(
      ([a, b, c, w, d, h]) =>
        Math.abs(a - x) < w / 2 &&
        Math.abs(b - y) < d / 2 &&
        Math.abs(c - z) < h / 2
    )
  for (const y of [32.71, 33.5, 34.29]) {
    assert.ok(clear('officeWall', 3.075, y, 2.29))
    assert.ok(clear('officeFrame', 3.075, y, 2.29))
  }
  for (const y of [4, 44]) {
    assert.ok(clear('wall', -0.375, y, 2.29))
    assert.ok(clear('wall', 60.375, y, 2.29))
  }
  for (const y of [-0.375, 48.375]) {
    assert.ok(clear('wall', 6, y, 2.29))
  }
  assert.ok(clear('wall', -0.375, 20, 4.99))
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
      Math.abs(z + halfRise - (12.15 + 0.03 * Math.min(topY, 48 - topY))) < 1e-6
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
  const child = await readFile(new URL('cad/station.kcl', root), 'utf8')
  await assert.rejects(convertHub(child), /Missing warehouse station rows/)
})

function counts(m, a, d) {
  return source
    .replace('manufacturingCount = 3', `manufacturingCount = ${m}`)
    .replace('assemblyCount = 2', `assemblyCount = ${a}`)
    .replace('deliveryCount = 2', `deliveryCount = ${d}`)
}

test('the floor plan wraps and escapes renamed KCL portals', async () => {
  const name = 'North wing assembly & <inspection> workshop'
  const { building, layout } = await convertHub(
    source.replace('"Portal 1"', `"${name}"`)
  )
  assert.equal(layout.portals[0].id, 't01')
  assert.equal(layout.portals[0].label, name)
  const plan = warehouseDrawings(building, layout)['design/floor-plan.svg']
  assert.match(plan, />North wing assembly &amp;</)
  assert.match(plan, />&lt;inspection&gt; workshop</)
  assert.doesNotMatch(plan, /<inspection>/)
})

test('older hubs rebuild without adding portals over manufacturing', async () => {
  const legacy = counts(8, 1, 2)
    .replace('manufacturingCount + 2', 'manufacturingCount + 1')
    .replace(/^portalLabels = [\s\S]*?(?=^desk = )/m, '')
    .replace(/^tTape = [\s\S]*?(?=^schedule = )/m, '')
    .replace('  |> concat(items = tTape)', '')
  const { building, layout } = await convertHub(legacy)
  assert.equal(layout.width, 108)
  assert.equal(layout.portals, undefined)
  assert.ok(!building.families.some((f) => f.id === 'portalTape'))
  const plan = warehouseDrawings(building, layout)['design/floor-plan.svg']
  assert.match(plan, />M08</)
  assert.doesNotMatch(plan, /portal pads|T0[123]/)
})

test('station edits drive every bay, door, column grid, bench and route', async () => {
  for (const [m, a, d, width] of [
    [1, 1, 1, 48],
    [8, 1, 2, 120],
    [1, 4, 1, 72],
    [8, 8, 8, 204],
  ]) {
    const { building, layout } = await convertHub(counts(m, a, d))
    const elements = (id) => building.families.find((f) => f.id === id).elements
    const sheets = warehouseDrawings(building, layout)
    assert.ok(sheets['design/floor-plan.svg'].includes(`${width} × 48 m`))
    assert.ok(
      sheets['design/foundation.svg'].includes(
        `${elements('footing').length} COLUMN PADS`
      )
    )
    for (const sheet of Object.values(sheets)) {
      assert.doesNotMatch(sheet, /NaN|undefined|Infinity/)
    }
    assert.equal(layout.width, width)
    assert.equal(layout.apronX, width - 12 * d)
    assert.equal(elements('footing').length, 3 * (width / 12 + 1))
    assert.equal(elements('slab')[0][3], width + 0.9)
    assert.equal(elements('apron')[0][3], 12 * d)
    assert.equal(elements('packTop')[0][0], layout.apronX - 6)
    assert.equal(layout.walk[2][0], layout.apronX - 1.2)
    assert.equal(elements('dockDoor').length, d)
    assert.equal(layout.bays.length, m + a + d)
    const eastWalk = layout.walk[3][0]
    const lastMachine = layout.bays[m - 1]
    assert.equal(layout.portals.length, 3)
    const strips = elements('portalTape')
    assert.equal(strips.length, 12)
    for (const [index, pad] of layout.portals.entries()) {
      assert.ok(pad.x > lastMachine.x + lastMachine.width)
      assert.ok(pad.x + pad.width < eastWalk - 0.9)
      assert.ok(pad.y > layout.walk[3][1] + 0.9)
      assert.ok(pad.y + pad.depth < layout.walk[4][1] - 0.9)
      const { x, y, width: w, depth: d } = pad
      const cx = x + w / 2
      const cy = y + d / 2
      assert.deepEqual(strips.slice(index * 4, index * 4 + 4), [
        [cx, y + 0.065, 0.001, w, 0.13, 0.002, 0, 0, 0],
        [cx, y + d - 0.065, 0.001, w, 0.13, 0.002, 0, 0, 0],
        [x + 0.065, cy, 0.001, 0.13, d - 0.26, 0.002, 0, 0, 0],
        [x + w - 0.065, cy, 0.001, 0.13, d - 0.26, 0.002, 0, 0, 0],
      ])
      assert.ok(sheets['design/floor-plan.svg'].includes(pad.id.toUpperCase()))
      assert.ok(sheets['design/floor-plan.svg'].includes(pad.label))
    }
    for (const [name, count] of [
      ['manufacturing', m],
      ['assembly', a],
      ['delivery', d],
    ]) {
      const bays = layout.bays.filter((b) => b.id.startsWith(name[0]))
      assert.equal(bays.length, count)
      const tape = elements(`${name}Tape`)
      assert.equal(tape.length, 4 * count)
      for (const [i, bay] of bays.entries()) {
        const center = bay.x + bay.width / 2
        assert.equal(tape[i][0], center)
        assert.ok(bay.x + bay.width < width)
        if (name === 'delivery') {
          assert.equal(elements('dockDoor')[i][0], center)
        }
        if (name === 'assembly') {
          assert.ok(bay.x + bay.width < layout.packing.x)
        }
      }
    }
  }
})

test('KCL rejects missing capacity, fractional stations and excessive dock counts', async () => {
  await assert.rejects(
    convertHub(counts(0, 2, 2)),
    /manufacturingCount must be an integer from 1 to 8/
  )
  await assert.rejects(
    convertHub(counts(3, 1.5, 2)),
    /assemblyCount must be an integer from 1 to 8/
  )
  await assert.rejects(
    convertHub(counts(3, 2, 9)),
    /deliveryCount must be an integer from 1 to 8/
  )
})
