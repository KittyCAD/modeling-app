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
const mode = process.env.EDITOR_MODE || 'native'
assert.ok(['native', 'implicit', 'implicit-selectable'].includes(mode))
const useImplicit = mode !== 'native'
const requireFieldSelection = mode === 'implicit-selectable'
const measureClick = process.env.EDITOR_MEASURE_CLICK === '1'
const pickDiagnostics = process.env.EDITOR_PICK_DIAGNOSTICS === '1'
const tracePresentation = process.env.EDITOR_PRESENTATION_TRACE !== '0'
const traceTailMs = Number(process.env.EDITOR_TRACE_TAIL_MS || '1600')
assert.ok(Number.isFinite(traceTailMs) && traceTailMs >= 0)
const repeats = Number(process.env.EDITOR_REPEATS || '1')
assert.ok(Number.isSafeInteger(repeats) && repeats >= 1)
const requireLoaded = process.env.EDITOR_ALLOW_EXPORT_FAILURE !== '1'
// The selection GLB cap is lighter than the native and ray-marched materials.
const minimumContrast = 10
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
  mode,
  workload,
  repeats,
  requireLoaded,
  measureClick,
  pickDiagnostics,
  tracePresentation,
  traceTailMs,
  minimumContrast,
  blocked: [],
  logs: [],
  webSockets: [],
  events: [],
  samples: [],
}
const fields = new Map()
const selectionGlbs = new Map()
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
    const url = new URL(ws.url())
    if (!isEngine(url)) {
      return
    }
    const socket = report.webSockets.length
    report.webSockets.push({
      endpoint: engine.origin + engine.pathname,
      field: url.searchParams.get('implicit_field') === '1',
    })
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
        socket,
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
      if (response.type === 'implicit_selection_glb_result') {
        selectionGlbs.set(response.execution_token, response.glb)
      }
      const id = ArrayBuffer.isView(response.request_id)
        ? Buffer.from(response.request_id).toString('hex')
        : response.request_id
      report.events.push({
        atMs,
        socket,
        direction: 'received',
        id,
        response: response.resp?.type,
        implicitType: response.type?.startsWith('implicit_')
          ? response.type
          : undefined,
        token: response.execution_token,
        fieldBytes:
          response.type === 'implicit_snapshot_result'
            ? response.bytes
            : undefined,
        selectionBytes:
          response.type === 'implicit_selection_glb_result'
            ? response.bytes
            : undefined,
        buildMs: response.build_ms,
        payloadBytes:
          typeof payload === 'string'
            ? Buffer.byteLength(payload)
            : payload.length,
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
    (requireSelection) => {
      const s = window.editorBenchmark.state()
      return (
        s.revision > 0 &&
        !s.running &&
        !s.executing &&
        (s.settled || s.loadFailed) &&
        (!requireSelection || s.selectable)
      )
    },
    requireFieldSelection,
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
    assert.ok(
      report.webSockets.length === 1 &&
        report.webSockets[0].field === useImplicit,
      `Unexpected connection mode or replacement socket at ${label}`
    )
    if (useImplicit) {
      assert.ok(
        status.implicitToken && status.selectable === requireFieldSelection,
        `Field token or selection readiness mismatch at ${label}`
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
      if (requireFieldSelection) {
        const selectionReply = report.events.find(
          (event) =>
            event.implicitType === 'implicit_selection_glb_result' &&
            event.token === status.implicitToken
        )
        assert.ok(
          selectionReply?.selectionBytes > 0,
          `No matching selection GLB at ${label}`
        )
        assert.equal(
          selectionReply.nativeSolids,
          0,
          `Selection built native solids at ${label}`
        )
        assert.equal(status.implicitSelection?.token, status.implicitToken)
      }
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
  report.atlas = atlas
  report.environment = await page.evaluate(() => ({
    visible: document.visibilityState === 'visible',
    focused: document.hasFocus(),
    width: innerWidth,
    height: innerHeight,
    dpr: devicePixelRatio,
  }))
  const coldImage = await page.screenshot({ path: `${out}/cold.png` })
  report.cold.screenshot = await page.evaluate(classifyImage, {
    data: coldImage.toString('base64'),
    encoding: 'image/png',
    atlas,
    expected: expectedBase,
    minimumContrast,
  })
  async function boundary(name) {
    try {
      const state = await page.evaluate(() => window.editorBenchmark.state())
      if (useImplicit) {
        const field = fields.get(state.implicitToken)
        if (!field) throw new Error('Missing recorded field payload')
        const filename = `${name}.field.json`
        await writeFile(`${out}/${filename}`, field)
        let selection
        if (requireFieldSelection) {
          const encoded = selectionGlbs.get(state.implicitToken)
          assert.ok(encoded, 'Missing recorded selection GLB')
          const glb = Buffer.from(encoded, 'base64')
          const selectionName = `${name}.selection.glb`
          assert.equal(glb.toString('ascii', 0, 4), 'glTF')
          assert.equal(glb.readUInt32LE(8), glb.length)
          await writeFile(`${out}/${selectionName}`, glb)
          selection = { filename: selectionName, bytes: glb.length }
        }
        return {
          filename,
          generation: state.generation,
          token: state.implicitToken,
          selection,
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
          requestAtMs: request.atMs,
          replyAtMs: response?.atMs ?? null,
          replyMs: response ? response.atMs - request.atMs : null,
          payloadBytes: response?.payloadBytes,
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
  async function checkClick(editStarted) {
    const screen = page.viewportSize()
    const click = ([x, y]) =>
      page.mouse.click(x * screen.width, y * screen.height)
    const target = await page.evaluate(([x, y]) => {
      const element = document.elementFromPoint(x * innerWidth, y * innerHeight)
      return {
        viewport: Boolean(element?.closest('[data-testid="stream"]')),
        tag: element?.tagName ?? null,
      }
    }, atlas.capClick)
    if (!target.viewport) return { observedMs: null, target }
    let outcome
    try {
      if (
        await page.evaluate(
          () => window.editorBenchmark.selections().length > 0
        )
      ) {
        await click(atlas.outside)
        await page.waitForFunction(
          () => window.editorBenchmark.selections().length === 0,
          null,
          { polling: 25, timeout: 5000 }
        )
      }
      if (pickDiagnostics) {
        await page.evaluate(() => window.editorBenchmark.armClickDiagnostics())
      }
      const started = hostTime()
      await click(atlas.capClick)
      await page.waitForFunction(
        () =>
          window.editorBenchmark.selections().length === 1 &&
          window.editorBenchmark.selections()[0].reference.type === 'face',
        null,
        { polling: 25, timeout: 5000 }
      )
      const observedAt = hostTime()
      const [{ reference, artifact }] = await page.evaluate(() =>
        window.editorBenchmark.selections()
      )
      const endCap =
        artifact?.type === 'cap' &&
        String(artifact.subType).toLowerCase() === 'end'
      outcome = {
        observedMs: endCap ? observedAt - started : null,
        editToClickObservedMs: endCap ? observedAt - editStarted : null,
        reference,
        artifact,
        target,
      }
    } catch (error) {
      const selections = await page.evaluate(() =>
        window.editorBenchmark.selections()
      )
      const selectionError = await page.evaluate(() =>
        window.editorBenchmark.selectionError()
      )
      outcome = {
        observedMs: null,
        selections,
        error: error.name,
        selectionError,
        target,
      }
    } finally {
      if (pickDiagnostics) {
        const diagnostics = await page.evaluate(() =>
          window.editorBenchmark.endClickDiagnostics()
        )
        if (outcome) outcome.diagnostics = diagnostics
      }
      await click(atlas.outside)
      // Leave the modeling canvas so a hover highlight cannot change the next
      // edit's grayscale bore witness.
      await page.mouse.move(screen.width - 20, screen.height - 65)
    }
    return outcome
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
    const endTrace =
      record && tracePresentation ? await editorTrace(page, key) : null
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
          (state.settled || state.loadFailed) &&
          (!revision.requireSelection || state.selectable)
        )
      },
      {
        before: before.revision,
        unchanged,
        requireSelection: requireFieldSelection,
      },
      { polling: 50, timeout: 120000 }
    )
    await page.evaluate(() => window.editorBenchmark.observeSettlement())
    // A selectable model may be installed before the next natural RAF.
    // Retain frame observation through that RAF without changing settlement.
    if (endTrace && !unchanged) {
      await page.waitForTimeout(traceTailMs)
    }
    const measurement = await page.evaluate(() => window.editorBenchmark.end())
    assert.equal(measurement.after.failed, false)
    assert.equal(measurement.after.file, before.file)
    assert.equal(measurement.after.connected, true)
    assertLoaded(measurement.after, `settlement of ${key}`)
    const trace = await endTrace?.()
    const traceFrames = trace?.frames || []
    const to = report.events.length
    const png = record
      ? await page.screenshot({ path: `${out}/${key}.png` })
      : null
    const pngObservedMs = png ? hostTime() - started : null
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
    let correctCompositorDraw
    let correctTraceScreenshot
    if (record) {
      const tracePixels = new Map()
      async function classifyTraceImage(jpeg) {
        if (tracePixels.has(jpeg)) return tracePixels.get(jpeg)
        const pixels = await page.evaluate(classifyImage, {
          data: jpeg,
          encoding: 'image/jpeg',
          atlas,
          expected,
          minimumContrast,
        })
        tracePixels.set(jpeg, pixels)
        return pixels
      }
      for (const frame of traceFrames) {
        const { jpeg, ...timing } = frame
        const observed = measurement.frames.find(
          (sample) => sample.mark === frame.mark
        )
        if (!observed || observed.kind === 'other') {
          continue
        }
        const pixels = await classifyTraceImage(jpeg)
        traceResults.push({ ...timing, kind: observed.kind, pixels })
        if (
          pixels.correct &&
          cameraStable &&
          observed.revision === measurement.after.revision &&
          (measurement.before.generation !== measurement.after.generation ||
            measurement.before.implicitToken !==
              measurement.after.implicitToken) &&
          (!useImplicit ||
            observed.implicitToken === measurement.after.implicitToken)
        ) {
          if (!correctCompositorDraw) {
            correctCompositorDraw = { ...timing, kind: observed.kind }
            await writeFile(
              `${out}/${key}-draw.jpg`,
              Buffer.from(jpeg, 'base64')
            )
          }
          if (
            timing.presentationMs !== null &&
            (!shown || timing.presentationMs < shown.presentationMs)
          ) {
            shown = { ...timing, kind: observed.kind }
            await writeFile(
              `${out}/${key}-shown.jpg`,
              Buffer.from(jpeg, 'base64')
            )
          }
        }
      }
      if (
        cameraStable &&
        (measurement.before.generation !== measurement.after.generation ||
          measurement.before.implicitToken !== measurement.after.implicitToken)
      ) {
        for (const { jpeg, ...timing } of trace?.screenshots ?? []) {
          const pixels = await classifyTraceImage(jpeg)
          if (pixels.correct) {
            correctTraceScreenshot = timing
            await writeFile(
              `${out}/${key}-trace.jpg`,
              Buffer.from(jpeg, 'base64')
            )
            break
          }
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
    if (png) {
      const screenshot = await page.evaluate(classifyImage, {
        data: png.toString('base64'),
        encoding: 'image/png',
        atlas,
        expected,
        minimumContrast,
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
      const selectionRequest = timeline.find(
        (event) =>
          event.request === 'implicit_selection_glb' &&
          event.token === measurement.after.implicitToken
      )
      const selectionReply = timeline.find(
        (event) =>
          event.implicitType === 'implicit_selection_glb_result' &&
          event.id === selectionRequest?.id &&
          event.socket === selectionRequest?.socket &&
          event.token === measurement.after.implicitToken
      )
      const selectionTiming = measurement.after.implicitSelection
      const editTo = (at) =>
        Number.isFinite(at) ? at - measurement.start : null
      const newSelectionTiming =
        selectionTiming?.token !== measurement.before.implicitToken
          ? selectionTiming
          : null
      const nativeLoad = measurement.after.nativeGlb
      const nativeGlbReply = commands.glb.find((item) => item.success)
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
        correctCompositorDraw: correctCompositorDraw ?? null,
        correctTraceScreenshot: correctTraceScreenshot ?? null,
        screenshotWitnessMs:
          screenshot.correct && cameraStable ? pngObservedMs : null,
        selectionGlb: selectionReply
          ? {
              requestMs: selectionRequest.atMs - started,
              replyMs: selectionReply.atMs - started,
              requestToReplyMs: selectionReply.atMs - selectionRequest.atMs,
              buildMs: selectionReply.buildMs,
              bytes: selectionReply.selectionBytes,
              payloadBytes: selectionReply.payloadBytes,
              clientReceivedMs: editTo(newSelectionTiming?.receivedAt),
              loadStartedMs: editTo(newSelectionTiming?.loadStartedAt),
              parsedMs: editTo(newSelectionTiming?.parsedAt),
              installedMs: editTo(newSelectionTiming?.installedAt),
            }
          : null,
        nativeGlb:
          nativeGlbReply &&
          nativeLoad?.version === measurement.after.rendererVersion
            ? {
                requestMs: nativeGlbReply.requestAtMs - started,
                replyMs: nativeGlbReply.replyAtMs - started,
                requestToReplyMs: nativeGlbReply.replyMs,
                payloadBytes: nativeGlbReply.payloadBytes,
                bytes: nativeLoad.bytes,
                loadStartedMs: editTo(nativeLoad.loadStartedAt),
                parsedMs: editTo(nativeLoad.parsedAt),
              }
            : null,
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
          (measurement.before.generation !== measurement.after.generation ||
            measurement.before.implicitToken !==
              measurement.after.implicitToken) &&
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
        click:
          measureClick && measurement.after.selectable
            ? await checkClick(started)
            : null,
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
    for (let i = 1; i <= repeats; i++) {
      if (i > 1) {
        await transition(`prepare-${i}-radius`, source, expectedBase, {
          record: false,
        })
      }
      await transition(i === 1 ? 'smoke-radius' : `smoke-radius-${i}`, edited, {
        count: expectedBase.count,
        enlarged: [0],
      })
    }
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
