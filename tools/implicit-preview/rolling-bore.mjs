// Engine probes from stopped_bore.py or rolling_supports.py.
import assert from 'node:assert/strict'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { measureField } from './field-probes.mjs'
import { startWorker } from './worker.mjs'

const folders = process.argv.slice(2)
assert(folders.length, 'Pass one or more implicit replay directories')
const worker = await startWorker(
  process.env.IMPLICIT_ENGINE ?? '../engine/target/release/examples/implicit'
)
try {
  for (const [i, folder] of folders.entries()) {
    const read = (name) => readFile(join(folder, name), 'utf8')
    const source = await read('main.kcl')
    const result = JSON.parse(await read('result.json'))
    const { replay_points: points } = JSON.parse(await read('job.json'))
    assert(
      result.status === 'solid' &&
        !result.fallback &&
        !result.native_constructions
    )
    const [reference] = Object.values(result.replay.field_samples_mm)
    assert(points.length > 0 && points.length === reference.length)
    const { nativeSolids, payload } = await worker.run({
      source,
      revision: i + 1,
      mode: 'field',
    })
    assert.equal(nativeSolids, 0)
    const packet = JSON.parse(Buffer.from(payload, 'base64').toString())
    assert.equal(packet.nodes.at(-1).op, 'rollingBore')
    const measured = await measureField(
      packet,
      points.map((p) => [...p, 0])
    )
    assert.equal(measured.length, points.length)
    let worst = 0
    for (const [index, d] of measured.entries()) {
      worst = Math.max(worst, Math.abs(reference[index] - d))
      if (Math.abs(reference[index]) > 0.0005)
        assert(d * reference[index] > 0, 'Incorrect bore sign')
    }
    console.log({ folder, samples: points.length, worst })
    assert(worst < 0.00005)
    const name = source.includes('edgeId(') ? 'rolling-stop' : 'rolling-bore'
    await mkdir('target/implicit-fixtures', { recursive: true })
    await writeFile(
      'target/implicit-fixtures/' + name + '.json',
      JSON.stringify(packet)
    )
  }
} finally {
  await worker.close()
}
