// Opt-in benchmark for the real local editor, browser WASM, and Engine WebSocket.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { zstdDecompressSync } from 'node:zlib'
import { chromium } from '@playwright/test'
import { decode } from '@msgpack/msgpack'
import { attachEditorBenchmark } from './editor-browser.mjs'
import { editorTrace, classifyImage } from './editor-trace.mjs'

const origin = new URL(process.env.ZDS_URL || 'http://127.0.0.1:5190')
const engine = new URL(
  process.env.EDITOR_ENGINE_WS || 'ws://127.0.0.1:8092/ws/modeling/commands'
)
const out = process.argv[2]
const local = new Set(['127.0.0.1', 'localhost', '[::1]'])
assert.ok(out && origin.protocol === 'http:' && local.has(origin.hostname))
assert.ok(engine.protocol === 'ws:' && local.has(engine.hostname))
const isEngine = (url) =>
  url.origin === engine.origin && url.pathname === engine.pathname

const workload = process.env.EDITOR_WORKLOAD || 'smoke'
assert.ok(['smoke', 'ten', 'pair', 'full'].includes(workload))
const useImplicit = process.env.EDITOR_MODE === 'implicit'
const repeats = Number(process.env.EDITOR_REPEATS || '1')
assert.ok(Number.isSafeInteger(repeats) && repeats >= 1)
const requireLoaded = process.env.EDITOR_ALLOW_EXPORT_FAILURE !== '1'
const fixtureDir =
  process.env.EDITOR_INPUTS || '../implicit-results/phase-6b1b-cache'
