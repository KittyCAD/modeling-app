// Real-editor recovery controls. Only the deliberately delayed field reply is
// held by Playwright, so the two source revisions can be ordered deterministically.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { zstdDecompressSync } from 'node:zlib'
import { decode } from '@msgpack/msgpack'
import { chromium } from '@playwright/test'
import { classifyImage } from './editor-trace.mjs'

const origin = new URL(process.env.ZDS_URL || 'http://127.0.0.1:15190')
const engine = new URL(
  process.env.EDITOR_ENGINE_WS || 'ws://127.0.0.1:18092/ws/modeling/commands'
)
const out =
  process.argv[2] || '../implicit-results/phase-6b1b-live-editor/recovery'
const local = new Set(['127.0.0.1', 'localhost', '[::1]'])
assert.ok(origin.protocol === 'http:' && local.has(origin.hostname))
assert.ok(engine.protocol === 'ws:' && local.has(engine.hostname))
const isEngine = (url) =>
  url.origin === engine.origin && url.pathname === engine.pathname
const isField = (url) =>
  isEngine(url) && url.searchParams.get('implicit_field') === '1'
const project = '/documents/implicit-editor-recovery'
const seedUrl = new URL('/__implicit_recovery_seed__', origin)
const projectUrl = new URL(`/local/${encodeURIComponent(project)}`, origin)
const source = await readFile('target/implicit-fixtures/one.kcl', 'utf8')
const radius = (x) =>
  source.replace('start = [-35, -22.5]', `start = [${x}, -22.5]`)
