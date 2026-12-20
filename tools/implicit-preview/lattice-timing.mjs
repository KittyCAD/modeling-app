// Matched localhost editor timing for the shipped Lattice and a radius edit.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { zstdDecompressSync } from 'node:zlib'
import { decode } from '@msgpack/msgpack'
import { chromium, expect } from '@playwright/test'
import { PNG } from 'pngjs'

import { openDesktopTiming } from './desktop-timing.mjs'
import { attachEditorBenchmark } from './editor-browser.mjs'

const [out, mode, repeat = '3'] = process.argv.slice(2)
assert(
  out && ['native', 'implicit'].includes(mode),
  'Usage: lattice-timing.mjs OUTPUT native|implicit [EDITS]'
)
assert(/^\d+$/.test(repeat) && Number(repeat) <= 10)
const app = new URL(
  process.env.ZDS_URL ??
    (mode === 'native' ? 'http://127.0.0.1:15245' : 'http://127.0.0.1:15244')
)
const engine = new URL(
  process.env.EDITOR_ENGINE_WS ?? 'ws://127.0.0.1:18144/ws/modeling/commands'
)
for (const [url, protocol] of [
  [app, 'http:'],
  [engine, 'ws:'],
]) {
  assert(
    url.protocol === protocol &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  )
  assert(!url.username && !url.password && !url.search && !url.hash)
}
const initial = await readFile(
  new URL('../../public/kcl-samples/lattice-cubic/main.kcl', import.meta.url),
  'utf8'
)
const edited = initial.replace(
  'nodeSphereRadiusLength = 5\n',
  'nodeSphereRadiusLength = 7\n'
)
assert.notEqual(initial, edited)
const files = { original: initial, larger: edited }
const digest = (value) => createHash('sha256').update(value).digest('hex')
const viewport = { width: 1300, height: 900 }
const wait = Number(process.env.EDITOR_WAIT_MS ?? 90000)
assert(Number.isSafeInteger(wait) && wait > 0)
const seed = new URL('/__lattice_timing_seed__', app)
let editor = new URL(
  '/local/' + encodeURIComponent('/documents/lattice-timing'),
  app
)
const engineSocket = (url) =>
  url.origin === engine.origin && url.pathname === engine.pathname
