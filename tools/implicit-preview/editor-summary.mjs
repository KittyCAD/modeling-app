// Report independent clocks and leave unavailable presentation values null.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

const dir = process.argv[2]
assert.ok(dir, 'Provide an editor results directory')
const read = async (name) =>
  JSON.parse(await readFile(path.join(dir, name), 'utf8'))
const report = await read('smoke.json')
const geometry = await read('geometry.json')
// The recorder saves partial evidence in finally, even on timeout.
const cases = {
  smoke: ['smoke-radius'],
  pair: ['first', 'last'],
  full: ['first', 'last', 'unchanged', 'comment', 'append', 'delete'],
}
const expectedKeys =
  report.workload === 'smoke'
    ? cases.smoke
    : Array.from({ length: report.repeats }, (_, i) =>
        cases[report.workload].map((name) => `${name}-${i + 1}`)
      ).flat()
assert.deepEqual(
  report.samples.map((s) => s.key),
  expectedKeys,
  'Incomplete editor run'
)
assert.equal(
  report.webSockets.length,
  1,
  'Editor connection changed during the run'
)
const p = (values, q) => {
  const ordered = values.filter(Number.isFinite).sort((a, b) => a - b)
  return ordered.length ? ordered[Math.ceil(q * ordered.length) - 1] : null
}
const metrics = (values) => {
  const finite = values.filter(Number.isFinite)
  return {
    count: finite.length,
    min: finite.length ? Math.min(...finite) : null,
    max: finite.length ? Math.max(...finite) : null,
    p50: p(finite, 0.5),
    p95: p(finite, 0.95),
  }
}
const samples = report.samples.map((s) => {
  const queue = s.events.find((event) => event.kind === 'requested-or-queued')
  const start = s.events.find((event) => event.kind === 'execution-start')
  const finish = s.events.find((event) => event.kind === 'execution-end')
  const viewSettled = s.events.find(
    (event) =>
      event.kind === 'view-settled' &&
      event.ms >= (finish?.ms ?? queue?.ms ?? Infinity)
  )
  const [from, to] = s.wireRange
  const raw = report.events.slice(from, to)
  const batches = raw.filter(
    (event) => event.request === 'modeling_cmd_batch_req'
  )
  const clearRequests = raw.filter(
    (event) =>
      event.direction === 'sent' &&
      event.types.some(
        (type) => type === 'scene_clear_all' || type === 'set_kcl_version'
      )
  )
  const checkedReset = clearRequests.filter((request) =>
    raw.some(
      (event) =>
        event.direction === 'received' &&
        event.success &&
        event.id?.replaceAll('-', '') === request.id?.replaceAll('-', '')
    )
  )
  return {
    name: s.key,
    case: s.key.replace(/-\d+$/, ''),
    generation: [s.before.generation, s.after.generation],
    revision: [s.before.revision, s.after.revision],
    commands: s.commands,
    batchModes: {
      fullResponses: batches.filter((request) => request.responses === true)
        .length,
      aggregate: batches.filter((request) => request.responses === false)
        .length,
      unspecified: batches.filter((request) => request.responses === undefined)
        .length,
    },
    acknowledgedResets: checkedReset.length,
    geometry: geometry[s.key]?.status,
    cameraStable: s.cameraStable,
    inputToQueueMs: queue?.ms ?? null,
    inputToExecutionMs: start?.ms ?? null,
    inputToExecutionEndMs: finish?.ms ?? null,
    inputToViewSettledMs: viewSettled?.ms ?? null,
    executionMs: start && finish ? finish.ms - start.ms : null,
    inputToFirstCommandMs: s.firstCommandMs ?? null,
    inputToBeginMs: s.beginCommandMs ?? null,
    inputToSettlementObservedMs: s.settlementObservedMs,
    presentationMs: s.presentationMs,
    selectableObservedMs: s.selectableObservedMs,
    loadedGeneration: s.after.loadedGeneration,
    selectableAtSettlement: s.after.selectable,
    finalExportFailed: s.after.loadFailed,
    finalPixelsVerified: s.screenshot.correct,
    traceCounts: s.traceCounts,
    verifiedPresentationKind: s.shown?.kind ?? null,
  }
})
const timings = [
  'inputToQueueMs',
  'inputToExecutionMs',
  'inputToExecutionEndMs',
  'inputToViewSettledMs',
  'executionMs',
  'inputToFirstCommandMs',
  'inputToBeginMs',
  'inputToSettlementObservedMs',
  'presentationMs',
  'selectableObservedMs',
]
const byCase = {}
for (const name of new Set(samples.map((sample) => sample.case))) {
  const rows = samples.filter((sample) => sample.case === name)
  byCase[name] = {
    samples: rows.length,
    verifiedGeometry: rows.filter((sample) => sample.geometry === 'verified')
      .length,
    timings: Object.fromEntries(
      timings.map((kind) => [kind, metrics(rows.map((row) => row[kind]))])
    ),
  }
}
const sent = report.events.filter((event) => event.direction === 'sent')
const orderedCounts = (values) =>
  Object.fromEntries(
    [...new Set(values)]
      .sort()
      .map((name) => [name, values.filter((value) => value === name).length])
  )
const summary = {
  cold: { ...report.cold, geometry: geometry.cold?.status },
  nativeConnections: report.webSockets.map((address) => {
    const url = new URL(address)
    return url.origin + url.pathname
  }),
  wireOverview: {
    requests: orderedCounts(sent.map((event) => event.request)),
    commands: orderedCounts(sent.flatMap((event) => event.types)),
    compressedReplies: report.events.filter((event) => event.compressed).length,
  },
  samples,
  byCase,
}
await writeFile(
  path.join(dir, 'summary.json'),
  `${JSON.stringify(summary, null, 2)}\n`
)
for (const row of samples) {
  console.log(
    row.name,
    row.geometry,
    row.generation.join('→'),
    row.commands.clear,
    row.commands.subtract,
    row.commands.single,
    row.commands.batches,
    row.commands.batchedCommands,
    row.executionMs,
    row.presentationMs
  )
}
