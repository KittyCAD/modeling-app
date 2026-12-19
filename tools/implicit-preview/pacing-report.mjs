import assert from 'node:assert/strict'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const root = process.argv[2]
assert.ok(root, 'Pass the pacing results directory')
const read = async (file) =>
  JSON.parse(await readFile(path.join(root, file), 'utf8'))
const percentile = (values, p) => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
  return sorted.length ? sorted[Math.ceil(sorted.length * p) - 1] : null
}
const metric = (values) => ({
  count: values.filter(Number.isFinite).length,
  p50: percentile(values, 0.5),
  p95: percentile(values, 0.95),
})
function longFrame(sample) {
  const frames = sample.pacing?.frames || []
  return frames.find(
    (frame, i) => i && frame.timestamp - frames[i - 1].timestamp >= 500
  )
}
function stages(rows) {
  const result = {}
  for (const name of [
    'executionMs',
    'receiveMs',
    'submitMs',
    'traceDrawMs',
    'completeMs',
    'presentationMs',
  ]) {
    result[name] = metric(rows.map((row) => row[name]))
  }
  result.afterSubmissionMs = metric(
    rows.map((row) =>
      Number.isFinite(row.presentationMs)
        ? row.presentationMs - row.submitMs
        : null
    )
  )
  result.captureProxyMs = metric(
    rows.map((row) => row.screenshotProxy?.receivedAfterEditCallMs)
  )
  return result
}
const output = { runs: {}, dom: {} }
for (const item of await readdir(root, { withFileTypes: true })) {
  if (item.isDirectory()) {
    let report
    try {
      report = await read(path.join(item.name, 'report.json'))
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error
      }
      continue
    }
    const field = report.samples.filter((s) => s.mode === 'field')
    if (!field.length) {
      continue
    }
    assert.deepEqual(report.errors, [])
    assert.ok(field.every((s) => s.status === 'ok' && s.nativeSolids === 0))
    const warm = field.filter((s) => s.key.startsWith('edit-'))
    assert.equal(warm.length, report.runs)
    const long = field.find(longFrame)
    output.runs[item.name] = {
      browser: report.browser,
      gpu: report.gpu,
      disabledPacing: report.disabledPacing,
      trace: report.trace,
      capture: report.capture,
      legacyScreenshot: report.legacyScreenshot,
      initialWaitMs: report.initialWaitMs,
      first: stages(field.filter((s) => s.key === 'first')),
      warm: stages(warm),
      firstEight: stages(warm.slice(0, 8)),
      remaining: stages(warm.slice(8)),
      warmCallbacksAbove1500Ms: warm.filter((s) => s.completeMs > 1500).length,
      warmPresentationsAbove1500Ms: warm.filter((s) => s.presentationMs > 1500)
        .length,
      visibleFocusedThroughoutSamples: report.monitor
        ? field.every((s) =>
            [s.pacing.start, ...s.pacing.changes, s.pacing.end].every(
              (state) => state.visibility === 'visible' && state.focused
            )
          )
        : null,
      firstLongAnimationInterval: long
        ? {
            edit: long.key,
            endedAtPageMs: longFrame(long).callbackMs,
          }
        : null,
    }
  } else if (/^dom-.*\.json$/.test(item.name)) {
    const report = await read(item.name)
    const intervals = report.frames
      .slice(1)
      .map((f, i) => f.timestamp - report.frames[i].timestamp)
    output.dom[item.name] = {
      paint: report.paint,
      disabledPacing: report.disabledPacing || [],
      frames: report.frames.length,
      intervalsMs: metric(intervals),
      longestMs: intervals.length ? Math.max(...intervals) : null,
      intervalsAbove500Ms: intervals.filter((ms) => ms >= 500).length,
      states: [report.start, ...report.changes, report.end],
    }
  }
}
await writeFile(
  path.join(root, 'pacing-summary.json'),
  `${JSON.stringify(output, null, 2)}\n`
)