const clock = () => performance.timeOrigin + performance.now()
const trace = process.env.LATTICE_STARTUP_TRACE === '1'
const pipelineTrace = process.env.LATTICE_PIPELINE_TRACE === '1'
const disableGpuVsync = process.env.LATTICE_DISABLE_GPU_VSYNC === '1'
const electronBin = process.env.ZDS_TIMING_ELECTRON
assert(
  !electronBin || !disableGpuVsync,
  'Desktop measurements use normal pacing'
)
const passivePixels = process.env.LATTICE_PASSIVE_PIXELS === '1'
const measureClick = process.env.LATTICE_MEASURE_CLICK === '1'
const omitCubeContext = process.env.LATTICE_DIAGNOSTIC_OMIT_CUBE_CONTEXT === '1'
const settings = [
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
const report = {
  mode,
  runtime: electronBin ? 'electron' : 'chrome',
  viewport,
  trace,
  pipelineTrace,
  measureClick,
  omitCubeContext,
  passivePixels,
  paced: !disableGpuVsync,
  hashes: Object.fromEntries(
    Object.entries(files).map(([key, source]) => [key, digest(source)])
  ),
  sockets: [],
  wire: [],
  stages: [],
}
const snapshots = new Map()
const frames = []
let droppedFrames = 0
const nodeGaps = []
let priorTick = clock()
const timer = setInterval(() => {
  const at = clock()
  if (at - priorTick >= 350) nodeGaps.push({ at, gap: at - priorTick })
  priorTick = at
}, 200)
await mkdir(out)
const save = () =>
  writeFile(`${out}/report.json`, JSON.stringify(report, null, 2) + '\n')
let browser
let desktop
let page

try {
  let context
  if (electronBin) {
    desktop = await openDesktopTiming({
      executablePath: electronBin,
      app,
      engine,
      files: { 'main.kcl': initial },
      settings,
      viewport,
      wait,
    })
    context = desktop.context
    editor = desktop.editor
    Object.assign(report, desktop.version)
    report.graphics = await desktop.graphics()
  } else {
    browser = await chromium.launch({
      executablePath: process.env.CHROME_BIN,
      headless: false,
      args: [
        '--enable-unsafe-webgpu',
        '--ignore-gpu-blocklist',
        ...(disableGpuVsync ? ['--disable-gpu-vsync'] : []),
      ],
    })
    context = await browser.newContext({
      viewport,
      serviceWorkers: 'block',
    })
  }
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === app.origin
      ? route.continue()
      : route.abort()
  )
  if (omitCubeContext) {
    // Diagnostic A/B only. Leave the model view and the rest of KCL unchanged.
    report.cubeModuleReplacements = 0
    await context.route(
      (url) =>
        url.origin === app.origin &&
        url.pathname === '/src/components/gizmo/GizmoRenderer.ts',
      (route) => {
        report.cubeModuleReplacements++
        return route.fulfill({
          contentType: 'application/javascript',
          body: 'export default class { setTheme() {} setDisabled() {} dispose() {} }',
        })
      }
    )
  }
  await context.routeWebSocket(
    (url) => !engineSocket(url) && url.host !== app.host,
    (socket) => socket.close()
  )
  await context.route(seed.href, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<title>Local Lattice timing</title>',
    })
  )
  page = desktop?.page ?? (await context.newPage())
  if (desktop) {
    report.pageErrors = []
    page.on('pageerror', (error) => {
      if (report.pageErrors.length < 10)
        report.pageErrors.push(String(error.message).slice(0, 400))
    })
  }
  page.on('websocket', (socket) => {
    const url = new URL(socket.url())
    if (!engineSocket(url)) return
    const index = report.sockets.length
    report.sockets.push({
      at: clock(),
      field: url.searchParams.get('implicit_field') === '1',
    })
    for (const event of ['framesent', 'framereceived']) {
      socket.on(event, ({ payload }) => {
        const at = clock()
        let message
        try {
          message =
            typeof payload === 'string'
              ? JSON.parse(payload)
              : decode(
                  payload.length >= 4 && payload.readUInt32LE(0) === 0xfd2fb528
                    ? zstdDecompressSync(payload)
                    : payload
                )
        } catch {
          return
        }
        const id = message.cmd_id ?? message.batch_id ?? message.request_id
        const row = {
          at,
          index,
          sent: event === 'framesent',
          type: message.type,
          id: ArrayBuffer.isView(id)
            ? Buffer.from(id).toString('hex')
            : id?.replaceAll('-', ''),
          command: message.cmd?.type,
          format: message.cmd?.format?.type,
          response: message.resp?.type,
          success: message.success,
          token: message.execution_token,
          nativeSolids: message.native_solids,
          bytes: message.bytes,
          reason: message.reason,
        }
        report.wire.push(row)
        if (message.type === 'implicit_snapshot_result') {
          snapshots.set(message.execution_token, message.field)
        }
      })
    }
  })

  if (!desktop) {
    await page.goto(seed.href)
    await page.evaluate(
      async ({ source, settings }) => {
        const root = await navigator.storage.getDirectory()
        const docs = await root.getDirectoryHandle('documents', {
          create: true,
        })
        const folder = await docs.getDirectoryHandle('lattice-timing', {
          create: true,
        })
        async function write(dir, name, text) {
          const handle = await dir.getFileHandle(name, { create: true })
          const writer = await handle.createWritable()
          await writer.write(text)
          await writer.close()
        }
        await write(folder, 'main.kcl', source)
        await write(root, 'settings.toml', settings)
      },
      { source: initial, settings }
    )
  }

  const cdp = await context.newCDPSession(page)
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    if (metadata.timestamp) {
      if (frames.length < 1500)
        frames.push({ at: metadata.timestamp * 1000, data })
      else droppedFrames++
    }
    void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
  })
  await cdp.send('Page.startScreencast', {
    format: 'png',
    maxWidth: 650,
    maxHeight: 450,
    everyNthFrame: 1,
  })
  await page.addInitScript(
    ({ diagnostic, pipeline }) => {
      performance.setResourceTimingBufferSize(4000)
      window.latticeLongTasks = []
      window.latticeDeviceCalls = []
      window.latticePipeline = []
      window.latticeAdapters = []
      if (navigator.gpu) {
        const requestAdapter = navigator.gpu.requestAdapter.bind(navigator.gpu)
        navigator.gpu.requestAdapter = async (...args) => {
          const adapter = await requestAdapter(...args)
          const info = adapter?.info
          if (info)
            window.latticeAdapters.push({
              vendor: info.vendor,
              architecture: info.architecture,
              device: info.device,
              description: info.description,
              fallback: info.isFallbackAdapter,
            })
          return adapter
        }
      }
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries())
          window.latticeLongTasks.push({
            start: entry.startTime,
            duration: entry.duration,
          })
      }).observe({ type: 'longtask', buffered: true })
      window.latticeFocus = []
      const mark = () =>
        window.latticeFocus.push([
          performance.now(),
          document.visibilityState,
          document.hasFocus(),
        ])
      for (const event of ['focus', 'blur', 'visibilitychange'])
        window.addEventListener(event, mark)
      mark()
      if (pipeline) {
        const queue = window.GPUQueue?.prototype
        if (queue) {
          const submit = queue.submit
          queue.submit = function (...args) {
            const start = performance.now()
            const result = Reflect.apply(submit, this, args)
            if (window.latticeTraceFieldFrame) {
              const row = {
                name: 'queue-submit',
                start,
                end: performance.now(),
                completed: null,
              }
              window.latticePipeline.push(row)
              void this.onSubmittedWorkDone().then(
                () => {
                  row.completed = performance.now()
                },
                () => {}
              )
            }
            return result
          }
        }
      }
      if (!diagnostic) return
      const watch = (type, method) => {
        if (!type?.prototype[method]) return
        const original = type.prototype[method]
        type.prototype[method] = function (...args) {
          const start = performance.now()
          try {
            return Reflect.apply(original, this, args)
          } finally {
            const duration = performance.now() - start
            if (duration >= 10) {
              window.latticeDeviceCalls.push({
                call: `${type.name}.${method}`,
                start,
                duration,
                gizmo: Boolean(
                  this.canvas?.closest?.(
                    '[aria-label="View orientation gizmo"]'
                  )
                ),
                stack: new Error().stack
                  ?.split('\n')
                  .slice(2, 9)
                  .map((line) =>
                    line
                      .replaceAll(location.origin, '')
                      .replace(/(?:https?|file):\/\/\S+/g, '<url>')
                  ),
              })
            }
          }
        }
      }
      for (const type of [
        window.WebGLRenderingContext,
        window.WebGL2RenderingContext,
      ]) {
        for (const method of [
          'getProgramParameter',
          'getShaderParameter',
          'drawElements',
          'finish',
        ]) {
          watch(type, method)
        }
      }
      for (const method of ['scale', 'drawImage', 'fillText']) {
        watch(window.CanvasRenderingContext2D, method)
      }
      watch(window.GPUQueue, 'submit')
    },
    { diagnostic: trace, pipeline: pipelineTrace }
  )
  if (trace) {
    await cdp.send('Profiler.enable')
    await cdp.send('Profiler.setSamplingInterval', { interval: 1000 })
    report.profileStartRequestAt = clock()
    await cdp.send('Profiler.start')
  }
  const coldStart = clock()
  // Force a document navigation in desktop, whose project route lives after a hash.
  if (desktop) editor.searchParams.set('desktop-timing', '1')
  await page.goto(editor.href, { waitUntil: 'domcontentloaded', timeout: wait })
  await page.bringToFront()
  assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight]), [
    viewport.width,
    viewport.height,
  ])
  const timeOrigin = await page.evaluate(() => performance.timeOrigin)
  report.timeOrigin = timeOrigin
  await expect
    .poll(
      async () => {
        if (report.sockets.some((s) => s.field !== (mode === 'implicit'))) {
          throw new Error('Unexpected backend or fallback during open')
        }
        return page.evaluate(async (attach) => {
          if (!window.app) return false
          return (await import(attach)).attachEditorBenchmark()
        }, '/tools/implicit-preview/editor-browser.mjs')
      },
      { timeout: wait, intervals: [50, 100, 150] }
    )
    .toBe(true)
  await page.evaluate(async (pipeline) => {
    const { modelingViewContextsService } = await import(
      '/src/lib/kcl/registry/contract.ts'
    )
    const view = [
      ...window.app.registry
        .optional(modelingViewContextsService)
        .peek()
        .values(),
    ].find(({ executor }) => executor.editor.src.peek()?.endsWith('/main.kcl'))
    const { sceneInfra } = view.session.resource.peek()
    const renderer = sceneInfra.localRenderer
    void renderer.gpu?.device?.lost.then(({ reason, message }) => {
      window.latticeGpuLoss = { at: performance.now(), reason, message }
    })
    if (pipeline) {
      for (const name of [
        'render',
        'installModel',
        'rebuildSelectionTargets',
        'loadImplicitSelection',
      ]) {
        const original = renderer[name]
        renderer[name] = function (...args) {
          const fieldFrame =
            name === 'render' &&
            this.implicitModel &&
            this.implicitFieldSubmission?.token !== this.implicitModel.token
          const start = performance.now()
          if (fieldFrame) window.latticeTraceFieldFrame = true
          try {
            return Reflect.apply(original, this, args)
          } finally {
            if (fieldFrame) window.latticeTraceFieldFrame = false
            const end = performance.now()
            if (name !== 'render' || fieldFrame || end - start >= 10)
              window.latticePipeline.push({
                name,
                start,
                end,
                fieldFrame: Boolean(fieldFrame),
              })
          }
        }
      }
    }
    window.latticeTiming = {
      async focus(picking = false) {
        await sceneInfra.camControls.setCameraToAxis({
          axis: '-y',
          target: picking ? { x: 30, y: 0, z: 0 } : { x: 20, y: 0, z: 20 },
          distance: picking ? 86 : 105,
        })
      },
      witnesses() {
        const camera = renderer.camera
        const rect = renderer.gpu.renderer.domElement.getBoundingClientRect()
        const uv = (x, y, z) => {
          const p = new camera.position.constructor(
            x / 1000,
            z / 1000,
            -y / 1000
          ).project(camera)
          return [
            (rect.left + ((p.x + 1) * rect.width) / 2) / innerWidth,
            (rect.top + ((1 - p.y) * rect.height) / 2) / innerHeight,
          ]
        }
        return {
          rect: [
            rect.left / innerWidth,
            rect.top / innerHeight,
            rect.right / innerWidth,
            rect.bottom / innerHeight,
          ],
          centers: [
            [0, 0, 0],
            [20, 0, 20],
            [40, 0, 40],
          ].map((p) => uv(...p)),
          radius: [1, -1].flatMap((dx) =>
            [1, -1].map((dz) => uv(20 + dx * 4.24, 0, 20 + dz * 4.24))
          ),
          firstCopy: uv(20, 0, 0),
          camera: [
            ...camera.matrixWorldInverse.elements,
            ...camera.projectionMatrix.elements,
          ],
          bodyIds: Array.from(
            new Set(
              renderer.currentModel?.children.flatMap((node) => {
                const ids = []
                node.traverse((obj) => {
                  if (obj.userData.selectionBodyUuid)
                    ids.push(obj.userData.selectionBodyUuid)
                })
                return ids
              })
            )
          ),
        }
      },
    }
  }, pipelineTrace)

  async function settle(label, source, start, previous, enlarged, camera) {
    let state
    await expect
      .poll(
        async () => {
          const current = await page.evaluate(
            (text) => ({
              ...window.editorBenchmark.state(),
              matches: window.editorBenchmark.editorMatches(text),
            }),
            source
          )
          assert(
            !current.failed && !current.loadFailed,
            'Editor reported an execution or loader failure'
          )
          assert(
            report.sockets.every((s) => s.field === (mode === 'implicit')),
            'Unexpected fallback socket'
          )
          if (mode === 'implicit' && current.implicitToken) {
            const failure = report.wire.find(
              (row) =>
                row.type === 'implicit_selection_glb_error' &&
                row.token === current.implicitToken
            )
            assert(!failure, `Selection failure: ${failure?.reason}`)
          }
          state = current
          report.lastObservedStage = { label, state }
          return (
            current.matches &&
            current.revision > previous &&
            !current.running &&
            !current.executing &&
            current.selectable &&
            current.loadedGeneration === current.generation &&
            (mode === 'native'
              ? current.finalModelInstalled
              : current.implicitSelection?.token === current.implicitToken)
          )
        },
        { timeout: wait, intervals: [20, 40, 80] }
      )
      .toBe(true)
    const pickerObservedAt = clock()
    assert.equal(
      await page.evaluate(() => performance.timeOrigin),
      timeOrigin,
      'Document reloaded during the timed run'
    )
    if (mode === 'implicit') {
      const field = JSON.parse(snapshots.get(state.implicitToken))
      assert.equal(field.bodies.length, 54)
      const reply = report.wire.find(
        (row) =>
          row.type === 'implicit_snapshot_result' &&
          row.token === state.implicitToken
      )
      assert.equal(reply.nativeSolids, 0)
      const sphereAt = (center) =>
        field.bodies.find(({ bounds }) =>
          bounds.every((point, i) =>
            point.every(
              (v, j) =>
                Math.abs(v - (center[j] + (i ? 1 : -1) * (enlarged ? 7 : 5))) <
                1e-5
            )
          )
        )
      assert(
        sphereAt([20, 0, 20]),
        'Missing exact radius witness in the current implicit snapshot'
      )
    } else {
      const normalize = (id) => id?.replaceAll('-', '')
      const request = report.wire.find(
        (row) => row.at >= start && row.sent && row.format === 'gltf'
      )
      assert(
        request &&
          report.wire.some(
            (row) =>
              !row.sent &&
              normalize(row.id) === normalize(request.id) &&
              row.success &&
              row.response === 'export'
          ),
        'No current successful native final GLB'
      )
    }
    const witness = await page.evaluate(() => window.latticeTiming.witnesses())
    assert.equal(
      witness.bodyIds.length,
      54,
      'Picker must cover all 54 current bodies'
    )
    if (camera) {
      const points = [...witness.centers, ...witness.radius]
      const prior = [...camera.centers, ...camera.radius]
      witness.maxScreenDriftPx = Math.max(
        ...points.map(([x, y], i) =>
          Math.hypot(
            (x - prior[i][0]) * viewport.width,
            (y - prior[i][1]) * viewport.height
          )
        )
      )
      // Geometry updates may change depth clipping without changing projected pixels.
      assert(
        witness.maxScreenDriftPx <= 0.5,
        `Camera shifted ${witness.maxScreenDriftPx} CSS pixels during edit`
      )
    }
    const inspectSettled = camera
      ? (image) => inspectRadius(image, camera, enlarged)
      : (image) => inspectCold(image, witness.rect)
    let passiveCutoff
    if (passivePixels) {
      let next = 0
      await expect
        .poll(
          () => {
            for (; next < frames.length; next++) {
              const frame = frames[next]
              if (frame.at < start) continue
              if (
                inspectSettled(PNG.sync.read(Buffer.from(frame.data, 'base64')))
                  .ok
              ) {
                passiveCutoff = frame.at
                return true
              }
            }
            return false
          },
          { timeout: Math.min(wait, 15000), intervals: [40, 80, 140] }
        )
        .toBe(true)
    }
    let final
    let finalPixels
    let visual
    let verifiedScreenshotAt
    // The native preview can briefly crossfade over the installed GLB.
    // Wait for the normal scene to paint without inducing a camera motion.
    await expect
      .poll(
        async () => {
          final = desktop
            ? await desktop.capture()
            : await page.screenshot({ animations: 'allow', timeout: wait })
          verifiedScreenshotAt = clock()
          finalPixels = PNG.sync.read(final)
          visual = inspectSettled(finalPixels)
          return visual.ok
        },
        { timeout: wait, intervals: [80, 150, 300] }
      )
      .toBe(true)
      .catch(async (error) => {
        if (final) await writeFile(`${out}/${label}-unverified.png`, final)
        report.unverifiedPixels = visual ?? null
        throw error
      })
    const inspect = camera
      ? inspectSettled
      : coldWitnesses(finalPixels, witness.rect)
    const filmstrip = frames
      .filter(
        ({ at }) =>
          at >= start && (passiveCutoff === undefined || at <= passiveCutoff)
      )
      .sort((a, b) => a.at - b.at)
    let first
    let before
    for (const frame of filmstrip) {
      const png = PNG.sync.read(Buffer.from(frame.data, 'base64'))
      if (inspect(png).ok) {
        first = frame
        break
      }
      before = frame
    }
    const stage = {
      label,
      start,
      enlarged,
      state,
      witness,
      visual,
      firstCorrectPixelsMs: first ? first.at - start : null,
      priorUnverifiedFrameMs: before ? before.at - start : null,
      verifiedScreenshotReceiptMs: verifiedScreenshotAt - start,
      pickerObservedMs: pickerObservedAt - start,
      pickerInstallMs:
        mode === 'implicit'
          ? timeOrigin + state.implicitSelection.installedAt - start
          : null,
      compositorPresentationMs: null,
      sampledFrameCount: filmstrip.length,
      droppedFrames,
    }
    report.stages.push(stage)
    await writeFile(`${out}/${label}-settled.png`, final)
    if (first)
      await writeFile(
        `${out}/${label}-first.png`,
        Buffer.from(first.data, 'base64')
      )
    else if (before)
      await writeFile(
        `${out}/${label}-last-unverified.png`,
        Buffer.from(before.data, 'base64')
      )
    await save()
    assert(visual.ok, JSON.stringify({ label, visual }))
    console.log(label, stage.firstCorrectPixelsMs, stage.pickerObservedMs)
  }

  await settle('cold', initial, coldStart, 0, false)
  if (trace) {
    const { profile } = await cdp.send('Profiler.stop')
    for (const node of profile.nodes) {
      const path = node.callFrame.url
      node.callFrame.url = path.startsWith(app.origin + '/')
        ? new URL(path).pathname
        : ''
    }
    await writeFile(`${out}/startup.cpuprofile`, JSON.stringify(profile))
  }
  if (Number(repeat)) {
    await page.evaluate(() => window.latticeTiming.focus())
    let camera
    let baselineShot
    await expect
      .poll(
        async () => {
          camera = await page.evaluate(() => window.latticeTiming.witnesses())
          baselineShot = await (desktop ? desktop.capture() : page.screenshot())
          return inspectRadius(PNG.sync.read(baselineShot), camera, false).ok
        },
        { timeout: wait, intervals: [100, 200, 300] }
      )
      .toBe(true)
      .catch(async (error) => {
        if (baselineShot)
          await writeFile(`${out}/camera-baseline-unverified.png`, baselineShot)
        throw error
      })
    for (let i = 0; i < Number(repeat); i++) {
      frames.length = 0
      droppedFrames = 0
      const enlarged = i % 2 === 0
      const source = enlarged ? edited : initial
      const previous = await page.evaluate(
        () => window.editorBenchmark.state().revision
      )
      const label = `edit-${i + 1}`
      const start = await page.evaluate(
        ({ label, source }) =>
          window.editorBenchmark.begin(label, source, false),
        { label, source }
      )
      await settle(label, source, start, previous, enlarged, camera)
      report.stages.at(-1).execution = await page.evaluate(() => {
        window.editorBenchmark.observeSettlement()
        return window.editorBenchmark.end()
      })
      await save()
      await page.waitForTimeout(800)
    }
  }
  if (measureClick) {
    await page.evaluate(() => window.latticeTiming.focus(true))
    await page.getByTestId('selection-filter-status').click()
    await page.getByRole('button', { name: 'Bodies', exact: true }).click()
    const [u, v] = await page.evaluate(
      () => window.latticeTiming.witnesses().firstCopy
    )
    const x = u * viewport.width
    const y = v * viewport.height
    const stage = report.stages.at(-1)
    let owner
    if (mode === 'implicit') {
      const field = JSON.parse(snapshots.get(stage.state.implicitToken))
      const radius = stage.enlarged ? 7 : 5
      owner = field.bodies.find(({ bounds }) =>
        bounds.every((point, i) =>
          point.every(
            (value, axis) =>
              Math.abs(value - ([20, 0, 0][axis] + (i ? radius : -radius))) <
              1e-5
          )
        )
      )?.body
      assert(owner, 'No current body at the viewport click witness')
    }
    await page.evaluate(() => window.editorBenchmark.armClickDiagnostics())
    let clickError = null
    try {
      await page.mouse.click(x, y)
      await page.waitForFunction(
        (expected) =>
          window.editorBenchmark
            .selections()
            .some(
              ({ reference }) =>
                reference.type === 'solid3d' &&
                (!expected || reference.solid3d_id === expected)
            ),
        owner,
        { polling: 25, timeout: 12_000 }
      )
      if (desktop) await writeFile(`${out}/picked.png`, await desktop.capture())
      else await page.screenshot({ path: `${out}/picked.png` })
    } catch (error) {
      clickError = { name: error.name, message: error.message }
    } finally {
      report.click = await page.evaluate(() => ({
        diagnostics: window.editorBenchmark.endClickDiagnostics(),
        selections: window.editorBenchmark.selections(),
      }))
      report.click.expectedOwner = owner ?? null
      report.click.error = clickError
    }
  }
  assert.deepEqual(
    report.sockets.map(({ field }) => field),
    [mode === 'implicit']
  )
  if (omitCubeContext) assert(report.cubeModuleReplacements > 0)
  if (!desktop) {
    report.chrome = browser.version()
    const browserCdp = await browser.newBrowserCDPSession()
    const { gpu } = await browserCdp.send('SystemInfo.getInfo')
    report.graphics = {
      devices: gpu.devices.map(
        ({ vendorString, deviceString, driverVendor, driverVersion }) => ({
          vendorString,
          deviceString,
          driverVendor,
          driverVersion,
        })
      ),
      renderer: gpu.auxAttributes?.glRenderer,
      webgpu: gpu.featureStatus?.webgpu,
    }
  }
  report.page = await page.evaluate(() => ({
    adapters: window.latticeAdapters,
    longTasks: window.latticeLongTasks,
    deviceCalls: window.latticeDeviceCalls,
    pipeline: window.latticePipeline,
    focus: window.latticeFocus,
    startupMarks: performance
      .getEntriesByType('mark')
      .filter(({ name }) =>
        [
          'code/willAuth',
          'code/didAuth',
          'project/startCollectFiles',
          'project/endCollectFiles',
          'project/startSendProjectToWasm',
          'project/endSendProjectToWasm',
          'code/startInitialEngineConnect',
          'code/endInitialEngineConnect',
        ].includes(name)
      )
      .map(({ name, startTime }) => ({ name, startTime })),
    navigation: performance.getEntriesByType('navigation').map((n) => ({
      start: n.startTime,
      responseEnd: n.responseEnd,
      domInteractive: n.domInteractive,
      loadEnd: n.loadEventEnd,
    })),
    wasm: performance
      .getEntriesByType('resource')
      .filter(
        ({ name }) =>
          new URL(name).origin === location.origin &&
          new URL(name).pathname.includes('.wasm')
      )
      .map((r) => ({
        path: new URL(r.name).pathname,
        start: r.startTime,
        responseEnd: r.responseEnd,
        bytes: r.transferSize,
      })),
  }))
  await cdp.send('Page.stopScreencast')
} catch (error) {
  report.failure = { name: error.name, message: error.message }
  if (desktop && page) {
    report.desktopState = await page
      .evaluate(async () => {
        const { modelingViewContextsService } = await import(
          '/src/lib/kcl/registry/contract.ts'
        )
        const views = window.app?.registry.optional(modelingViewContextsService)
        return {
          electron: Boolean(window.electron),
          url: location.pathname + location.hash,
          readyState: document.readyState,
          gpuLoss: window.latticeGpuLoss ?? null,
          adapters: window.latticeAdapters,
          text: document.body.innerText.slice(0, 1600),
          views: [...(views?.peek().values() ?? [])].map((view) => {
            const scene = view.session.resource.peek()
            return {
              file: view.executor.editor.src.peek(),
              active: Boolean(scene),
              presentation: scene?.presentation,
              renderer: Boolean(scene?.sceneInfra.localRenderer),
              connected: scene?.isConnected(),
              failed: scene?.runtime.failed.peek(),
            }
          }),
        }
      })
      .catch(() => null)
    await page
      .screenshot({ path: `${out}/failure.png`, timeout: 3000 })
      .catch(() => {})
  }
  throw error
} finally {
  clearInterval(timer)
  report.nodeGaps = nodeGaps
  try {
    if (desktop)
      report.processExits = await desktop.processExits().catch(() => null)
    await save()
  } finally {
    await desktop?.close()
    await browser?.close()
  }
}

