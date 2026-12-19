// Summarize only matched frames. Do not impute missing presentation from submission.
import { readFile, writeFile } from 'node:fs/promises'
import { PNG } from 'pngjs'
import assert from 'node:assert/strict'

const dir = process.argv[2]
const report = JSON.parse(await readFile(`${dir}/report.json`, 'utf8'))
assert.deepEqual(report.errors, [])
const quantile = (values, q) =>
  values.length
    ? values.slice().sort((a, b) => a - b)[Math.ceil(values.length * q) - 1]
    : null
const stats = (values) => ({
  count: values.length,
  p50: quantile(values, 0.5),
  p95: quantile(values, 0.95),
})
const summary = {
  browser: report.browser,
  gpu: report.gpu,
  unpaced: report.unpaced,
  disabledPacing: report.disabledPacing,
  trace: report.trace,
  capture: report.capture,
  startupMs: report.startupMs,
  modes: {},
}
const byMode = {}
for (const mode of ['field', 'native']) {
  const rows = report.samples.filter(
    (s) => s.mode === mode && s.key.startsWith('edit-')
  )
  if (!rows.length) {
    continue
  }
  assert.equal(rows.length, report.runs)
  byMode[mode] = rows
  const first = report.samples.find((s) => s.mode === mode && s.key === 'first')
  const metrics = {}
  for (const key of [
    'queueMs',
    'executionMs',
    'encodeMs',
    'workerRoundTripMs',
    'bindingMs',
    'bytes',
    'receiveMs',
    'base64Bytes',
    'base64Ms',
    'prepareMs',
    'submitMs',
    'completeMs',
    'presentationMs',
  ]) {
    metrics[key] = stats(rows.map((s) => s[key]).filter(Number.isFinite))
  }
  const matched = rows.filter((s) => Number.isFinite(s.presentationMs))
  metrics.afterSubmissionMs = stats(
    matched.map((s) => s.presentationMs - s.submitMs)
  )
  metrics.firstBoreMs = stats(
    matched
      .filter((s) => Number(s.key.slice(5)) < 2 * Math.ceil(report.runs / 4))
      .map((s) => s.presentationMs)
  )
  metrics.lastBoreMs = stats(
    matched
      .filter((s) => Number(s.key.slice(5)) >= 2 * Math.ceil(report.runs / 4))
      .map((s) => s.presentationMs)
  )
  const counts = rows.map((s) => s.nativeSolids)
  if (mode === 'field') {
    assert.equal(Math.max(...counts), 0)
  } else {
    assert.ok(Math.min(...counts) > 0)
  }
  summary.modes[mode] = {
    firstPresentationMs: first.presentationMs,
    metrics,
    nativeSolids: [Math.min(...counts), Math.max(...counts)],
  }
}
if (byMode.field && byMode.native) {
  const pairs = []
  for (const [i, field] of byMode.field.entries()) {
    const native = byMode.native[i]
    assert.equal(native.key, field.key)
    const read = async (mode) =>
      PNG.sync.read(await readFile(`${dir}/${field.key}-${mode}.png`))
    const a = await read('field'),
      b = await read('native')
    assert.equal(a.width, b.width)
    assert.equal(a.height, b.height)
    let union = 0,
      mismatch = 0
    for (let y = 40; y < a.height; y++) {
      for (let x = 0; x < a.width; x++) {
        const idx = 4 * (y * a.width + x)
        assert.ok(
          !(
            a.data[idx] > 240 &&
            a.data[idx + 1] < 240 &&
            a.data[idx + 2] > 240
          ),
          'ray step limit reached'
        )
        const left = a.data[idx] < 215,
          right = b.data[idx] < 215
        if (left || right) {
          union++
        }
        if (left !== right) {
          mismatch++
        }
      }
    }
    assert.ok(union > 10000 && mismatch / union < 0.01)
    pairs.push({
      key: field.key,
      maskDelta: mismatch / union,
      ratio:
        native.presentationMs && field.presentationMs
          ? native.presentationMs / field.presentationMs
          : null,
    })
  }
  summary.pairs = {
    maxMaskDelta: Math.max(...pairs.map((x) => x.maskDelta)),
    speedups: stats(pairs.map((x) => x.ratio).filter(Number.isFinite)),
  }
}
console.log(JSON.stringify(summary, null, 2))
await writeFile(`${dir}/summary.json`, JSON.stringify(summary, null, 2))
