import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

const runs = process.argv.slice(2)
assert.ok(runs.length, 'Supply editor result directories')

async function read(dir, name, optional = false) {
  try {
    return JSON.parse(await readFile(join(dir, name), 'utf8'))
  } catch (error) {
    if (!optional || error.code !== 'ENOENT') throw error
    return {}
  }
}

function statistics(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
  const half = Math.floor(sorted.length / 2)
  return {
    n: sorted.length,
    median: sorted.length
      ? sorted.length % 2
        ? sorted[half]
        : (sorted[half - 1] + sorted[half]) / 2
      : null,
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1] ?? null,
    min: sorted[0] ?? null,
    max: sorted.at(-1) ?? null,
  }
}

const compared = []
for (const dir of runs) {
  const run = await read(dir, 'smoke.json')
  const native = run.mode === 'native'
  const selectable = run.mode === 'implicit-selectable'
  const geometry = await read(
    dir,
    native ? 'geometry.json' : 'field-verification.json',
    true
  )
  const boundary = await read(dir, 'selection-verification.json', true)
  const [connection] = run.webSockets
  const changedConnection =
    run.webSockets.length !== 1 ||
    (typeof connection === 'object' && connection.field !== !native)
  const samples = run.samples.map((row) => {
    const clear = row.commands.clear
    const [from, to] = row.wireRange
    const raw = run.events.slice(from, to)
    const fieldReplies = raw.filter(
      (event) => event.implicitType === 'implicit_snapshot_result'
    )
    const selectionReplies = raw.filter(
      (event) => event.implicitType === 'implicit_selection_glb_result'
    )
    const selectionRequests = raw.filter(
      (event) => event.request === 'implicit_selection_glb'
    ).length
    const nativeSolids = [...fieldReplies, ...selectionReplies].map(
      (event) => event.nativeSolids
    )
    const end = row.events.find((event) => event.kind === 'execution-end')
    const changed =
      row.before.generation !== row.after.generation ||
      row.before.implicitToken !== row.after.implicitToken
    const fieldKey = row.boundary?.filename
    const verified = native
      ? geometry[row.key]?.status === 'verified'
      : Boolean(geometry[fieldKey])
    const selectionMeshVerified = selectable
      ? boundary[row.key]?.status === 'verified'
      : null
    const glb = selectable ? row.selectionGlb : row.nativeGlb
    const currentSelectionTiming = row.after.implicitSelection
    const installedAt = currentSelectionTiming?.installedAt
    const installedThisEdit =
      Number.isFinite(installedAt) && installedAt >= row.start
    const rendererTime = (at) =>
      installedThisEdit && Number.isFinite(at) ? at - row.start : null
    const parseStart = selectable
      ? rendererTime(currentSelectionTiming?.receivedAt)
      : glb?.loadStartedMs
    const parseEnd = selectable
      ? rendererTime(currentSelectionTiming?.parsedAt)
      : glb?.parsedMs
    const click = row.click
    const ready = row.selectableObservedMs
    const failures = []
    if (changedConnection) failures.push('connection')
    if (!row.screenshot.correct || !row.cameraStable) failures.push('pixels')
    if (!verified) failures.push('geometry')
    if (selectable && !selectionMeshVerified) failures.push('selection mesh')
    if (run.mode === 'implicit' && selectionRequests)
      failures.push('field-only selection request')
    if (
      run.measureClick &&
      (native || selectable) &&
      !Number.isFinite(click?.observedMs)
    )
      failures.push('click')
    if (
      !native &&
      (nativeSolids.some((count) => count !== 0) ||
        (changed && !fieldReplies.length))
    ) {
      failures.push('implicit solid count')
    }
    if (changed && native && !row.commands.glb.some((item) => item.success))
      failures.push('native GLB')
    if (changed && selectable && (!row.selectionGlb || !row.after.selectable))
      failures.push('implicit GLB')
    return {
      key: row.key,
      transition: row.key.replace(/-\d+$/, ''),
      changed,
      changedConnection,
      executionVerified: !changedConnection && row.after.failed === false,
      geometryVerified: verified,
      pixelsVerified: row.screenshot.correct,
      cameraStable: row.cameraStable,
      selectionMeshVerified,
      clickedFaceVerified: Number.isFinite(click?.observedMs),
      failures,
      nativeSolids,
      fieldReplies: fieldReplies.length,
      selectionRequests,
      reusedTokenWithNewInstall: selectable && !changed && installedThisEdit,
      clear,
      cuts: row.commands.subtract,
      measurements: {
        executionEndMs: end?.ms ?? null,
        fieldReplyMs: row.snapshotReplyMs ?? null,
        fieldSubmissionMs: row.fieldSubmissionMs ?? null,
        correctDrawMs: row.correctCompositorDraw?.drawMs ?? null,
        traceImageEventMs: row.correctTraceScreenshot?.captureEventMs ?? null,
        presentationMs: row.presentationMs ?? null,
        pngWitnessMs: row.screenshotWitnessMs ?? null,
        glbBytes: glb?.bytes ?? null,
        glbPayloadBytes: glb?.payloadBytes ?? null,
        glbBuildMs: glb?.buildMs ?? null,
        glbRoundTripMs: glb?.requestToReplyMs ?? null,
        glbParseMs:
          Number.isFinite(parseEnd) && Number.isFinite(parseStart)
            ? parseEnd - parseStart
            : null,
        glbInstalledMs: rendererTime(installedAt),
        selectableMs: ready ?? null,
        clickMs: click?.observedMs ?? null,
        editToDelayedClickMs: click?.editToClickObservedMs ?? null,
        settlementMs: row.settlementObservedMs ?? null,
      },
    }
  })
  const transitions = {}
  for (const transition of new Set(
    samples.map((sample) => sample.transition)
  )) {
    const measured = samples.filter(
      (sample) => sample.transition === transition
    )
    const accepted = measured.filter((sample) =>
      sample.failures.every((failure) => failure === 'click')
    )
    const keys = Object.keys(measured[0].measurements)
    transitions[transition] = {
      samples: measured.length,
      verified: accepted.length,
      clickedFacesVerified: accepted.filter(
        (sample) => sample.clickedFaceVerified
      ).length,
      statistics: Object.fromEntries(
        keys.map((key) => [
          key,
          statistics(accepted.map((sample) => sample.measurements[key])),
        ])
      ),
    }
  }
  compared.push({
    dir,
    mode: run.mode,
    holes: run.cold?.expected?.count ?? null,
    workload: run.workload,
    repeats: run.repeats,
    tracePresentation: run.tracePresentation ?? true,
    changedConnection,
    failure: run.failure ?? null,
    cold: {
      settlementMs: run.cold?.observedSettledMs ?? null,
      geometryVerified: native
        ? geometry.cold?.status === 'verified'
        : Boolean(geometry[run.cold?.boundary?.filename]),
      selectionMeshVerified: selectable
        ? boundary.cold?.status === 'verified'
        : null,
      pixelsVerified: run.cold?.screenshot?.correct ?? false,
    },
    transitions,
    samples,
  })
}
console.log(JSON.stringify(compared, null, 2))