function coldWitnesses(reference, rect) {
  const [left, top, right, bottom] = rect
  const witnesses = [[], []]
  for (
    let y = Math.floor(reference.height * (top + 0.07));
    y < reference.height * (bottom - 0.1);
    y += 5
  ) {
    for (
      let x = Math.floor(reference.width * (left + 0.04));
      x < reference.width * (right - 0.04);
      x += 5
    ) {
      const color = rgb(reference, x, y)
      if (red(color))
        witnesses[0].push([x / reference.width, y / reference.height])
      if (blue(color))
        witnesses[1].push([x / reference.width, y / reference.height])
    }
  }
  assert(
    witnesses[0].length > 400 && witnesses[1].length > 80,
    'Too few spatial lattice witnesses'
  )
  return (image) => {
    const matches = witnesses.map((points, i) => {
      const accepts = i === 0 ? red : blue
      let matched = 0
      for (const [u, v] of points) {
        const x = Math.floor(u * image.width)
        const y = Math.floor(v * image.height)
        if (
          [-1, 0, 1].some((dx) =>
            [-1, 0, 1].some((dy) => accepts(rgb(image, x + dx, y + dy)))
          )
        )
          matched++
      }
      return matched / points.length
    })
    return { ok: matches[0] >= 0.95 && matches[1] >= 0.9, matches }
  }
}

