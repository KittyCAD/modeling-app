// Generate the three ZDS fixture views from the real Engine worker. Compare
// the rounded GPU field with the same KCL's Engine replay from rolling_supports.py.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { measureField } from './field-probes.mjs'
import { startWorker } from './worker.mjs'

const replay = process.argv[2]
assert(replay, 'Pass the skew/implicit folder produced by rolling_supports.py')
const read = (name) => readFile(join(replay, name), 'utf8')
const source = await read('main.kcl')
const fixture = await readFile(
  '../engine/assets/tests/api/kcl/implicit/05c-skew-union.kcl',
  'utf8'
)
assert.equal(source, fixture)
const { replay_points: points } = JSON.parse(await read('job.json'))
const result = JSON.parse(await read('result.json'))
assert.equal(result.status, 'solid')
assert(!result.native_constructions && !result.fallback)
const [reference] = Object.values(result.replay.field_samples_mm)
assert.equal(points.length, reference.length)
assert(points.length > 0)
const worker = await startWorker(
  process.env.IMPLICIT_ENGINE ?? '../engine/target/release/examples/implicit'
)
const directory = 'target/implicit-fixtures'
await mkdir(directory, { recursive: true })
let rounded
try {
  for (const [index, [name, kcl]] of [
    ['skew', source],
    ['skew-sharp', source.split('selected =')[0]],
    ['skew-edit', source.replace('radius = 2)', 'radius = 1)')],
  ].entries()) {
    const { payload, nativeSolids, bytes } = await worker.run({
      revision: index + 1,
      source: kcl,
      mode: 'field',
    })
    assert.equal(nativeSolids, 0)
    const data = Buffer.from(payload, 'base64')
    const packet = JSON.parse(data.toString())
    const last = packet.nodes.at(-1)
    assert.equal(last.op, index === 1 ? 'union' : 'rollingUnion')
    if (index !== 1) assert.equal(last.radius, index === 0 ? 2 : 1)
    if (index === 0) rounded = packet
    await writeFile(join(directory, name + '.json'), data)
    console.log(name, bytes, 'bytes')
  }
} finally {
  await worker.close()
}
// The two loops exchange under half a turn around Y. The unselected
// intersection and the four symmetric cap centres must remain on the surface.
const x = Math.sqrt(14 ** 2 - 2 ** 2)
const z = Math.sqrt(3) * x + 12
const controls = [
  [x, 2, z],
  [-x, 2, -z],
  [0, 0, 50],
  [0, 0, -50],
  [30, 2, 30 * Math.sqrt(3)],
  [-30, 2, -30 * Math.sqrt(3)],
]
const measured = await measureField(
  rounded,
  [...points, ...controls].map((p) => [...p, 0])
)
assert.equal(measured.length, points.length + controls.length)
const [selected, ...unchanged] = measured.splice(points.length)
assert(selected < -0.001, 'Selected join stayed sharp')
assert(
  unchanged.every((d) => Math.abs(d) < 0.00005),
  'Other join or caps moved'
)
let worst = 0
for (const [i, value] of measured.entries()) {
  worst = Math.max(worst, Math.abs(value - reference[i]))
  if (Math.abs(reference[i]) > 0.0005)
    assert(value * reference[i] > 0, 'Off-surface sign changed')
}
assert(worst < 0.00005, 'Rolling field disagrees with Engine')
console.log({ samples: measured.length, maxErrorMm: worst })
