// Run from rust/ after building the example and generating --target web bindings
// in target/history-js. Run each measurement in a fresh Node process.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const dir = resolve('target/history-js')
const p = await import(pathToFileURL(`${dir}/history_probe.js`))
const wasm = await p.default({
  module_or_path: await readFile(`${dir}/history_probe_bg.wasm`),
})
const fs = { exists: async () => false, getAllFiles: async () => [] }
const [arm, nText] = process.argv.slice(2)
if (arm === 'verify') {
  const [fresh, chunkFresh, cached, chunkCached] = await p.cache_pair(fs)
  assert.deepStrictEqual(chunkFresh, fresh)
  assert.deepStrictEqual(chunkCached, cached)
  assert(fresh.exec_outcome.operations.map[0].length > 0)
  assert(fresh.exec_outcome.engineSceneGeneration > 0)
  assert.equal(
    cached.exec_outcome.engineSceneGeneration,
    fresh.exec_outcome.engineSceneGeneration
  )
  assert.deepStrictEqual(
    cached.exec_outcome.operations,
    fresh.exec_outcome.operations
  )
  for (const [n, large] of [
    [0, false],
    [1, true],
    [25000, false],
    [25000, true],
  ]) {
    await p.prepare(fs, n, large)
    const expected = p.reference()
    const parse = JSON.parse
    let batches = 0,
      singles = 0
    JSON.parse = (text, ...args) => {
      if (text[0] === '[') {
        assert(Buffer.byteLength(text) <= 256 * 1024)
        batches++
      } else if (text.startsWith('{"type":"StdLibCall"')) {
        assert(Buffer.byteLength(text) > 256 * 1024)
        singles++
      }
      return parse(text, ...args)
    }
    try {
      assert.deepStrictEqual(p.handoff(true), expected)
    } finally {
      JSON.parse = parse
    }
    if (n === 25000) assert(batches > 2)
    assert.equal(singles, !large ? 0 : n === 1 ? 1 : 6)
  }
  console.log(
    'Verified fresh and cached deltas, empty modules, multiple chunks/modules and oversized rows'
  )
} else {
  assert(['baseline', 'chunks'].includes(arm))
  const n = Number(nText)
  await p.prepare(fs, n, false)
  global.gc?.()
  const mib = () => wasm.memory.buffer.byteLength / 2 ** 20
  const preMiB = mib()
  const start = performance.now()
  const result = p.handoff(arm === 'chunks')
  const ms = performance.now() - start
  const peakMiB = mib()
  const { map } = result.exec_outcome.operations
  assert.deepEqual(Object.keys(map), ['0', '9', '17'])
  for (const key of [0, 9, 17]) {
    const count =
      key === 9 ? Math.floor(n / 8) : key === 0 ? n - Math.floor(n / 8) : 0
    assert.equal(map[key].length, count)
    for (let i = 0; i < count; ++i) {
      assert.equal(map[key][i].name, `synthetic${key}_${i}`)
    }
  }
  console.log(
    JSON.stringify({
      arm,
      n,
      preMiB,
      peakMiB,
      ms,
      maxRSSMiB: process.resourceUsage().maxRSS / 1024,
    })
  )
}
