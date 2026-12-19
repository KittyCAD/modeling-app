import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { zstdDecompressSync } from 'node:zlib'
import { startWorker } from './worker.mjs'

test('preview worker validates requests, isolates modes and recovers after KCL errors', async () => {
  const worker = await startWorker(
    process.env.IMPLICIT_ENGINE || '../engine/target/release/examples/implicit'
  )
  try {
    const source = await readFile('target/implicit-fixtures/one.kcl', 'utf8')
    const req = { source, revision: 1, mode: 'field' }
    await assert.rejects(
      worker.run({ ...req, mode: 'unknown' }),
      /Invalid edit/
    )
    await assert.rejects(
      worker.run({ ...req, source: 'x'.repeat(256 * 1024) }),
      /Source too large/
    )
    const first = worker.run(req)
    await assert.rejects(worker.run(req), /Overlapping/)
    const result = await first
    assert.equal(result.nativeSolids, 0)
    const field = JSON.parse(Buffer.from(result.payload, 'base64').toString())
    assert.equal(field.revision, 1)
    assert.equal(field.nodes[1].curves[0][2], 1)
    const invalid = await worker.run({ ...req, source: 'bad = (', revision: 2 })
    assert.equal(invalid.error.kind, 'execution')
    assert.equal(invalid.bytes, 0)
    assert.equal(invalid.payload, '')
    const native = await worker.run({ ...req, mode: 'native', revision: 3 })
    assert.ok(native.nativeSolids > 0)
    const raw = zstdDecompressSync(Buffer.from(native.payload, 'base64'))
    assert.equal(raw.length, native.rawBytes)
    assert.match(raw.subarray(0, 30).toString(), /3D Geometry File Format/)
    const changed = await worker.run({
      ...req,
      source: source.replace('[-35,', '[-34.6,'),
      revision: 4,
    })
    assert.equal(changed.nativeSolids, 0)
    const edited = JSON.parse(Buffer.from(changed.payload, 'base64').toString())
    assert.equal(edited.revision, 4)
    assert.ok(Math.abs(edited.nodes[1].curves[0][2] - 1.4) < 1e-7)
  } finally {
    await worker.close()
  }
})