const source = await readFile(
  workload === 'smoke'
    ? 'target/implicit-fixtures/one.kcl'
    : `${fixtureDir}/base.kcl`,
  'utf8'
)
const project = '/documents/implicit-editor-benchmark'
const seedUrl = new URL('/__implicit_editor_seed__', origin)
const editorUrl = new URL(`/local/${encodeURIComponent(project)}`, origin)
await mkdir(out, { recursive: true })
const report = {
  mode: useImplicit ? 'implicit' : 'native',
  workload,
  repeats,
  requireLoaded,
  blocked: [],
  logs: [],
  webSockets: [],
  events: [],
  samples: [],
}
const fields = new Map()
const hostTime = () => performance.timeOrigin + performance.now()
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN,
  headless: false,
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
})
try {
  const context = await browser.newContext({
    viewport: { width: 1300, height: 900 },
    serviceWorkers: 'block',
  })
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === origin.origin) {
      return route.continue()
    }
    report.blocked.push({ origin: url.origin, path: url.pathname })
    return route.abort()
  })
  await context.routeWebSocket(
    (url) => url.host !== origin.host && !isEngine(url),
    (socket) => {
      report.blocked.push({
        origin: new URL(socket.url()).origin,
        kind: 'websocket',
      })
      return socket.close()
    }
  )
  await context.route(seedUrl.href, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<title>Local project seed</title>',
    })
  )
  const page = await context.newPage()
  page.on('pageerror', (error) =>
    report.logs.push({ kind: 'pageerror', message: error.name })
  )
  page.on('console', (message) => {
    if (message.type() === 'error' && report.logs.length < 50) {
      report.logs.push({
        kind: message.text().includes('GLB model load failed')
          ? 'glb-load-error'
          : 'console-error',
      })
    }
  })
  page.on('websocket', (ws) => {
    if (!isEngine(new URL(ws.url()))) {
      return
    }
    report.webSockets.push(engine.origin + engine.pathname)
    ws.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string') {
        return
      }
      let request
      try {
        request = JSON.parse(payload)
      } catch {
        return
      }
      const types =
        request.requests?.map((item) => item.cmd?.type) ||
        (request.cmd?.type ? [request.cmd.type] : [])
      report.events.push({
        atMs: hostTime(),
        direction: 'sent',
        request: request.type,
        id: request.cmd_id || request.batch_id || request.request_id,
        types,
        batchIds: request.requests?.map((item) => item.cmd_id),
        responses: request.responses,
        format: request.cmd?.format?.type,
        token: request.execution_token,
      })
    })
    ws.on('framereceived', ({ payload }) => {
      const atMs = hostTime()
      const compressed =
        typeof payload !== 'string' &&
        payload.length >= 4 &&
        payload.readUInt32LE(0) === 0xfd2fb528
      let response
      try {
        response =
          typeof payload === 'string'
            ? JSON.parse(payload)
            : decode(compressed ? zstdDecompressSync(payload) : payload)
      } catch {
        return
      }
      if (response.type === 'implicit_snapshot_result') {
        fields.set(response.execution_token, response.field)
      }
      const id = ArrayBuffer.isView(response.request_id)
        ? Buffer.from(response.request_id).toString('hex')
        : response.request_id
      report.events.push({
        atMs,
        direction: 'received',
        id,
        response: response.resp?.type,
        implicitType: response.type?.startsWith('implicit_')
          ? response.type
          : undefined,
        token: response.execution_token,
        fieldBytes: response.bytes,
        nativeSolids: response.native_solids,
        reason: response.reason,
        success: response.success,
        compressed: compressed || undefined,
        errors: response.errors?.map((error) => error.error_code),
      })
    })
  })
  await page.goto(seedUrl.href)
  await page.evaluate(
    async ({ project, source }) => {
      const root = await navigator.storage.getDirectory()
      const documents = await root.getDirectoryHandle('documents', {
        create: true,
      })
      const benchmark = await documents.getDirectoryHandle(
        project.split('/').at(-1),
        { create: true }
      )
      async function write(directory, name, text) {
        const file = await directory.getFileHandle(name, { create: true })
        const stream = await file.createWritable()
        await stream.write(text)
        await stream.close()
      }
      await write(benchmark, 'main.kcl', source)
      await write(
        root,
        'settings.toml',
        [
          '[settings.modeling]',
          'use_local_renderer = true',
          'enable_ssao = false',
          'camera_projection = "orthographic"',
          '[settings.app.appearance]',
          'theme = "light"',
          '[settings.plugins]',
          'zookeeper = false',
          'cloud-sync = false',
          '',
        ].join('\n')
      )
    },
    { project, source }
  )
  const coldStartMs = hostTime()
  await page.goto(editorUrl.href, { waitUntil: 'domcontentloaded' })
  await page.bringToFront()
  await page.waitForFunction(
    () => window.app?.settings.actor.getSnapshot().matches('idle'),
    null,
    {
      timeout: 45000,
    }
  )
  let attached = false
  for (let attempt = 0; attempt < 120 && !attached; attempt++) {
    attached = await page.evaluate(attachEditorBenchmark)
    if (!attached) {
      await page.waitForTimeout(250)
    }
  }
  assert.ok(attached, 'No real local editor and native connection became ready')
  await page.waitForFunction(
    () => {
      const s = window.editorBenchmark.state()
      return (
        s.revision > 0 &&
        !s.running &&
        !s.executing &&
        (s.settled || s.loadFailed)
      )
    },
    null,
    { polling: 50, timeout: 120000 }
  )
  report.cold = {
    startMs: coldStartMs,
    observedSettledMs: hostTime() - coldStartMs,
    presentationMs: null,
    status: await page.evaluate(() => window.editorBenchmark.state()),
  }
  assert.equal(report.cold.status.failed, false, 'Cold KCL run failed')
  const assertLoaded = (status, label) => {
    if (useImplicit) {
      assert.ok(
        status.implicitToken && !status.selectable,
        `Missing unselectable field at ${label}`
      )
      const reply = report.events.find(
        (event) =>
          event.implicitType === 'implicit_snapshot_result' &&
          event.token === status.implicitToken
      )
      assert.equal(
        reply?.nativeSolids,
        0,
        `Unexpected native solids at ${label}`
      )
      return
    }
    if (requireLoaded) {
      assert.ok(
        status.selectable &&
          !status.loadFailed &&
          status.loadedGeneration === status.generation,
        `Matching GLB was not selectable at ${label}`
      )
    }
  }
  assertLoaded(report.cold.status, 'cold settlement')
  report.page = await page.evaluate(async () => {
    const { modelingViewContextsService } = await import(
      '/src/lib/kcl/registry/contract.ts'
    )
    const views = window.app.registry
      .optional(modelingViewContextsService)
      ?.peek()
    return {
      url: location.href,
      views: [...(views?.values() || [])].map((view) => {
        const scene = view.session.resource.peek()
        return {
          scene: scene?.presentation,
          connected: scene?.isConnected(),
          state: scene?.runtime.state.peek().engineSceneGeneration,
          selectable: scene?.selection.pickingEnabled.peek(),
        }
      }),
    }
  })
  await page.screenshot({ path: `${out}/editor.png` })
  await page.evaluate(() => window.editorBenchmark.frameCamera())
  await page.waitForTimeout(450)
  const expectedBase = {
    count: workload === 'smoke' ? 1 : workload === 'ten' ? 10 : 100,
    enlarged: [],
  }
  const atlas = await page.evaluate(() => window.editorBenchmark.atlas())
  const coldImage = await page.screenshot({ path: `${out}/cold.png` })
  report.cold.screenshot = await page.evaluate(classifyImage, {
    data: coldImage.toString('base64'),
    encoding: 'image/png',
    atlas,
    expected: expectedBase,
  })
  async function boundary(name) {
    try {
      const state = await page.evaluate(() => window.editorBenchmark.state())
      if (useImplicit) {
        const field = fields.get(state.implicitToken)
        if (!field) throw new Error('Missing recorded field payload')
        const filename = `${name}.field.json`
        await writeFile(`${out}/${filename}`, field)
        return {
          filename,
          generation: state.generation,
          token: state.implicitToken,
        }
      }
      const files = await page.evaluate(() =>
        window.editorBenchmark.exportBoundary()
      )
      const file = files.find((item) => item.name.endsWith('.3dm'))
      assert.ok(file, 'Native Rhino export contained no 3dm')
      const filename = `${name}.3dm`
      await writeFile(`${out}/${filename}`, Buffer.from(file.bytes, 'base64'))
      return { filename, generation: state.generation }
    } catch (error) {
      return { error: error.message }
    }
  }
  report.cold.boundary = await boundary('cold')
  report.cold.expected = expectedBase
  const compact = (commandEvents) => {
    const sent = commandEvents.filter((event) => event.direction === 'sent')
    const commands = sent.flatMap((event) => event.types)
    const glb = sent
      .filter((event) => event.format === 'gltf')
      .map((request) => {
        const response = commandEvents.find(
          (event) =>
            event.direction === 'received' &&
            event.id?.replaceAll('-', '') === request.id?.replaceAll('-', '')
        )
        return {
          success: response?.success === true && response.response === 'export',
          replyMs: response ? response.atMs - request.atMs : null,
        }
      })
    return {
      single: sent.filter((event) => event.request === 'modeling_cmd_req')
        .length,
      batches: sent.filter(
        (event) => event.request === 'modeling_cmd_batch_req'
      ).length,
      batchedCommands: sent
        .filter((event) => event.request === 'modeling_cmd_batch_req')
        .reduce((total, event) => total + event.types.length, 0),
      // The Engine's SetKclVersion clears the scene even when the version is unchanged.
      clear: commands.filter(
        (type) => type === 'scene_clear_all' || type === 'set_kcl_version'
      ).length,
      reset: commands.filter((type) =>
        ['scene_clear_all', 'set_kcl_version'].includes(type)
      ),
      begin: commands.filter((type) => type === 'begin_execution').length,
      end: commands.filter((type) => type === 'end_execution').length,
      subtract: commands.filter((type) => type === 'boolean_subtract').length,
      exports: sent
        .filter((event) => event.format)
        .map((event) => event.format),
      glb,
      previews: sent.filter((event) => event.request === 'preview_export')
        .length,
      commandTypes: Object.fromEntries(
        [...new Set(commands)]
          .filter(Boolean)
          .map((type) => [
            type,
            commands.filter((item) => item === type).length,
          ])
      ),
    }
  }
  const firstInput = () =>
    report.events.findIndex(
      (event) => event.direction === 'sent' && event.types.length
    )
  report.cold.commands = compact(
    report.events.slice(firstInput()).filter((e) => e.format !== 'rhino')
  )
  if (requireLoaded && !useImplicit) {
    assert.ok(report.cold.commands.glb.some((item) => item.success))
  }
  async function transition(
    key,
    text,
    expected,
    { unchanged = false, record = true } = {}
  ) {
    console.log('start', key)
    const before = await page.evaluate(() => window.editorBenchmark.state())
    assertLoaded(before, `start of ${key}`)
    const endTrace = record ? await editorTrace(page, key) : null
    const from = report.events.length
    const started = await page.evaluate(
      ([key, text, unchanged]) =>
        window.editorBenchmark.begin(key, text, unchanged),
      [key, text, unchanged]
    )
    // The explicit Render action for identical text may complete without
    // launching a new execution. Keep that distinct from a runtime cache hit.
    if (unchanged) {
      await page.waitForTimeout(200)
    }
    await page.waitForFunction(
      (revision) => {
        const state = window.editorBenchmark.state()
        return (
          (state.revision > revision.before || revision.unchanged) &&
          !state.running &&
          !state.executing &&
          (state.settled || state.loadFailed)
        )
      },
      { before: before.revision, unchanged },
      { polling: 50, timeout: 120000 }
    )
    await page.evaluate(() => window.editorBenchmark.observeSettlement())
    // A selectable model may be installed before the next natural RAF.
    // Retain frame observation through that RAF without changing settlement.
    if (record && !unchanged) {
      await page.waitForTimeout(1600)
    }
    const measurement = await page.evaluate(() => window.editorBenchmark.end())
    assert.equal(measurement.after.failed, false)
    assert.equal(measurement.after.file, before.file)
    assert.equal(measurement.after.connected, true)
    assertLoaded(measurement.after, `settlement of ${key}`)
    const trace = await endTrace?.()
    const traceFrames = trace?.frames || []
    const to = report.events.length
    // The renderer can update near/far clipping during an edit. Compare the
    // viewport coordinates of fixed world points instead of depth matrices.
    const actualAtlas = await page.evaluate(() =>
      window.editorBenchmark.atlas()
    )
    const anchorPairs = [
      [atlas.outside, actualAtlas.outside],
      [atlas.material, actualAtlas.material],
      [atlas.holes[0].center, actualAtlas.holes[0].center],
      [atlas.holes[99].center, actualAtlas.holes[99].center],
    ]
    const cameraDelta = Math.max(
      ...anchorPairs.flatMap(([a, b]) =>
        a.map((value, i) => Math.abs(value - b[i]))
      )
    )
    const cameraStable = cameraDelta < 0.0005
    const traceResults = []
    let shown
    if (record) {
      for (const frame of traceFrames) {
        const { jpeg, ...timing } = frame
        const observed = measurement.frames.find(
          (sample) => sample.mark === frame.mark
        )
        if (!observed || observed.kind === 'other') {
          continue
        }
        const pixels = await page.evaluate(classifyImage, {
          data: jpeg,
          encoding: 'image/jpeg',
          atlas,
          expected,
        })
        traceResults.push({ ...timing, kind: observed.kind, pixels })
        if (
          pixels.correct &&
          cameraStable &&
          observed.revision === measurement.after.revision &&
          measurement.before.generation !== measurement.after.generation
        ) {
          shown = { ...timing, kind: observed.kind }
          await writeFile(
            `${out}/${key}-shown.jpg`,
            Buffer.from(jpeg, 'base64')
          )
          break
        }
      }
    }
    const commands = compact(report.events.slice(from, to))
    if (
      requireLoaded &&
      !useImplicit &&
      measurement.before.generation !== measurement.after.generation
    ) {
      assert.ok(
        commands.glb.some((item) => item.success),
        `No GLB reply for ${key}`
      )
    }
    if (record) {
      const png = await page.screenshot({ path: `${out}/${key}.png` })
      const screenshot = await page.evaluate(classifyImage, {
        data: png.toString('base64'),
        encoding: 'image/png',
        atlas,
        expected,
      })
      const timeline = report.events.slice(from, to)
      const firstCommand = timeline.find(
        (event) => event.direction === 'sent' && event.types.length
      )
      const begin = timeline.find(
        (event) =>
          event.direction === 'sent' && event.types.includes('begin_execution')
      )
      const snapshot = timeline.find(
        (event) =>
          event.implicitType === 'implicit_snapshot_result' &&
          event.token === measurement.after.implicitToken
      )
      const sample = {
        key,
        unchanged,
        expected,
        ...measurement,
        cameraDelta,
        cameraStable,
        firstCommandMs: firstCommand ? firstCommand.atMs - started : null,
        beginCommandMs: begin ? begin.atMs - started : null,
        snapshotReplyMs: snapshot ? snapshot.atMs - started : null,
        presentationMs: shown?.presentationMs ?? null,
        fieldSubmissionMs:
          measurement.after.implicitToken &&
          measurement.before.implicitToken !==
            measurement.after.implicitToken &&
          measurement.after.implicitSubmission?.token ===
            measurement.after.implicitToken
            ? measurement.after.implicitSubmission.submittedAt +
              (await page.evaluate(() => performance.timeOrigin)) -
              started
            : null,
        shown,
        selectableObservedMs:
          measurement.before.generation !== measurement.after.generation &&
          measurement.after.selectable
            ? Math.min(
                measurement.selectableObservedMs ?? Infinity,
                measurement.settlementObservedMs
              )
            : null,
        traceCounts: trace?.counts,
        traceResults,
        screenshot,
        commands,
        wireRange: [from, to],
        boundary: await boundary(key),
      }
      report.samples.push(sample)
      await writeFile(`${out}/${key}.kcl`, text)
      console.log(
        key,
        JSON.stringify({
          commands: sample.commands.subtract,
          clear: sample.commands.clear,
          from: before.generation,
          to: measurement.after.generation,
          shown: sample.presentationMs,
          selectable: sample.selectableObservedMs,
          png: screenshot.correct,
          boundary: sample.boundary,
        })
      )
    }
  }
  if (workload === 'smoke' || workload === 'ten') {
    const edited =
      workload === 'ten'
        ? await readFile(`${fixtureDir}/first.kcl`, 'utf8')
        : source.replace('start = [-35, -22.5]', 'start = [-34.55, -22.5]')
    assert.notEqual(edited, source)
    await transition('smoke-radius', edited, {
      count: expectedBase.count,
      enlarged: [0],
    })
  } else {
    const names = ['base', 'first', 'last', 'comment', 'prefix']
    const inputs = Object.fromEntries(
      await Promise.all(
        names.map(async (name) => [
          name,
          await readFile(`${fixtureDir}/${name}.kcl`, 'utf8'),
        ])
      )
    )
    const schedule =
      workload === 'pair'
        ? [
            ['first', 'base', 'first'],
            ['last', 'base', 'last'],
          ]
        : [
            ['first', 'base', 'first'],
            ['last', 'base', 'last'],
            ['unchanged', 'base', 'base'],
            ['comment', 'base', 'comment'],
            ['append', 'prefix', 'base'],
            ['delete', 'base', 'prefix'],
          ]
    let current = 'base'
    for (let i = 1; i <= repeats; i++) {
      for (const [name, before, after] of schedule) {
        if (current !== before) {
          await transition(
            `prepare-${i}-${name}`,
            inputs[before],
            expectedBase,
            { record: false }
          )
        }
        await transition(
          `${name}-${i}`,
          inputs[after],
          {
            count: after === 'prefix' ? 99 : 100,
            enlarged: after === 'first' ? [0] : after === 'last' ? [99] : [],
          },
          { unchanged: name === 'unchanged' }
        )
        current = after
      }
    }
  }
} catch (error) {
  report.failure = { name: error.name }
  throw error
} finally {
  await browser.close()
  await writeFile(`${out}/smoke.json`, `${JSON.stringify(report, null, 2)}\n`)
}
