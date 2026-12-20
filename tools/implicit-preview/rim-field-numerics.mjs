// Compute numerical probes of the real packed rim texture and WGSL field.
import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { measureField } from './field-probes.mjs'

const input = process.argv[2]
assert(input, 'Usage: rim-field-numerics.mjs RIM-FIELD-JSON')
const snapshot = JSON.parse(await readFile(input, 'utf8'))
const [body] = snapshot.version === 1 ? [snapshot] : snapshot.bodies
const [base, bore, rim] = body.nodes
assert.deepEqual(
  body.nodes.map(({ op }) => op),
  ['base', 'subtract', 'rim']
)
assert.deepEqual(body.bounds, [
  [-40, -25, 0],
  [40, 25, 12],
])
assert.equal(base.length, 12)
assert.equal(bore.curves[0][0], 'circle')
assert.deepEqual(rim.axis, [0, 0, 1])
assert.deepEqual(rim.origin, [-36, -22.5, 12 - rim.radius])
const boreRadius = bore.curves[0][2]
const major = boreRadius + rim.radius
assert.equal(rim.major, major)
const spine = 12 - rim.radius
const toolEnd = bore.origin[2] + bore.length * bore.normal[2]
const toolLow = Math.min(bore.origin[2], toolEnd)
const toolHigh = Math.max(bore.origin[2], toolEnd)
assert(toolLow < 0 && toolHigh > 12, 'Expected a through-cut')

const probes = []
for (const a of [0, Math.PI / 11, 1.3, Math.PI, 5.3]) {
  for (const r of [
    0,
    0.5 * boreRadius,
    boreRadius - 0.007,
    boreRadius + 0.007,
    boreRadius + 0.21 * rim.radius,
    boreRadius + 0.74 * rim.radius,
    major + 0.01,
    major + 0.5,
  ]) {
    for (const z of [
      -0.05,
      0.05,
      6,
      spine - 0.04,
      spine + 0.23 * rim.radius,
      spine + 0.63 * rim.radius,
      11.999,
      12.05,
    ]) {
      probes.push([-36 + r * Math.cos(a), -22.5 + r * Math.sin(a), z, 0])
    }
  }
}
const rays = [
  boreRadius + 0.02 * rim.radius,
  boreRadius + 0.3 * rim.radius,
  boreRadius + 0.9 * rim.radius,
  major + 0.1,
]
const points = [...probes, ...rays.map((r) => [-36 + r, -22.5, 12.1, 1])]

const measured = await measureField(snapshot, points)
const signedProduct = (x, y) =>
  Math.hypot(Math.max(0, x), Math.max(0, y)) + Math.min(0, Math.max(x, y))
let maxErrorMm = 0
for (const [i, [x, y, z]] of probes.entries()) {
  const radial = Math.hypot(x + 36, y + 22.5)
  const box = signedProduct(
    signedProduct(Math.abs(x) - 40, Math.abs(y) - 25),
    Math.abs(z - 6) - 6
  )
  const cylinder = signedProduct(
    radial - boreRadius,
    Math.max(toolLow - z, z - toolHigh)
  )
  const trim =
    Math.hypot(Math.max(major - radial, 0), Math.max(z - spine, 0)) - rim.radius
  const oracle = Math.max(box, -cylinder, trim)
  const error = Math.abs(oracle - measured[i])
  maxErrorMm = Math.max(maxErrorMm, error)
  assert(
    error < 0.00005,
    JSON.stringify({ point: probes[i], oracle, shader: measured[i] })
  )
  if (z > 0 && z < 12) {
    const boundary =
      z <= spine
        ? boreRadius
        : major - Math.sqrt(rim.radius ** 2 - (z - spine) ** 2)
    if (Math.abs(radial - boundary) > 0.00005) {
      assert.equal(
        measured[i] < 0,
        radial > boundary,
        'Rounded-rim material sign'
      )
    }
  }
}
const rayHits = rays.map((radial, i) => {
  const radialGap = Math.max(major - radial, 0)
  const axial = (radius) => Math.sqrt(radius ** 2 - radialGap ** 2)
  const expected = spine + axial(rim.radius)
  const hit = measured[probes.length + i]
  // The viewport accepts |d| < 0.0005 mm. Convert that field tolerance to
  // an axial tolerance, since nearly tangent rays have a smaller gradient.
  const upper = Math.min(12.0005, spine + axial(rim.radius + 0.0005))
  assert(
    hit >= expected - 0.00005 && hit <= upper + 0.00005,
    JSON.stringify({ radial, expected, hit })
  )
  return { radial, expected, hit }
})
console.log(
  JSON.stringify({ probeCount: probes.length, maxErrorMm, rayHits }, null, 2)
)
