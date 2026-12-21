// Run against a local Vite server and the Engine's corner, slant and boss packets.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { measureField } from './field-probes.mjs'

const [directory, priorRollingPacket] = process.argv.slice(2)
assert(directory, 'Pass the directory containing corner/slant/boss field.json')
const read = async (name) =>
  JSON.parse(await readFile(join(directory, name, 'field.json'), 'utf8'))
const corner = await read('corner')
const slant = await read('slant')
const boss = await read('boss')

function spherical(packet) {
  return {
    ...packet,
    nodes: packet.nodes.map((node) =>
      node.op === 'csgCorner' ? { ...node, op: 'rollingCorner' } : node
    ),
  }
}

function close(actual, expected, epsilon, message) {
  assert(
    Number.isFinite(actual) && Math.abs(actual - expected) < epsilon,
    `${message}: ${actual} differs from ${expected} by more than ${epsilon} mm`
  )
}

async function check(label, snapshot, points, expected) {
  const resolution = 64
  const [low, high] = snapshot.bounds
  const meshTolerance =
    Math.max(...high.map((upper, i) => upper - low[i])) / (4 * resolution)
  const { field, cpu, mesh } = await measureField(snapshot, points, {
    meshResolution: resolution,
  })
  expected.forEach((value, i) => {
    // The marcher stops at 0.0005 mm field residual. At oblique incidence
    // its axial error can be several times that threshold.
    close(field[i], value, points[i][3] ? 0.003 : 0.0001, label)
    if (points[i][3]) {
      close(mesh.gpu[i], value, meshTolerance, `${label} GPU mesh height`)
      close(mesh.cpu[i], value, meshTolerance, `${label} CPU mesh height`)
    } else {
      close(cpu[i], value, 0.0001, `${label} CPU field`)
    }
  })
  console.log(JSON.stringify({ label, points, expected, field, cpu, mesh }))
}

const apex = [6 + Math.sqrt(8), 6 + Math.sqrt(8), 16 + Math.sqrt(8), 0]
const diagonal = [8.7, 8.7, 18.7, 0]
const ray = [8.7, 8.7, 25, 1]
const sphericalApex = Math.sqrt(24) - 4
const csgHeight = 16 + Math.sqrt(16 - 2.7 ** 2)
const sphericalHeight = 16 + Math.sqrt(16 - 2 * 2.7 ** 2)
await check(
  'CSG cube',
  corner,
  [apex, diagonal, ray],
  [0, Math.SQRT2 * 2.7 - 4, csgHeight]
)
const rolling = priorRollingPacket
  ? JSON.parse(await readFile(priorRollingPacket, 'utf8'))
  : spherical(corner)
assert.equal(rolling.nodes.at(-1)?.op, 'rollingCorner')
await check(
  'rolling cube',
  rolling,
  [apex, diagonal, ray],
  [sphericalApex, Math.sqrt(3) * 2.7 - 4, sphericalHeight]
)

// Take equal signed distances from both inset wall planes. In the XY
// section the distance to their crease is the projection divided by the
// cosine of half the angle between the two wall normals.
const [node] = slant.nodes.filter((n) => n.op === 'csgCorner')
assert(node, 'Missing slanted CSG corner')
const [[a, da], [b, db], [, cap]] = node.planes
assert(Math.abs(a[1]) > 0.1 && b[0] === 0 && b[1] === 1)
const t = 2
const y = db + t
const x = (da + t - a[1] * y) / a[0]
const halfAngleCosine = Math.cos(Math.acos(a[1]) / 2)
const planar = t / halfAngleCosine
const h = 2.6
await check(
  'CSG slant',
  slant,
  [
    [x, y, cap + h, 0],
    [x, y, cap + 10, 1],
  ],
  [
    Math.max(planar, Math.hypot(t, h)) - node.radius,
    cap + Math.sqrt(node.radius ** 2 - t ** 2),
  ]
)
await check(
  'rolling slant',
  spherical(slant),
  [
    [x, y, cap + h, 0],
    [x, y, cap + 10, 1],
  ],
  [
    Math.hypot(planar, h) - node.radius,
    cap + Math.sqrt(node.radius ** 2 - planar ** 2),
  ]
)

const base = boss.nodes.find((node) => node.op === 'union')
assert(base, 'Missing boss union')
const [bx, by] = [0, 1].map(
  (i) =>
    base.curves.reduce((sum, [, point]) => sum + point[i], 0) /
    base.curves.length
)
await check(
  'CSG with boss',
  boss,
  [apex, ray, [bx, by, 25, 1]],
  [0, csgHeight, 23]
)