function rgb(image, x, y) {
  if (x < 0 || x >= image.width || y < 0 || y >= image.height) return []
  const offset = 4 * (y * image.width + x)
  return image.data.subarray(offset, offset + 3)
}

function red([r, g, b]) {
  return r > 70 && r > g * 1.45 && r > b * 1.08
}

function blue([r, g, b]) {
  return g > 65 && b > 65 && Math.min(g, b) > r * 1.45
}

function inspectCold(image, [left, top, right, bottom]) {
  let reds = 0
  let blues = 0
  const scale = image.width / 650
  const step = Math.max(1, Math.round(scale * 2))
  for (
    let y = Math.floor(image.height * (top + 0.07));
    y < image.height * (bottom - 0.1);
    y += step
  ) {
    for (
      let x = Math.floor(image.width * (left + 0.04));
      x < image.width * (right - 0.04);
      x += step
    ) {
      const color = rgb(image, x, y)
      if (red(color)) reds++
      if (blue(color)) blues++
    }
  }
  return { ok: reds >= 180 && blues >= 35, reds, blues }
}

function inspectRadius(image, { centers, radius }, enlarged) {
  const vote = ([u, v]) => {
    const x = Math.floor(u * image.width)
    const y = Math.floor(v * image.height)
    let count = 0
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if (red(rgb(image, x + dx, y + dy))) count++
      }
    }
    return count
  }
  const center = centers.map(vote)
  const edge = radius.map(vote)
  return {
    ok:
      center.every((v) => v >= 6) &&
      (enlarged ? edge.every((v) => v >= 5) : edge.every((v) => v <= 4)),
    center,
    edge,
  }
}