assert.notEqual(radius(-34.55), source)
const edited = radius(-34.55)
const invalid = `${source}\nrecoveryIncomplete = (\n`
const assembly = `${edited}
recoverySketch = sketch(on = XY) {
  recoveryCircle = circle(start = [29, 34], center = [26, 34])
}
recoveryProfile = region(point = [26, 34], sketch = recoverySketch)
recoveryBody = extrude(recoveryProfile, length = 8)
`
const fallback = `${assembly}
scaledRecoveryBody = scale(recoveryBody, x = 1, y = 1, z = 1.1)
`
const useDiagnostics = process.env.RECOVERY_DIAGNOSTICS === '1'
const nativeWait = Number(process.env.RECOVERY_NATIVE_WAIT_MS || '45000')
assert.ok(Number.isSafeInteger(nativeWait) && nativeWait > 0)
const hostTime = () => Math.round(performance.now())
const report = {
  sockets: [],
  frames: [],
  fieldPublications: [],
  cases: [],
  diagnostics: [],
}
const recordField = new Map()
let delayNext
let releaseHeld
let notifyHeld
let cancelBeginProbe
const parse = (payload) => {
  try {
    if (typeof payload === 'string') return JSON.parse(payload)
    const compressed =
      payload.length >= 4 && payload.readUInt32LE(0) === 0xfd2fb528
    return decode(compressed ? zstdDecompressSync(payload) : payload)
  } catch {
    return undefined
  }
}
const recordRequest = (index, payload) => {
  const request = parse(payload)
  if (
    request?.type === 'modeling_cmd_req' ||
    request?.type === 'modeling_cmd_batch_req'
  ) {
    const commands = request.requests?.map(({ cmd }) => cmd.type) ?? [
      request.cmd.type,
    ]
    report.frames.push({
      index,
      direction: 'sent',
      atMs: hostTime(),
      commands,
      format: request.cmd?.format?.type,
      begin:
        request.cmd?.type === 'begin_execution'
          ? {
              id: request.cmd_id,
              enableRender: request.cmd.enable_render,
            }
          : undefined,
    })
  } else if (
    request?.type === 'implicit_snapshot' ||
    request?.type === 'preview_export' ||
    request?.type === 'ping'
  ) {
    report.frames.push({
      index,
      direction: 'sent',
      atMs: hostTime(),
      type: request.type,
      token: request.execution_token,
      evaluation: request.evaluation,
    })
  }
  return request
}
const recordResponse = (index, payload) => {
  const response = parse(payload)
  if (!response) {
    report.frames.push({
      index,
      direction: 'received',
      atMs: hostTime(),
      encoding:
        typeof payload === 'string' ? 'unparsed text' : 'unparsed binary',
      length: payload.length,
    })
    return
  }
  report.frames.push({
    index,
    direction: 'received',
    atMs: hostTime(),
    type: response.type,
    response: response.resp?.type,
    modeling: response.resp?.data?.modeling_response?.type,
    requestId: ArrayBuffer.isView(response.request_id)
      ? Buffer.from(response.request_id).toString('hex')
      : response.request_id,
    success: response.success,
    errors: response.errors?.map(({ error_code }) => error_code),
    token: response.execution_token,
    reason: response.reason,
    nativeSolids: response.native_solids,
  })
  return response
}
await mkdir(out, { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN,
  headless: false,
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
})
let page
try {
  const context = await browser.newContext({
    viewport: { width: 1300, height: 900 },
    serviceWorkers: 'block',
  })
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin.origin
      ? route.continue()
      : route.abort()
  )
  // Proxy the field socket only. The native fallback uses the normal browser
  // WebSocket and is observed passively below.
  await context.routeWebSocket(isField, (client) => {
    const index = report.sockets.length
    report.sockets.push({ index, field: true })
    const server = client.connectToServer()
    client.onMessage((payload) => {
      recordRequest(index, payload)
      server.send(payload)
    })
    server.onMessage((payload) => {
      const msg = recordResponse(index, payload)
      if (msg?.type === 'implicit_snapshot_result') {
        recordField.set(msg.execution_token, msg.field)
        if (delayNext) {
          delayNext = false
          releaseHeld = () => client.send(payload)
          notifyHeld(msg.execution_token)
          return
        }
      }
      client.send(payload)
    })
  })
  await context.routeWebSocket(
    (url) => url.host !== origin.host && !isEngine(url),
    (socket) => socket.close()
  )
  await context.route(seedUrl.href, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<title>Local recovery fixture</title>',
    })
  )
  page = await context.newPage()
  let cdp
  if (useDiagnostics) {
    await context.exposeBinding(
      '__recordRecoveryHeartbeat',
      ({ frame }, status) => {
        if (
          frame !== page.mainFrame() ||
          !frame.url().startsWith(projectUrl.href)
        )
          return
        report.diagnostics.push({
          kind: status.kind ?? 'heartbeat',
          atMs: hostTime(),
          attempt: status.attempt,
          frameCount: status.frames,
          timerCount: status.ticks,
          visible: status.visible,
          focused: status.focused,
        })
      }
    )
    await context.addInitScript(() => {
      if (!location.pathname.startsWith('/local/')) return
      const report = (status) =>
        window.__recordRecoveryHeartbeat(status).catch(() => {})
      if (navigator.gpu) {
        let requests = 0
        const requestAdapter = navigator.gpu.requestAdapter.bind(navigator.gpu)
        navigator.gpu.requestAdapter = (...options) => {
          const attempt = ++requests
          void report({ kind: 'gpu-adapter-requested', attempt })
          const result = requestAdapter(...options)
          void result.then(
            (adapter) =>
              report({
                kind: adapter ? 'gpu-adapter-ready' : 'gpu-adapter-unavailable',
                attempt,
              }),
            () => report({ kind: 'gpu-adapter-error', attempt })
          )
          return result
        }
      }
      let frames = 0
      let ticks = 0
      const countFrame = () => {
        frames++
        requestAnimationFrame(countFrame)
      }
      requestAnimationFrame(countFrame)
      setInterval(() => {
        void report({
          frames,
          ticks: ++ticks,
          visible: document.visibilityState === 'visible',
          focused: document.hasFocus(),
        })
      }, 1000)
    })
    cdp = await context.newCDPSession(page)
    await cdp.send('Debugger.enable')
    cdp.on('Debugger.paused', (event) => {
      report.diagnostics.push({
        kind: 'debugger-paused',
        atMs: hostTime(),
        frames: event.callFrames.slice(0, 12).map((frame) => ({
          name: frame.functionName,
          line: frame.location.lineNumber,
        })),
      })
      void cdp.send('Debugger.resume').catch(() => {})
    })
  }
  page.on('pageerror', (error) => {
    report.diagnostics.push({ kind: 'pageerror', name: error.name })
  })
  page.on('console', (message) => {
    if (message.type() !== 'error' || report.diagnostics.length >= 50) return
    const text = message.text()
    const kind = [
      ['sendCommand rejected', 'command-rejected'],
      ['deserialize binary websocket', 'reply-decode'],
      ['Error sending response to rust', 'reply-to-wasm'],
      ['GLB model load failed', 'glb-load'],
    ].find(([phrase]) => text.includes(phrase))?.[1]
    report.diagnostics.push({ kind: kind ?? 'console-error' })
  })
  page.on('websocket', (ws) => {
    const url = new URL(ws.url())
    if (!isEngine(url) || isField(url)) return
    const index = report.sockets.length
    report.sockets.push({ index, field: false })
    ws.on('framesent', ({ payload }) => recordRequest(index, payload))
    if (cdp) {
      const timer = setTimeout(() => {
        report.diagnostics.push({
          kind: 'native-liveness-probe',
          atMs: hostTime(),
        })
        const evaluateTimer = setTimeout(() => {
          report.diagnostics.push({
            kind: 'runtime-probe-timeout',
            atMs: hostTime(),
          })
        }, 2000)
        evaluateTimer.unref()
        void cdp
          .send('Runtime.evaluate', { expression: '1', returnByValue: true })
          .then(() => {
            clearTimeout(evaluateTimer)
            report.diagnostics.push({
              kind: 'runtime-probe-responded',
              atMs: hostTime(),
            })
          })
          .catch(() => clearTimeout(evaluateTimer))
        const debuggerTimer = setTimeout(() => {
          report.diagnostics.push({
            kind: 'debugger-pause-timeout',
            atMs: hostTime(),
          })
        }, 2000)
        debuggerTimer.unref()
        void cdp
          .send('Debugger.pause')
          .then(() => clearTimeout(debuggerTimer))
          .catch(() => clearTimeout(debuggerTimer))
      }, 5000)
      timer.unref()
      cancelBeginProbe = () => clearTimeout(timer)
    }
    ws.on('framereceived', ({ payload }) => {
      const response = recordResponse(index, payload)
      if (response?.resp?.data?.modeling_response?.type === 'begin_execution')
        cancelBeginProbe?.()
    })
    ws.on('close', () => report.frames.push({ index, direction: 'closed' }))
    ws.on('socketerror', () => {
      report.diagnostics.push({ kind: 'native-websocket-error', index })
    })
  })
  await page.goto(seedUrl.href)
  await page.evaluate(
    async ({ project, source }) => {
      const root = await navigator.storage.getDirectory()
      const documents = await root.getDirectoryHandle('documents', {
        create: true,
      })
      const folder = await documents.getDirectoryHandle(
        project.split('/').at(-1),
        { create: true }
      )
      async function write(directory, name, text) {
        const file = await directory.getFileHandle(name, { create: true })
        const stream = await file.createWritable()
        await stream.write(text)
        await stream.close()
      }
      await write(folder, 'main.kcl', source)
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
  await page.goto(projectUrl.href, { waitUntil: 'domcontentloaded' })
  await page.bringToFront()
  await page.waitForFunction(
    () => window.app?.settings.actor.getSnapshot().matches('idle'),
    null,
    { timeout: 45000 }
  )
  await page.evaluate(async () => {
    const { modelingViewContextsService } = await import(
      '/src/lib/kcl/registry/contract.ts'
    )
    const findView = () =>
      [
        ...(window.app.registry
          .optional(modelingViewContextsService)
          ?.peek()
          ?.values() || []),
      ].find((view) => view.executor.editor.src.peek()?.endsWith('/main.kcl'))
    const current = () => findView()?.session.resource.peek()
    const fieldPublications = []
    window.recoveryEditor = {
      state() {
        const view = findView()
        const scene = current()
        const renderer = scene?.sceneInfra.localRenderer
        if (!scene || !renderer) return null
        const field = scene.runtime.implicitField?.peek()
        const execution = view.viewExecution.state.peek()
        const published = execution.successfulSources
        const publishedBytes = published?.files.get(published.src)
        return {
          source: view.executor.editor.contents.peek(),
          successfulSource: publishedBytes
            ? new TextDecoder().decode(publishedBytes)
            : null,
          error: Boolean(execution.error || scene.runtime.failed.peek()),
          busy: execution.running || scene.runtime.executing.peek(),
          connected: scene.isConnected(),
          settled: renderer.isModelSettled,
          selectable: Boolean(
            scene.selection.pickingEnabled.peek() && renderer.getPickView()
          ),
          field: field?.kind ?? null,
          token: field?.kind === 'ready' ? field.token : null,
          submission: renderer.implicitFieldSubmission?.token ?? null,
        }
      },
      observe() {
        current()?.runtime.implicitField?.subscribe((field) => {
          if (field?.kind === 'ready') fieldPublications.push(field.token)
        })
      },
      publications: () => fieldPublications.slice(),
      edit(text) {
        const editor = findView().executor.editor
        editor.dispatch({
          changes: { from: 0, to: editor.contents.peek().length, insert: text },
          userEvent: 'input',
        })
      },
      async frameCamera() {
        await current().sceneInfra.camControls.setCameraToAxis({
          axis: 'z',
          target: { x: 0, y: 0, z: 6 },
          distance: 200,
        })
      },
      atlas() {
        const renderer = current().sceneInfra.localRenderer
        const camera = renderer.camera
        const box = renderer.gpu.renderer.domElement.getBoundingClientRect()
        const project = (x, y, z = 12) => {
          const v = new camera.position.constructor(
            x / 1000,
            z / 1000,
            -y / 1000
          ).project(camera)
          return [
            (box.left + ((v.x + 1) * box.width) / 2) / innerWidth,
            (box.top + ((1 - v.y) * box.height) / 2) / innerHeight,
          ]
        }
        return {
          outside: project(42, 0),
          material: project(0, 0),
          addedBody: project(26, 34, 8),
          holes: Array.from({ length: 100 }, (_, i) => {
            const x = -36 + 8 * (i % 10)
            const y = -22.5 + 5 * Math.floor(i / 10)
            return {
              center: project(x, y),
              radius: [
                [1.2, 0],
                [-1.2, 0],
                [0, 1.2],
                [0, -1.2],
              ].map(([dx, dy]) => project(x + dx, y + dy)),
            }
          }),
        }
      },
      async exportBoundary() {
        const files = await current().runtime.exportModel({
          type: 'rhino',
          coords: {
            forward: { axis: 'y', direction: 'negative' },
            up: { axis: 'z', direction: 'positive' },
          },
          units: 'mm',
        })
        return files
          .filter((file) => file.name.endsWith('.3dm'))
          .map((file) => new Uint8Array(file.contents).toBase64())
      },
    }
  })

  const snapshot = () => page.evaluate(() => window.recoveryEditor.state())
  const edit = (text) =>
    page.evaluate((text) => window.recoveryEditor.edit(text), text)
  async function waitFor({ text, mode, previous }) {
    await page.waitForFunction(
      ({ text, mode, previous }) => {
        const s = window.recoveryEditor.state()
        if (!s || !s.connected || s.busy || s.source !== text) return false
        if (mode === 'error') return s.error && !s.token && !s.selectable
        if (s.error) return false
        if (s.successfulSource !== null && s.successfulSource !== text)
          return false
        if (mode === 'native') return s.selectable && !s.token && s.settled
        return (
          s.token &&
          s.token !== previous &&
          s.submission === s.token &&
          !s.selectable &&
          s.settled
        )
      },
      { text, mode, previous },
      { timeout: mode === 'native' ? nativeWait : 45000 }
    )
    return snapshot()
  }
  async function pixels(name, enlarged = [], extraBody = false) {
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve))
        )
    )
    const atlas = await page.evaluate(() => window.recoveryEditor.atlas())
    const png = await page.screenshot({ path: `${out}/${name}.png` })
    const image = { data: png.toString('base64'), encoding: 'image/png' }
    const plate = await page.evaluate(classifyImage, {
      ...image,
      atlas,
      expected: { count: 1, enlarged },
    })
    if (!extraBody) return plate
    const extra = await page.evaluate(classifyImage, {
      ...image,
      atlas: { outside: atlas.outside, material: atlas.addedBody, holes: [] },
      expected: { count: 0, enlarged: [] },
    })
    return {
      ...plate,
      correct: plate.correct && extra.correct,
      extraBody: extra,
    }
  }
  function verifyField(state, requestedRadius) {
    const encoded = recordField.get(state.token)
    assert.equal(typeof encoded, 'string')
    const field = JSON.parse(encoded)
    assert.equal(field.nodes.length, 2)
    assert.equal(field.nodes[1].op, 'subtract')
    assert.ok(Math.abs(field.nodes[1].curves[0][2] - requestedRadius) < 1e-6)
    assert.ok(
      report.frames.some(
        ({ token, nativeSolids }) => token === state.token && nativeSolids === 0
      )
    )
    return field
  }

  const cold = await waitFor({ text: source, mode: 'field' })
  await page.evaluate(() => window.recoveryEditor.observe())
  await page.evaluate(() => window.recoveryEditor.frameCamera())
  verifyField(cold, 1)
  report.cases.push({
    name: 'cold-field',
    state: cold,
    pixels: await pixels('cold-field'),
  })
  assert.ok(
    report.cases.at(-1).pixels.correct,
    'Cold field pixels do not match the one-hole plate'
  )

  const beforeInvalid = report.frames.length
  await edit(invalid)
  const invalidState = await waitFor({ text: invalid, mode: 'error' })
  assert.equal(report.sockets.length, 1, 'Invalid KCL switched to native')
  assert.ok(
    !report.frames
      .slice(beforeInvalid)
      .some((frame) => frame.type === 'implicit_snapshot_result')
  )
  report.cases.push({ name: 'invalid-kcl', state: invalidState })
  await page.screenshot({ path: `${out}/invalid-kcl.png` })

  await edit(edited)
  const recovered = await waitFor({
    text: edited,
    mode: 'field',
    previous: cold.token,
  })
  verifyField(recovered, 1.45)
  report.cases.push({
    name: 'recovered-field',
    state: recovered,
    pixels: await pixels('recovered-field', [0]),
  })
  assert.ok(
    report.cases.at(-1).pixels.correct,
    'Recovered implicit viewport failed the enlarged-bore pixel checks'
  )
  assert.equal(report.sockets.length, 1)

  // Let the server finish a valid intermediate edit, while retaining its
  // result in the wire adapter. The next edit must invalidate that snapshot.
  delayNext = true
  const held = new Promise((resolve) => {
    notifyHeld = resolve
  })
  await edit(radius(-34.35))
  const obsolete = await Promise.race([
    held,
    new Promise((_, reject) => {
      const timer = setTimeout(
        () => reject(Error('Missing field for superseded edit')),
        30000
      )
      held.then(() => clearTimeout(timer))
    }),
  ])
  await edit(edited)
  assert.equal(typeof releaseHeld, 'function')
  releaseHeld()
  const rapid = await waitFor({
    text: edited,
    mode: 'field',
    previous: recovered.token,
  })
  report.fieldPublications = await page.evaluate(() =>
    window.recoveryEditor.publications()
  )
  assert.ok(
    !report.fieldPublications.includes(obsolete),
    'Superseded result was published'
  )
  assert.ok(
    report.fieldPublications.includes(rapid.token),
    'Latest result was not published'
  )
  verifyField(rapid, 1.45)
  report.cases.push({
    name: 'superseded-reply',
    state: rapid,
    obsolete,
    pixels: await pixels('superseded-reply', [0]),
  })
  assert.ok(report.cases.at(-1).pixels.correct)
  assert.equal(
    report.sockets.length,
    1,
    'Superseded field switched the connection'
  )

  await edit(assembly)
  const multi = await waitFor({
    text: assembly,
    mode: 'field',
    previous: rapid.token,
  })
  const multiPayload = recordField.get(multi.token)
  const multiScene = JSON.parse(multiPayload)
  assert.equal(multiScene.version, 2)
  assert.equal(multiScene.bodies.length, 2)
  assert.equal(new Set(multiScene.bodies.map((body) => body.body)).size, 2)
  assert.ok(multiScene.bodies.some((body) => body.nodes.length === 2))
  assert.ok(
    report.frames.some(
      ({ token, nativeSolids }) => token === multi.token && nativeSolids === 0
    )
  )
  report.cases.push({
    name: 'multi-body-field',
    state: multi,
    pixels: await pixels('multi-body-field', [0], true),
  })
  assert.ok(report.cases.at(-1).pixels.correct)
  await writeFile(`${out}/multi-body-field.json`, multiPayload)

  const beforeFallback = report.frames.length
  await edit(fallback)
  const native = await waitFor({ text: fallback, mode: 'native' })
  assert.deepEqual(
    report.sockets.map(({ field }) => field),
    [true, false],
    'Expected one isolated native fallback connection'
  )
  const nativeEvents = report.frames.slice(beforeFallback)
  assert.ok(
    nativeEvents.some(
      (frame) =>
        frame.index === 0 &&
        frame.type === 'implicit_snapshot_error' &&
        frame.reason === 'unsupported'
    )
  )
  assert.equal(
    nativeEvents.filter(
      (frame) =>
        frame.index === 1 && frame.commands?.includes('begin_execution')
    ).length,
    1
  )
  assert.ok(
    nativeEvents.some((frame) => frame.index === 1 && frame.format === 'gltf')
  )
  await page.evaluate(() => window.recoveryEditor.frameCamera())
  report.cases.push({
    name: 'isolated-native-fallback',
    state: native,
    pixels: await pixels('isolated-native-fallback', [0], true),
  })
  assert.ok(report.cases.at(-1).pixels.correct)
  const [boundary] = await page.evaluate(() =>
    window.recoveryEditor.exportBoundary()
  )
  assert.ok(boundary, 'Missing native fallback boundary')
  await writeFile(
    `${out}/isolated-native-fallback.3dm`,
    Buffer.from(boundary, 'base64')
  )

  await edit(source)
  const retained = await waitFor({ text: source, mode: 'native' })
  assert.equal(
    report.sockets.length,
    2,
    'Following edit did not keep the native connection'
  )
  report.cases.push({
    name: 'native-after-fallback',
    state: retained,
    pixels: await pixels('native-after-fallback'),
  })
  assert.ok(report.cases.at(-1).pixels.correct)
  console.log(
    'Passed real editor invalid, recovered, superseded and single isolated fallback controls.'
  )
} catch (error) {
  report.failure = { name: error.name, message: error.message }
  if (page) {
    await page
      .screenshot({ path: `${out}/failure.png`, timeout: 2000 })
      .catch(() => {})
  }
  throw error
} finally {
  cancelBeginProbe?.()
  await browser.close()
  await writeFile(
    `${out}/recovery.json`,
    `${JSON.stringify(report, null, 2)}\n`
  )
}
