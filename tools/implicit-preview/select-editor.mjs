// Headful test of the real editor, using only user-visible modeling actions.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { zstdDecompressSync } from 'node:zlib'
import { decode } from '@msgpack/msgpack'
import { chromium } from '@playwright/test'
import { PNG } from 'pngjs'
import { attachSelectionObservations } from './select-editor-browser.mjs'

const [output] = process.argv.slice(2)
assert.ok(output, 'Usage: node tools/implicit-preview/select-editor.mjs OUTPUT')
const mode = process.env.EDITOR_MODE ?? 'implicit'
assert.ok(['implicit', 'native'].includes(mode), 'Invalid EDITOR_MODE')
const app = new URL(process.env.ZDS_URL ?? 'http://127.0.0.1:15194')
const engine = new URL(
  process.env.EDITOR_ENGINE_WS ?? 'ws://127.0.0.1:18094/ws/modeling/commands'
)
for (const [url, protocol] of [
  [app, 'http:'],
  [engine, 'ws:'],
]) {
  assert.equal(url.protocol, protocol)
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
  assert.ok(!url.username && !url.password && !url.search && !url.hash)
}
const waitMs = Number(process.env.EDITOR_WAIT_MS ?? 90000)
assert.ok(Number.isSafeInteger(waitMs) && waitMs > 0)
const fixture = await readFile(
  process.env.EDITOR_FIXTURE ??
    new URL('../../target/implicit-fixtures/one.kcl', import.meta.url),
  'utf8'
)
const radius = /\bbore\s*=\s*circle\(start\s*=\s*\[(-[\d.]+),/
const replayGenerated = process.env.EDITOR_REPLAY_GENERATED === '1'
const authorImplicit = process.env.EDITOR_AUTHOR_IMPLICIT === '1'
const modelingLoop = process.env.EDITOR_MODELING_LOOP === '1'
const chamferInteraction = process.env.EDITOR_CHAMFER_INTERACTION
assert.ok(
  !chamferInteraction ||
    (process.env.EDITOR_FIXTURE &&
      ((mode === 'implicit' && chamferInteraction === 'author') ||
        (mode === 'native' && chamferInteraction === 'replay')))
)
const rollingField = process.env.EDITOR_ROLLING_FIELD
const r4PointAndClick = process.env.EDITOR_R4_POINT_AND_CLICK === '1'
assert.ok(!r4PointAndClick || (rollingField === 'r4' && mode === 'implicit'))
const rollingReplay =
  process.env.EDITOR_ROLLING_REPLAY === '1' || Boolean(rollingField)
const radiusPattern = /radius = ([0-9.]+)/
const fieldRadii = {
  r1: ['2', '1'],
  r2: ['1', '0.5'],
  r3: ['2', '1'],
  r4: ['4', '2'],
}
const coldOnly = process.env.EDITOR_COLD_ONLY === '1'
const coldTrace = process.env.EDITOR_COLD_TRACE
const shaderCache = process.env.EDITOR_SHADER_CACHE
const coldCpu = process.env.EDITOR_COLD_CPU === '1'
const coldVsyncOff = process.env.EDITOR_COLD_DISABLE_GPU_VSYNC === '1'
const coldSkipGizmoDraw = process.env.EDITOR_COLD_SKIP_GIZMO_DRAW === '1'
const coldSkipPlaneLabels = process.env.EDITOR_COLD_SKIP_PLANE_LABELS === '1'
const coldSelectionDelay = Number(process.env.EDITOR_COLD_GLB_DELAY_MS ?? 0)
assert.ok(!coldTrace || (coldOnly && ['trace', 'gpu'].includes(coldTrace)))
assert.ok(!shaderCache || coldOnly)
assert.ok(!coldCpu || coldTrace)
assert.ok(!coldVsyncOff || coldOnly)
assert.ok(!coldSkipGizmoDraw || coldOnly)
assert.ok(!coldSkipPlaneLabels || coldOnly)
assert.ok(
  Number.isInteger(coldSelectionDelay) &&
    coldSelectionDelay >= 0 &&
    coldSelectionDelay <= 5000 &&
    (coldSelectionDelay === 0 || (coldOnly && mode === 'implicit'))
)
const loopFromProfile = process.env.EDITOR_LOOP_FROM_PROFILE === '1'
assert.ok(
  !loopFromProfile || (modelingLoop && process.env.EDITOR_FIXTURE),
  'Resuming a modeling loop requires the saved authored profile KCL'
)
const selectionReuse = process.env.EDITOR_SELECTION_REUSE === '1'
assert.ok(
  !selectionReuse || mode === 'implicit',
  'Selection reuse requires implicit mode'
)
const rimOperation = process.env.EDITOR_RIM_OPERATION === '1'
const rimStage = process.env.EDITOR_RIM_STAGE ?? 'baseline'
assert.ok(
  ['baseline', 'field', 'selectable'].includes(rimStage),
  'Unknown rim verification stage'
)
assert.ok(
  rimStage === 'baseline' || rimOperation,
  'Rim stage requires the rim operation'
)
const rimReplay = process.env.EDITOR_REPLAY_RIM
const rimPickReference = process.env.EDITOR_RIM_PICK_REFERENCE
assert.ok(
  !rimPickReference || rimReplay === 'selectable',
  'A replayed rim pick requires selectable replay'
)
assert.ok(
  rimReplay === undefined ||
    ['refusal', 'field', 'selectable', 'native'].includes(rimReplay),
  'Unknown rim replay stage'
)
if (rimReplay) {
  assert.ok(
    process.env.EDITOR_FIXTURE,
    'Rim replay requires the actual saved Fillet KCL'
  )
  assert.equal(mode, rimReplay === 'native' ? 'native' : 'implicit')
  assert.match(fixture, /\bfillet\([\s\S]+\bsideFaces\s*=/)
}
assert.ok(
  !authorImplicit || (mode === 'implicit' && !replayGenerated),
  'Live authoring requires the implicit editor and the original one-hole fixture'
)
if (chamferInteraction) {
  assert.match(fixture, /bevel = chamfer\([\s\S]*?tag = \$bevelFace,?\s*\)/)
} else if (rollingField) {
  assert.equal(mode, 'implicit')
  assert(Object.hasOwn(fieldRadii, rollingField))
  assert.equal(fixture.match(radiusPattern)?.[1], fieldRadii[rollingField][0])
} else if (rollingReplay) {
  assert.equal(mode, 'implicit')
  assert.match(fixture, /selected = edgeId\(result,/)
  assert.match(
    fixture,
    /rounded = fillet\(result, tags = \[selected\], radius = 2\)/
  )
} else if (replayGenerated) {
  assert.ok(mode === 'implicit' && process.env.EDITOR_FIXTURE)
  assert.match(fixture, /faceOf\([^\n]+face\s*=\s*END/)
  assert.ok((fixture.match(/\bcircle\(start\s*=/g)?.length ?? 0) >= 2)
} else {
  assert.equal(fixture.match(radius)?.[1], '-35')
}
const project = 'live-selection'
const seed = new URL('/__live_selection_seed__', app)
const editorURL = new URL(
  '/local/' + encodeURIComponent('/documents/' + project),
  app
)
const controlledStale = process.env.EDITOR_HOLD_STALE === '1'
assert.ok(
  !controlledStale || mode === 'implicit',
  'Stale GLB control requires implicit mode'
)
assert.ok(
  [
    controlledStale,
    authorImplicit,
    replayGenerated,
    rimOperation,
    rimReplay,
    modelingLoop,
    selectionReuse,
    coldOnly,
    rollingReplay,
    chamferInteraction,
  ].filter(Boolean).length <= 1,
  'Run the individual browser probes separately'
)
assert.ok(
  !rimOperation || mode === 'implicit',
  'Rim operation requires implicit mode'
)
const status = {
  chamferInteraction,
  rollingReplay,
  r4PointAndClick,
  mode,
  authorImplicit,
  controlledStale,
  replayGenerated,
  rimOperation,
  rimStage,
  rimReplay,
  modelingLoop,
  loopFromProfile,
  selectionReuse,
  sockets: [],
  wire: [],
  diagnostics: [],
  checkpoints: {},
  failures: [],
}
let holdSelection = false
let holdAuthoringEnd = false
let authoringEndRequest
let heldAuthoringEnd
const heldSelection = []
const pendingFiles = []
const captureMeshes =
  rimOperation ||
  rimReplay ||
  modelingLoop ||
  rollingReplay ||
  chamferInteraction
const recordedMeshes = new Set()
const rollingNodes = new Map()
function recordPublicGeometry(message) {
  const token = message.execution_token
  if (
    !captureMeshes ||
    typeof token !== 'string' ||
    !/^[a-f0-9-]{36}$/i.test(token)
  )
    return
  const key = `${message.type}:${token}`
  if (recordedMeshes.has(key)) return
  if (
    message.type === 'implicit_snapshot_result' &&
    typeof message.field === 'string'
  ) {
    recordedMeshes.add(key)
    if (rollingField) {
      rollingNodes.set(token, JSON.parse(message.field).nodes)
    }
    pendingFiles.push(writeFile(`${output}/${token}.field.json`, message.field))
    return
  }
  if (
    message.type === 'implicit_selection_glb_result' &&
    typeof message.glb === 'string'
  ) {
    recordedMeshes.add(key)
    pendingFiles.push(
      writeFile(
        `${output}/${token}.selection.glb`,
        Buffer.from(message.glb, 'base64')
      )
    )
  }
}
const time = () => performance.timeOrigin + performance.now()
const writeEvidence = () =>
  writeFile(`${output}/evidence.json`, JSON.stringify(status, null, 2) + '\n')
const engineSocket = (url) =>
  url.origin === engine.origin && url.pathname === engine.pathname
await mkdir(output, { recursive: true })
await writeFile(`${output}/input.kcl`, fixture)
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN,
  headless: false,
  args: [
    '--enable-unsafe-webgpu',
    '--ignore-gpu-blocklist',
    ...(coldVsyncOff ? ['--disable-gpu-vsync'] : []),
  ],
  env: shaderCache
    ? {
        ...process.env,
        MESA_SHADER_CACHE_DIR: shaderCache,
        __GL_SHADER_DISK_CACHE_PATH: shaderCache,
      }
    : undefined,
})
const context = await browser.newContext({
  viewport: { width: 1300, height: 900 },
  serviceWorkers: 'block',
})
try {
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === app.origin
      ? route.continue()
      : route.abort()
  )
  await context.routeWebSocket(
    (url) => !engineSocket(url) && url.host !== app.host,
    (socket) => socket.close()
  )
  if (controlledStale || authorImplicit || coldSelectionDelay) {
    await context.routeWebSocket(engineSocket, (socket) => {
      const server = socket.connectToServer()
      if (authorImplicit) {
        socket.onMessage((payload) => {
          if (holdAuthoringEnd && typeof payload === 'string') {
            const message = JSON.parse(payload)
            if (message.cmd?.type === 'end_execution')
              authoringEndRequest = message.cmd_id
          }
          server.send(payload)
        })
      }
      server.onMessage((payload) => {
        if (
          coldSelectionDelay &&
          typeof payload === 'string' &&
          /"type"\s*:\s*"implicit_selection_glb_result"/.test(payload)
        ) {
          const receivedAt = time()
          setTimeout(() => {
            status.coldSelectionHold = { receivedAt, forwardedAt: time() }
            socket.send(payload)
          }, coldSelectionDelay)
          return
        }
        if (
          holdAuthoringEnd &&
          authoringEndRequest &&
          typeof payload === 'string'
        ) {
          const message = JSON.parse(payload)
          if (message.request_id === authoringEndRequest) {
            heldAuthoringEnd = {
              requestId: authoringEndRequest,
              success: message.success,
              heldAt: time(),
              forward: () => socket.send(payload),
            }
            return
          }
        }
        if (
          holdSelection &&
          typeof payload === 'string' &&
          /"type"\s*:\s*"implicit_selection_glb_result"/.test(payload)
        ) {
          const { execution_token: token, native_solids: nativeSolids } =
            JSON.parse(payload)
          heldSelection.push({
            token,
            nativeSolids,
            heldAt: time(),
            forward: () => socket.send(payload),
          })
          return
        }
        socket.send(payload)
      })
    })
  }
  await context.route(seed.href, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<title>Local plate</title>',
    })
  )
  async function patchColdModule(key, path, before, after) {
    const module = new URL(path, app)
    const control = { replaced: 0 }
    status[key] = control
    await context.route(
      (url) => url.origin === module.origin && url.pathname === module.pathname,
      async (route) => {
        const response = await route.fetch()
        const code = await response.text()
        assert.equal(
          code.split(before).length,
          2,
          `Unexpected module structure for ${key}`
        )
        control.replaced++
        await route.fulfill({ response, body: code.replace(before, after) })
      }
    )
  }
  if (coldSkipGizmoDraw) {
    await patchColdModule(
      'gizmoDrawControl',
      '/src/components/gizmo/GizmoRenderer.ts',
      'this.renderer.render(this.scene, this.camera)',
      'void 0'
    )
  }
  if (coldSkipPlaneLabels) {
    const label = 'createLabel(text, background, topLeft) {'
    await patchColdModule(
      'planeLabelControl',
      '/src/clientSideScene/localRenderer/PlaneRenderer.ts',
      label,
      label + ' return new Group();'
    )
  }
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  page.on('pageerror', ({ name }) => {
    status.diagnostics.push({ at: time(), source: 'pageerror', name })
  })
  page.on('console', (message) => {
    if (message.type() !== 'error' && message.type() !== 'warning') return
    const line = message.text().split('\n', 1)[0]
    if (line.startsWith('[LocalRenderer]') || line.startsWith('THREE.WebGPU'))
      status.diagnostics.push({
        at: time(),
        source: message.type(),
        note: line.replace(/https?:\/\/\S+/g, '<url>').slice(0, 240),
      })
  })
  page.on('websocket', (socket) => {
    const url = new URL(socket.url())
    if (!engineSocket(url)) return
    const index = status.sockets.length
    const field = url.searchParams.get('implicit_field') === '1'
    status.sockets.push({ field, at: time() })
    for (const direction of ['framesent', 'framereceived']) {
      socket.on(direction, ({ payload }) => {
        let msg
        try {
          if (typeof payload === 'string') msg = JSON.parse(payload)
          else {
            const zstd =
              payload.length >= 4 && payload.readUInt32LE(0) === 0xfd2fb528
            msg = decode(zstd ? zstdDecompressSync(payload) : payload)
          }
        } catch {
          return
        }
        if (direction === 'framereceived') recordPublicGeometry(msg)
        status.wire.push({
          socket: index,
          at: time(),
          direction,
          type: msg.type,
          response: msg.resp?.type,
          requestId: msg.cmd_id ?? msg.batch_id ?? msg.request_id,
          commands:
            msg.requests?.map(({ cmd }) => cmd?.type) ??
            (msg.cmd?.type ? [msg.cmd.type] : undefined),
          token: msg.execution_token,
          success: msg.success,
          nativeSolids: msg.native_solids,
          buildMs:
            msg.type === 'implicit_selection_glb_result'
              ? msg.build_ms
              : undefined,
          payloadBytes:
            msg.type === 'implicit_selection_glb_result' ||
            msg.type === 'implicit_snapshot_result'
              ? msg.bytes
              : undefined,
          snapshotEvaluation:
            msg.type === 'implicit_snapshot' ? msg.evaluation : undefined,
          snapshotError:
            msg.type === 'implicit_snapshot_error' ? msg.reason : undefined,
          selectionError:
            msg.type === 'implicit_selection_glb_error'
              ? msg.reason
              : undefined,
          errorCodes: msg.errors?.map(({ error_code }) => error_code),
        })
      })
    }
  })
  await page.goto(seed.href)
  await page.evaluate(
    async ({ project, fixture }) => {
      const root = await navigator.storage.getDirectory()
      const documents = await root.getDirectoryHandle('documents', {
        create: true,
      })
      const folder = await documents.getDirectoryHandle(project, {
        create: true,
      })
      async function write(dir, name, value) {
        const handle = await dir.getFileHandle(name, { create: true })
        const stream = await handle.createWritable()
        await stream.write(value)
        await stream.close()
      }
      await write(folder, 'main.kcl', fixture)
      await write(
        root,
        'settings.toml',
        `
[settings.modeling]
use_local_renderer = true
enable_ssao = false
camera_projection = "orthographic"
[settings.app.appearance]
theme = "light"
[settings.plugins]
zookeeper = false
cloud-sync = false
`
      )
    },
    { project, fixture }
  )

  const state = () => page.evaluate(() => window.selectionEvidence?.state())
  const source = () => page.evaluate(() => window.selectionEvidence.source())
  async function checkpoint(name, extra = {}) {
    if (name === 'cold' || name === 'cold-blocked') {
      status.startupReadiness = await page
        .evaluate(() => window.selectionStartupEvidence ?? [])
        .catch(() => [])
    }
    status.checkpoints[name] = {
      at: time(),
      state: await state(),
      ...extra,
    }
    await page.screenshot({ path: `${output}/${name}.png` })
    await writeEvidence()
  }
  async function verifyReady(previousRevision = -1, previousToken = null) {
    await page.waitForFunction(
      ({ mode, previousRevision, previousToken }) => {
        const s = window.selectionEvidence?.state()
        if (!s || s.running || s.executing || s.revision <= previousRevision)
          return false
        if (s.failure) throw new Error('KCL execution failed.')
        if (!s.pickingEnabled || !s.currentLocalPicker) return false
        return (
          mode === 'native' ||
          Boolean(
            s.implicitToken &&
              s.implicitToken !== previousToken &&
              s.selectionToken === s.implicitToken
          )
        )
      },
      { mode, previousRevision, previousToken },
      { timeout: waitMs }
    )
    const current = await state()
    if (mode === 'implicit') {
      for (const type of [
        'implicit_snapshot_result',
        'implicit_selection_glb_result',
      ]) {
        const reply = status.wire.find(
          (frame) =>
            frame.direction === 'framereceived' &&
            frame.type === type &&
            frame.token === current.implicitToken
        )
        assert.equal(reply?.nativeSolids, 0, `Unproven zero-native ${type}`)
      }
      assert.ok(
        status.sockets.every(({ field }) => field),
        'Native fallback used'
      )
    } else {
      assert.ok(
        status.sockets.length > 0 &&
          status.sockets.every(({ field }) => !field),
        'The native control connected to a field session'
      )
    }
    return current
  }
  async function navigateScene() {
    await page.goto(editorURL.href, {
      waitUntil: 'domcontentloaded',
      timeout: waitMs,
    })
    await page.bringToFront()
  }
  async function attachScene() {
    await page.waitForFunction(
      () => window.app?.settings.actor.getSnapshot().matches('idle'),
      null,
      { timeout: waitMs }
    )
    const deadline = Date.now() + waitMs
    while (true) {
      try {
        if (
          await page.evaluate(
            attachSelectionObservations,
            mode === 'implicit' || coldOnly
          )
        )
          break
      } catch (error) {
        if (!error.message.includes('Execution context was destroyed'))
          throw error
      }
      assert.ok(Date.now() < deadline, 'No connected local editor')
      await page.waitForTimeout(200)
    }
  }
  async function openScene() {
    await navigateScene()
    await attachScene()
    await verifyReady()
    await page.evaluate(() => window.selectionEvidence.topCamera())
  }
  async function recordedFrame(predicate, failure) {
    const deadline = Date.now() + waitMs
    while (Date.now() < deadline) {
      const reply = status.wire.find(predicate)
      if (reply) return reply
      await page.waitForTimeout(25)
    }
    throw new Error(failure)
  }
  async function replayRim() {
    if (rimReplay === 'refusal') {
      await navigateScene()
      const refused = await recordedFrame(
        (frame) =>
          frame.direction === 'framereceived' &&
          frame.type === 'implicit_snapshot_error',
        'Expected a typed implicit field refusal'
      )
      const request = status.wire.find(
        (frame) =>
          frame.type === 'implicit_snapshot' && frame.token === refused.token
      )
      assert.equal(request?.snapshotEvaluation, 'succeeded_and_drained')
      assert.equal(refused.snapshotError, 'unrenderable')
      assert.equal(status.sockets[refused.socket]?.field, true)
      await checkpoint('rim-replay-typed-refusal', { refused, request })
      return
    }
    if (rimReplay === 'field') {
      await navigateScene()
      await attachScene()
      await waitForField()
      await page.evaluate(() => window.selectionEvidence.topCamera())
    } else {
      await openScene()
    }
    assert.equal(await source(), fixture, 'Replay changed the saved KCL')
    await checkpoint('rim-replay-view')
    const blendRadius = Number(fixture.match(rimRadius)?.[1])
    assert.ok(Number.isFinite(blendRadius) && blendRadius > 0)
    await captureRim('rim-replay-closeup', blendRadius)
    if (rimPickReference) {
      const prior = JSON.parse(await readFile(rimPickReference, 'utf8'))
      const edge = prior.checkpoints['rim-operation-dialog'].selected.reference
      assert.equal(edge.type, 'edge')
      assert.equal(edge.side_faces.length, 2)
      await verifyRoundedPick('rim-replay', blendRadius, edge)
    }
  }
  async function waitForField(previousToken = null) {
    await page.waitForFunction(
      (previous) => {
        const view = window.selectionEvidence?.state()
        return (
          view &&
          !view.running &&
          !view.executing &&
          !view.failure &&
          view.implicitToken &&
          view.implicitToken !== previous &&
          view.fieldSubmission?.token === view.implicitToken
        )
      },
      previousToken,
      { timeout: waitMs }
    )
    const view = await state()
    const reply = status.wire.find(
      (frame) =>
        frame.type === 'implicit_snapshot_result' &&
        frame.token === view.implicitToken
    )
    assert.equal(reply?.nativeSolids, 0)
    assert.equal(
      status.sockets.length,
      1,
      'Field operation replaced its original connection'
    )
    assert.equal(status.sockets[0].field, true)
    return view
  }
  async function clickWorld(world, button = 'left') {
    const viewportPoint = await page.evaluate(
      (point) => window.selectionEvidence.project(point),
      world
    )
    const onViewport = await page.evaluate(({ x, y }) => {
      const target = document.elementFromPoint(x, y)
      return (
        Boolean(target?.closest('[data-testid="stream"]')) &&
        !target?.closest('[data-testid="modeling-dialog"]')
      )
    }, viewportPoint)
    assert.ok(onViewport, 'The projected witness is obscured by editor UI')
    await page.mouse.click(viewportPoint.x, viewportPoint.y, { button })
    return { world, viewportPoint }
  }
  async function attempt(name, fn) {
    try {
      await fn()
      return true
    } catch (error) {
      status.failures.push({ case: name, message: error.message })
      const failedSource = await source().catch(() => undefined)
      if (typeof failedSource === 'string') {
        await writeFile(`${output}/${name}-blocked.kcl`, failedSource)
      }
      await checkpoint(name + '-blocked')
      await page.keyboard.press('Escape')
      return false
    }
  }
  async function pickCap(name, world = [5, 5, 12]) {
    const cap = await clickWorld(world)
    const clickTime = time()
    await page.waitForFunction(
      () =>
        window.selectionEvidence
          .state()
          ?.references.some(({ reference }) => reference.type === 'face'),
      null,
      { timeout: 8000 }
    )
    const selected = (await state()).references.find(
      ({ reference }) => reference.type === 'face'
    )
    const capEnd =
      selected?.artifact?.type === 'cap' &&
      String(selected.artifact.subType).toLowerCase() === 'end'
    await checkpoint(name + '-face', { ...cap, clickTime, selected })
    assert.ok(capEnd, 'Picked face did not resolve to the extruded end cap')
    return selected
  }
  async function requestSketch(name, world = [5, 5, 12]) {
    await pickCap(name, world)
    const before = await source()
    await clickWorld(world, 'right')
    const action = page.getByText('Start sketch on selection', { exact: true })
    await action.waitFor({ timeout: 8000 })
    assert.ok(await action.isEnabled(), 'Start sketch on selection is disabled')
    await action.click({ timeout: 8000 })
    return before
  }
  async function startSketch(name) {
    const before = await requestSketch(name)
    await page.getByTestId('sketch-exit').waitFor({ timeout: 15000 })
    await page.waitForFunction(
      (previous) =>
        window.selectionEvidence.state()?.activeInteraction === 'kcl.sketch' &&
        window.selectionEvidence.source() !== previous,
      before,
      { timeout: 15000 }
    )
    const initial = await source()
    await writeFile(`${output}/${name}-empty.kcl`, initial)
    const sketches = (text) =>
      text.matchAll(/^\s*(\w+)\s*=\s*sketch\(on\s*=\s*(\w+)\)/gm)
    const previousSketches = new Set(
      [...sketches(before)].map((match) => match[1])
    )
    const newSketches = [...sketches(initial)].filter(
      (match) => !previousSketches.has(match[1])
    )
    const binding = newSketches[0]?.[2]
    const face = [
      ...initial.matchAll(
        /\b(\w+)\s*=\s*faceOf\(\s*(body[01])\s*,\s*face\s*=\s*END\s*\)/g
      ),
    ].find((match) => match[1] === binding)
    assert.ok(
      newSketches.length === 1 && face,
      'Expected the normal code mod to append a sketch on the selected cap'
    )
    if (authorImplicit)
      assert.equal(
        face[2],
        'body1',
        'Sketch must reference the cut result body'
      )
    return { before, initial, faceExpression: face[0] }
  }
  async function placeCircleCenter(center, initial) {
    const circle = page.getByTestId('circle-center')
    await circle.click({ timeout: 10000 })
    const centerClick = await clickWorld(center)
    await page.waitForFunction(
      (text) => window.selectionEvidence.source() !== text,
      initial,
      { timeout: 15000 }
    )
    return centerClick
  }
  const circles = (text) => text.match(/\bcircle\(start\s*=/g)?.length ?? 0
  async function enterAndDraw(name, center, rim) {
    const baseline = await state()
    const { before, initial, faceExpression } = await startSketch(name)
    const centerClick = await placeCircleCenter(center, initial)
    const afterCenter = await source()
    const rimClick = await clickWorld(rim)
    await page.waitForFunction(
      (text) => window.selectionEvidence.source() !== text,
      afterCenter,
      { timeout: 15000 }
    )
    const generated = await source()
    assert.equal(circles(generated), circles(before) + 1)
    // Preserve the exact source even if the dimension check fails.
    await writeFile(`${output}/${name}.kcl`, generated)
    const finalCircle = generated.slice(generated.lastIndexOf('circle('))
    const start = finalCircle.match(/\bstart\s*=\s*\[([^,]+),([^\]]+)\]/)
    const middle = finalCircle.match(/\bcenter\s*=\s*\[([^,]+),([^\]]+)\]/)
    assert.ok(start && middle, 'Generated circle has no measurable witness')
    const millimeters = (value) =>
      Number(
        value
          .trim()
          .replace(/^var\s+/, '')
          .replace(/mm$/, '')
      )
    const drawnRadius = Math.hypot(
      millimeters(start[1]) - millimeters(middle[1]),
      millimeters(start[2]) - millimeters(middle[2])
    )
    const centerError = Math.hypot(
      millimeters(middle[1]) - center[0],
      millimeters(middle[2]) - center[1]
    )
    const targetRadius = Math.hypot(
      ...rim.map((coordinate, index) => coordinate - center[index])
    )
    assert.ok(
      Math.abs(drawnRadius - targetRadius) < 0.75,
      'Generated circle radius differs from the click witnesses'
    )
    assert.ok(
      centerError < 0.75,
      'Generated circle center differs from its click witness'
    )
    await checkpoint(name + '-sketch', {
      faceExpression,
      centerClick,
      rimClick,
      drawnRadius,
      targetRadius,
      centerError,
    })
    const beforeExit = await state()
    const exitWireStart = status.wire.length
    await page.getByTestId('sketch-exit').click({ timeout: 10000 })
    if (authorImplicit) {
      const committed = await verifyReady(
        beforeExit.revision,
        beforeExit.implicitToken ?? baseline.implicitToken
      )
      await page
        .getByTestId('sketch-exit')
        .waitFor({ state: 'hidden', timeout: waitMs })
      assert.equal(
        await source(),
        generated,
        'Exit changed the committed sketch source'
      )
      assert.equal(
        status.sockets.length,
        1,
        'Sketch authoring replaced the implicit socket'
      )
      const exitTraffic = status.wire.slice(exitWireStart)
      const begin = exitTraffic.find(
        (frame) =>
          frame.commands?.includes('begin_execution') &&
          frame.requestId === committed.implicitToken
      )
      const end = exitTraffic.find(
        (frame) =>
          frame.commands?.includes('end_execution') && frame.at >= begin?.at
      )
      const acknowledgedEnd =
        end &&
        exitTraffic.find(
          (frame) =>
            frame.direction === 'framereceived' &&
            frame.requestId === end.requestId &&
            frame.success === true
        )
      assert.ok(
        begin && acknowledgedEnd,
        'Committed sketch has no matching guarded Begin and acknowledged End'
      )
      await checkpoint(name + '-committed', {
        baseline,
        beforeExit,
        committed,
        begin,
        acknowledgedEnd,
      })
      return
    }
    await page.getByTestId('sketch-exit').waitFor({
      state: 'hidden',
      timeout: waitMs,
    })
    await verifyReady()
    assert.equal(
      await source(),
      generated,
      'Native Exit changed the authored sketch source'
    )
    await checkpoint(name + '-finished')
    // Await the real editor's autosave, then reopen the same file to prove the
    // exact source generated by clicks executes in a fresh scene.
    await page.waitForFunction(
      async ({ project, generated }) => {
        const root = await navigator.storage.getDirectory()
        const documents = await root.getDirectoryHandle('documents')
        const folder = await documents.getDirectoryHandle(project)
        const handle = await folder.getFileHandle('main.kcl')
        return (await (await handle.getFile()).text()) === generated
      },
      { project, generated },
      { timeout: waitMs }
    )
    await openScene()
    assert.equal(
      await source(),
      generated,
      'Reopened source differs from the UI output'
    )
    await checkpoint(name + '-replayed')
  }
  async function cancelDraft() {
    const { before, initial } = await startSketch('cancel-draft')
    await placeCircleCenter([-4, -8, 12], initial)
    const draft = await source()
    assert.equal(
      circles(draft),
      circles(before) + 1,
      'Expected a draft Circle before Escape'
    )
    await checkpoint('cancel-draft-before-escape')
    await page.keyboard.press('Escape')
    await page.waitForFunction(
      (count) =>
        (window.selectionEvidence?.source()?.match(/\bcircle\(start\s*=/g)
          ?.length ?? 0) === count,
      circles(before),
      { timeout: waitMs }
    )
    assert.equal((await state()).activeInteraction, 'kcl.sketch')
    const cancelled = await source()
    await writeFile(`${output}/cancel-draft-cleaned.kcl`, cancelled)
    await checkpoint('cancel-draft-cleaned')
    await page.getByTestId('sketch-exit').click({ timeout: 10000 })
    await page
      .getByTestId('sketch-exit')
      .waitFor({ state: 'hidden', timeout: waitMs })
    await verifyReady()
    assert.equal(
      circles(await source()),
      circles(before),
      'Cancelled circle survived sketch exit'
    )
    assert.equal(
      status.sockets.length,
      1,
      'Sketch cancel replaced the implicit socket'
    )
    await checkpoint('cancel-draft-exited')
  }
  async function supersedeSketchEntry() {
    const before = await state()
    const sourceBefore = await source()
    const wireStart = status.wire.length
    await page.evaluate(() => window.selectionEvidence.watchImplicitFields())
    holdAuthoringEnd = true
    try {
      assert.equal(await requestSketch('superseded-sketch'), sourceBefore)
      const deadline = Date.now() + waitMs
      while (!heldAuthoringEnd) {
        assert.ok(
          Date.now() < deadline,
          'No live End reply to hold during sketch entry'
        )
        await page.waitForTimeout(30)
      }
      assert.equal(heldAuthoringEnd.success, true)
      const { requestId, heldAt } = heldAuthoringEnd
      const supersededBegin = status.wire
        .slice(wireStart)
        .find((frame) => frame.commands?.includes('begin_execution'))
      assert.ok(
        supersededBegin?.requestId,
        'Sketch entry did not issue a guarded Begin'
      )
      const sourceWhilePending = await source()
      assert.equal(
        sourceWhilePending,
        sourceBefore,
        'Sketch source published before its End acknowledgment'
      )
      await editRadius('-34.55', '-34.35')
      const expected = await source()
      assert.equal(
        expected,
        sourceBefore.replace(radius, (match) =>
          match.replace('-34.55', '-34.35')
        )
      )
      const afterEditing = await state()
      assert.equal(afterEditing.pickingEnabled, false)
      holdAuthoringEnd = false
      heldAuthoringEnd.forward()
      heldAuthoringEnd = undefined
      const recovered = await verifyReady(before.revision, before.implicitToken)
      assert.notEqual(recovered.implicitToken, supersededBegin.requestId)
      assert.equal(
        await source(),
        expected,
        'Stale sketch entry replaced the external edit'
      )
      await page
        .getByTestId('sketch-exit')
        .waitFor({ state: 'hidden', timeout: waitMs })
      const published = await page.evaluate(() =>
        window.selectionEvidence.stopWatchingImplicitFields()
      )
      assert.ok(
        !published.some(({ token }) => token === supersededBegin.requestId),
        'Superseded sketch execution briefly published a field'
      )
      assert.equal(
        status.sockets.length,
        1,
        'Stale authoring replaced the implicit socket'
      )
      await page.evaluate(() => window.selectionEvidence.topCamera())
      await pickCap('stale-recovery')
      await writeFile(`${output}/stale-recovered.kcl`, expected)
      await checkpoint('stale-recovered', {
        before,
        afterEditing,
        recovered,
        heldEnd: { requestId, heldAt },
        supersededBegin,
        published,
      })
    } finally {
      holdAuthoringEnd = false
      // A failed witness should not leave its WebSocket permanently blocked.
      if (heldAuthoringEnd) heldAuthoringEnd.forward()
      await page.evaluate(() =>
        window.selectionEvidence.stopWatchingImplicitFields()
      )
    }
  }
  async function editRadius(from, to) {
    return editLiteral(radius, from, to)
  }
  async function editLiteral(pattern, from, to) {
    const codeButton = page.getByTestId('code-pane-button')
    if ((await codeButton.getAttribute('aria-expanded')) !== 'true')
      await codeButton.click()
    const code = page.getByTestId('area-editors.code').locator('.cm-content')
    await code.focus()
    const original = await source()
    const match = original.match(pattern)
    assert.equal(match?.[1], from)
    const fromOffset = match.index + match[0].indexOf(from)
    // The chosen literal may be scrolled out of view. Use the normal
    // CodeMirror selection API, then actual keyboard input for the edit.
    await code.evaluate(
      (element, { fromOffset, toOffset }) => {
        const editor = window.EditorView.findFromDOM(element)
        if (!editor) throw new Error('The Code pane has no mounted editor')
        editor.focus()
        editor.dispatch({
          selection: { anchor: fromOffset, head: toOffset },
          scrollIntoView: true,
        })
      },
      { fromOffset, toOffset: fromOffset + from.length }
    )
    await page.keyboard.insertText(to)
    assert.equal((await source()).match(pattern)?.[1], to)
  }
  async function edgeControl(radiusMm, name = 'edited-rim-edge') {
    const ring = await clickWorld([-36 + radiusMm, -22.5, 12])
    await page.waitForFunction(
      () =>
        window.selectionEvidence
          .state()
          ?.references.some(
            ({ reference }) =>
              reference.type === 'edge' || reference.type === 'coedge'
          ),
      null,
      { timeout: 6000 }
    )
    await checkpoint(name, ring)
  }
  const rimRadius = /\bradius\s*=\s*(\d+(?:\.\d+)?)/
  const rimPoint = (distance) => [-36 + distance, -22.5, 12]
  async function captureRim(name, blendRadius) {
    await page.evaluate(() =>
      window.selectionEvidence.focusTop([-36, -22.5, 12], 7)
    )
    // Isolated world-space witnesses on a shared camera pose. These are raw
    // pixels, so the result keeps presentation separate from software draw submission.
    const samples = [
      ['bore', 0.55],
      ['insideBlend', 1 + blendRadius * 0.35],
      ['outwardBlend', 1 + blendRadius * 0.65],
      ['cap', 1 + blendRadius + 0.2],
    ]
    const points = samples.map(([label, distance]) => ({
      label,
      world: rimPoint(distance),
    }))
    const locations = await page.evaluate(
      (witnesses) =>
        witnesses.map((w) => ({
          ...w,
          viewportPoint: window.selectionEvidence.project(w.world),
        })),
      points
    )
    const path = `${output}/${name}.png`
    await page.mouse.move(0, 0)
    const data = await page.screenshot({ path, scale: 'css' })
    const png = PNG.sync.read(data)
    for (const witness of locations) {
      const { x, y } = witness.viewportPoint
      const offset = (Math.round(y) * png.width + Math.round(x)) * 4
      witness.rgba = Array.from(png.data.subarray(offset, offset + 4))
    }
    status.checkpoints[name] = {
      at: time(),
      state: await state(),
      witnesses: locations,
    }
    await writeEvidence()
  }
  async function verifyRoundedPick(name, blendRadius, oldReference) {
    const point = await clickWorld(rimPoint(1 + blendRadius * 0.55))
    const started = time()
    await page.waitForFunction(
      () =>
        window.selectionEvidence
          .state()
          ?.references.some(
            ({ reference, artifact }) =>
              reference.type === 'face' && artifact?.type === 'edgeCut'
          ),
      null,
      { timeout: 9000 }
    )
    const blend = (await state()).references.find(
      ({ artifact }) => artifact?.type === 'edgeCut'
    )
    assert.ok(
      blend,
      'Rounded face did not resolve to its originating edgeCut artifact'
    )
    await checkpoint(`${name}-blend-picked`, {
      point,
      blend,
      observationDelayMs: time() - started,
    })
    const originalFaces = await page.evaluate(
      (ids) => window.selectionEvidence.artifactKinds(ids),
      oldReference.side_faces
    )
    const contacts = [
      ['bore', 1, originalFaces.find(({ kind }) => kind === 'wall')?.id],
      [
        'cap',
        1 + blendRadius,
        originalFaces.find(({ kind }) => kind === 'cap')?.id,
      ],
    ]
    for (const [seam, distance, originalFace] of contacts) {
      assert.ok(
        originalFace,
        `No solved ${seam} contact in the selected sharp edge`
      )
      const witness = await clickWorld(rimPoint(distance))
      await page.waitForFunction(
        ({ blendId, originalFace }) =>
          window.selectionEvidence
            .state()
            ?.references.some(
              ({ reference }) =>
                reference.type === 'edge' &&
                reference.side_faces.length === 2 &&
                reference.side_faces.includes(blendId) &&
                reference.side_faces.includes(originalFace)
            ),
        { blendId: blend.reference.face_id, originalFace },
        { timeout: 9000 }
      )
      const side = (await state()).references.find(
        ({ reference }) => reference.type === 'edge'
      )
      await checkpoint(`${name}-${seam}-seam`, { witness, side, originalFace })
    }
  }
  async function tryRimFillet() {
    const before = await state()
    const original = await source()
    await edgeControl(1, 'rim-selected')
    const selected = (await state()).references.find(
      ({ reference }) => reference.type === 'edge'
    )
    assert.equal(selected?.reference.side_faces.length, 2)
    const command = page.getByTestId('fillet3d')
    if (!(await command.isVisible()) || !(await command.isEnabled())) {
      await checkpoint('rim-operation-unavailable', { selected })
      return
    }
    await command.click()
    const dialog = page.getByTestId('modeling-dialog')
    await dialog.waitFor({ timeout: 10000 })
    const selection = dialog.getByRole('button', {
      name: 'Select Selection',
      exact: true,
    })
    if (await selection.isVisible()) await selection.click()
    const radiusInput = dialog.getByRole('textbox', {
      name: /^radius(?: \*)?$/i,
    })
    await radiusInput.click()
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.insertText('0.25')
    const submit = dialog.getByRole('button', { name: 'Submit', exact: true })
    await checkpoint('rim-operation-dialog', {
      selected,
      submittable: await submit.isEnabled(),
    })
    if (!(await submit.isEnabled())) return
    await submit.click()
    await page.waitForFunction(
      (text) => window.selectionEvidence?.source() !== text,
      original,
      { timeout: waitMs }
    )
    const generated = await source()
    await writeFile(`${output}/rim-fillet.kcl`, generated)
    assert.match(generated, /\bfillet\([\s\S]+\bsideFaces\s*=/)
    await page.waitForFunction(
      (token) => {
        const s = window.selectionEvidence?.state()
        return (
          s &&
          !s.running &&
          !s.executing &&
          (s.failure || s.implicitToken !== token)
        )
      },
      before.implicitToken,
      { timeout: waitMs }
    )
    const after = await state()
    const reply = status.wire.find(
      (frame) =>
        frame.direction === 'framereceived' &&
        frame.type === 'implicit_snapshot_result' &&
        frame.token === after.implicitToken
    )
    await checkpoint('rim-operation-settled', {
      before,
      after,
      selected,
      reply,
    })
    if (after.implicitToken) {
      assert.equal(reply?.nativeSolids, 0)
      assert.equal(status.sockets.length, 1)
    }
    if (rimStage !== 'baseline') {
      const ready = await waitForField(before.implicitToken)
      if (rimStage === 'selectable')
        await verifyReady(before.revision, before.implicitToken)
      await captureRim('rim-created-closeup', 0.25)
      if (rimStage === 'selectable')
        await verifyRoundedPick('rim-created', 0.25, selected.reference)
      await editLiteral(rimRadius, '0.25', '0.4')
      const edited = await waitForField(ready.implicitToken)
      if (rimStage === 'selectable')
        await verifyReady(ready.revision, ready.implicitToken)
      await captureRim('rim-radius-edited-closeup', 0.4)
      if (rimStage === 'selectable')
        await verifyRoundedPick('rim-radius-edited', 0.4, selected.reference)
      await writeFile(`${output}/rim-fillet-edited.kcl`, await source())
      assert.notEqual(edited.implicitToken, ready.implicitToken)
    }
  }

  async function waitForSketch(previous) {
    await page.getByTestId('sketch-exit').waitFor({ timeout: waitMs })
    await page.waitForFunction(
      (text) =>
        window.selectionEvidence.state()?.activeInteraction === 'kcl.sketch' &&
        window.selectionEvidence.source() !== text,
      previous,
      { timeout: waitMs }
    )
  }
  async function drawRectangle(name, corner, opposite, focus) {
    const before = await source()
    const lines = (text) => text.match(/\bline\(start\s*=/g)?.length ?? 0
    const midpoint = corner.map(
      (coordinate, i) => (coordinate + opposite[i]) / 2
    )
    if (focus) await focus(midpoint)
    else
      await page.evaluate(
        (point) => window.selectionEvidence.focusTop(point, 45),
        midpoint
      )
    await page.getByTestId('corner-rectangle').click({ timeout: 10000 })
    const first = await clickWorld(corner)
    const next = await page.evaluate(
      (point) => window.selectionEvidence.project(point),
      opposite
    )
    // The first click only seeds draft IDs. The rectangle tool does not
    // publish its four source lines until normal pointer motion updates it.
    const deadline = Date.now() + 12000
    while (lines(await source()) < lines(before) + 4 && Date.now() < deadline) {
      await page.mouse.move(next.x + 1, next.y)
      await page.mouse.move(next.x, next.y)
      await page.waitForTimeout(150)
    }
    assert.equal(
      lines(await source()),
      lines(before) + 4,
      'Opposite-corner mouse movement did not publish a four-line rectangle draft'
    )
    await checkpoint(name + '-draft', { first, opposite, viewportPoint: next })
    const second = await clickWorld(opposite)
    const sketch = await source()
    assert.equal(lines(sketch), lines(before) + 4)
    await writeFile(`${output}/${name}.kcl`, sketch)
    await checkpoint(name + '-drawing', { first, second })
    const beforeExit = await state()
    await page.getByTestId('sketch-exit').click()
    await page
      .getByTestId('sketch-exit')
      .waitFor({ state: 'hidden', timeout: waitMs })
    const committed = await verifyReady()
    assert.equal(await source(), sketch)
    if (mode === 'implicit')
      assert.notEqual(committed.implicitToken, beforeExit.implicitToken)
    await checkpoint(name + '-exited', { beforeExit, committed })
  }

  async function extrudeRectangle(name, point, length, options = {}) {
    const before = await state()
    const previousSource = await source()
    await page.getByTestId('extrude').click({ timeout: 10000 })
    const dialog = page.getByTestId('modeling-dialog')
    await dialog.waitFor({ timeout: waitMs })
    const profiles = dialog.getByRole('button', {
      name: 'Select Profiles',
      exact: true,
    })
    // The dialog covers the right half of the stream. Pan the world-space
    // witness into the uncovered left half before sending a real mouse click.
    if (options.focus) await options.focus(point)
    else
      await page.evaluate(
        ([x, y, z]) => window.selectionEvidence.focusTop([x + 7, y, z], 45),
        point
      )
    const click = await clickWorld(point)
    const picker = await page.evaluate(() =>
      window.selectionEvidence.profilePicker()
    )
    await checkpoint(name + '-region-clicked', { click, picker })
    if (options.retryProfileClick) {
      // The newly authored region and progressive cap can arrive in
      // successive frames. Move over the real region before retrying.
      const deadline = Date.now() + 6500
      while (
        !/1 region/i.test(await profiles.innerText()) &&
        Date.now() < deadline
      ) {
        await page.mouse.move(click.viewportPoint.x + 1, click.viewportPoint.y)
        await page.mouse.move(click.viewportPoint.x, click.viewportPoint.y)
        await page.waitForTimeout(250)
        if (!/1 region/i.test(await profiles.innerText()))
          await clickWorld(point)
        await page.waitForTimeout(250)
      }
    }
    await page.waitForFunction(
      () =>
        [
          ...document.querySelectorAll(
            '[data-testid="modeling-dialog"] button'
          ),
        ].some(
          (item) =>
            item.getAttribute('aria-label') === 'Select Profiles' &&
            /1 region/i.test(item.textContent ?? '')
        ),
      null,
      { timeout: 11000 }
    )
    assert.match(await profiles.innerText(), /1 region/i)
    await checkpoint(name + '-region-picked', { click })
    if (length !== 5) {
      const input = dialog.getByRole('textbox', { name: /^length(?: \*)?$/i })
      await input.click()
      await page.keyboard.press('ControlOrMeta+A')
      await page.keyboard.insertText(String(length))
    }
    const submit = dialog.getByRole('button', { name: 'Submit', exact: true })
    assert.ok(await submit.isEnabled(), 'Picked region did not enable Extrude')
    const submittedAt = time()
    await submit.click()
    await dialog.waitFor({ state: 'hidden', timeout: waitMs })
    await page.waitForFunction(
      (text) => window.selectionEvidence.source() !== text,
      previousSource,
      { timeout: waitMs }
    )
    const generated = await source()
    const extrudes = (text) => text.match(/\bextrude\(/g)?.length ?? 0
    assert.equal(extrudes(generated), extrudes(previousSource) + 1)
    const names = [...generated.matchAll(/\b(\w+)\s*=\s*extrude\(/g)]
    const id = names.at(-1)?.[1]
    assert.ok(id, 'Extrude UI output did not declare a result body')
    await writeFile(`${output}/${name}.kcl`, generated)
    const committed = await verifyReady(before.revision, before.implicitToken)
    assert.equal(status.sockets.length, 1)
    await checkpoint(name + '-committed', {
      submittedAt,
      readyAt: time(),
      before,
      committed,
      id,
    })
    return id
  }

  async function runChamferInteraction() {
    // Independent native-tested frame for the tagged bevel fixture.
    const axis = Math.SQRT1_2
    const normal = [axis, axis, 0]
    const world = (u, v) => [28.5 - u * axis, 28.5 + u * axis, v]
    const focus = (point) =>
      page.evaluate(
        ({ point, normal }) =>
          window.selectionEvidence.focusFace(point, normal, 45),
        { point, normal }
      )
    const center = world(-10.5, 17)
    await focus(center)
    if (chamferInteraction === 'replay') {
      assert.match(await source(), /faceOf\(bevel, face = bevelFace\)/)
      assert.match(await source(), /extrude\([^\n]+length = 3\)/)
      await checkpoint('native-generated-replay')
      return
    }
    const click = await clickWorld(center)
    await page.waitForFunction(
      () =>
        window.selectionEvidence
          .state()
          ?.references.some(({ artifact }) => artifact?.type === 'edgeCut'),
      null,
      { timeout: waitMs }
    )
    const selected = (await state()).references.find(
      ({ artifact }) => artifact?.type === 'edgeCut'
    )
    await checkpoint('chamfer-face-selected', { click, selected })
    assert.equal(selected.reference.type, 'face')
    const before = await source()
    await clickWorld(center, 'right')
    const action = page.getByText('Start sketch on selection', { exact: true })
    await action.click({ timeout: 10000 })
    await waitForSketch(before)
    assert.match(await source(), /faceOf\(bevel, face = bevelFace\)/)
    await checkpoint('chamfer-sketch-started')
    await drawRectangle('chamfer-sketch', world(-12, 15), world(-9, 19), focus)
    await extrudeRectangle('chamfer-extrusion', center, 3, {
      focus: () => focus(world(-4, 17)),
    })
    const tip = center.map((coordinate, i) => coordinate + 3 * normal[i])
    await focus(tip)
    await pickCap('chamfer-boss', tip)
  }

  async function runModelingLoop() {
    if (!loopFromProfile) {
      const prior = await source()
      await page.getByTestId('sketch').click({ timeout: 10000 })
      await page
        .getByRole('button', { name: 'Cancel Sketch' })
        .waitFor({ timeout: 12000 })
      await page
        .getByRole('button', { name: 'Top plane' })
        .click({ timeout: 12000 })
      await waitForSketch(prior)
      assert.match(
        (await source()).slice(prior.length),
        /\bsketch\(on\s*=\s*XY/
      )
      await checkpoint('standalone-sketch-started')
      await drawRectangle('standalone-sketch', [46, -6, 0], [62, 10, 0])
    }
    const first = await extrudeRectangle('first-extrusion', [54, 2, 0], 5)
    const cap = [54, 2, 5]
    await page.evaluate(
      (point) => window.selectionEvidence.focusTop(point, 45),
      cap
    )
    const before = await requestSketch('first-extrusion-cap', cap)
    await waitForSketch(before)
    const added = (await source()).slice(before.length)
    assert.match(
      added,
      new RegExp(`faceOf\\(\\s*${first}\\s*,\\s*face\\s*=\\s*END\\)`)
    )
    await drawRectangle('attached-sketch', [51, -1, 5], [57, 5, 5])
    await extrudeRectangle('second-extrusion', [54, 2, 5], 3)
    await page.evaluate(() => window.selectionEvidence.focusTop([54, 2, 8], 36))
    await pickCap('second-extrusion-cap', [54, 2, 8])
    await checkpoint('modeling-loop-complete')
  }

  async function runSelectionReuse() {
    const first = await state()
    const unchangedStart = status.wire.length
    await page.evaluate(() => window.selectionEvidence.render())
    await verifyReady()
    await page.waitForTimeout(250)
    const unchanged = await state()
    const unchangedRequests = status.wire
      .slice(unchangedStart)
      .filter(
        (frame) =>
          frame.direction === 'framesent' &&
          frame.type === 'implicit_selection_glb'
      )
    assert.equal(unchanged.implicitToken, first.implicitToken)
    await checkpoint('selection-unchanged-render', { first, unchangedRequests })

    const button = page.getByTestId('code-pane-button')
    if ((await button.getAttribute('aria-expanded')) !== 'true')
      await button.click()
    const code = page.getByTestId('area-editors.code').locator('.cm-content')
    await code.focus()
    await page.keyboard.press('ControlOrMeta+End')
    const commentStart = status.wire.length
    await page.keyboard.insertText('\n// Selection reuse control\n')
    assert.ok((await source()).endsWith('// Selection reuse control\n'))
    const comment = await verifyReady(unchanged.revision)
    await page.waitForTimeout(250)
    const commentRequests = status.wire
      .slice(commentStart)
      .filter(
        (frame) =>
          frame.direction === 'framesent' &&
          frame.type === 'implicit_selection_glb'
      )
    assert.equal(comment.implicitToken, first.implicitToken)
    assert.equal(status.sockets.length, 1)
    await checkpoint('selection-comment-only', { first, commentRequests })
    assert.equal(
      unchangedRequests.length,
      0,
      'Unchanged Render requested a replacement GLB'
    )
    assert.equal(
      commentRequests.length,
      0,
      'Comment edit requested a replacement GLB for the same token'
    )
  }

  async function awaitHeldSelection(index) {
    const deadline = Date.now() + waitMs
    while (!heldSelection[index]) {
      assert.ok(Date.now() < deadline, 'No live selection GLB reply to delay')
      await page.waitForTimeout(30)
    }
    const reply = heldSelection[index]
    assert.equal(reply.nativeSolids, 0)
    const current = await state()
    assert.equal(reply.token, current.implicitToken)
    assert.equal(current.selectionToken, null)
    assert.equal(current.pickingEnabled, false)
    assert.equal(current.references.length, 0)
    return current
  }
  async function controlledSupersession() {
    const initialClick = await clickWorld([5, 5, 12])
    await page.waitForFunction(
      () =>
        window.selectionEvidence
          .state()
          ?.references.some(({ reference }) => reference.type === 'face'),
      null,
      { timeout: 8000 }
    )
    const before = await state()
    holdSelection = true
    try {
      await editRadius('-35', '-34.85')
      const old = await awaitHeldSelection(0)
      await editRadius('-34.85', '-34.35')
      const current = await awaitHeldSelection(1)
      assert.notEqual(old.implicitToken, current.implicitToken)
      const pendingClick = await clickWorld([5, 5, 12])
      heldSelection[0].forward()
      await page.waitForTimeout(150)
      const afterStaleReply = await state()
      assert.equal(afterStaleReply.implicitToken, current.implicitToken)
      assert.equal(afterStaleReply.selectionToken, null)
      assert.equal(afterStaleReply.pickingEnabled, false)
      assert.equal(afterStaleReply.references.length, 0)
      heldSelection[1].forward()
      const installed = await verifyReady(before.revision)
      assert.equal(installed.selectionToken, current.implicitToken)
      assert.equal(installed.references.length, 0)
      const recoveryClick = await clickWorld([5, 5, 12])
      await page.waitForFunction(
        () =>
          window.selectionEvidence
            .state()
            ?.references.some(
              ({ artifact }) =>
                artifact?.type === 'cap' && artifact.subType === 'end'
            ),
        null,
        { timeout: 8000 }
      )
      await checkpoint('controlled-stale', {
        initialClick,
        before,
        old,
        current,
        pendingClick,
        afterStaleReply,
        installed,
        recoveryClick,
        heldReplies: heldSelection.map(({ token, nativeSolids, heldAt }) => ({
          token,
          nativeSolids,
          heldAt,
        })),
      })
    } finally {
      holdSelection = false
    }
  }

  // The positive-Y extremum of the smaller offset cylinder has a
  // closed-form centre. Test actual viewport clicks at the midpoint of the
  // rolling arc and at both contacts, independently of GLB vertex order.
  async function verifyRollingPick(name, radiusMm) {
    const large = 14 + radiusMm
    const y = 8 + radiusMm
    const x = Math.sqrt(large * large - y * y)
    const z = x * Math.sqrt(3)
    const mid = Math.atan2(x, y) / 2
    const point = [
      x - radiusMm * Math.sin(mid),
      y - radiusMm * Math.cos(mid),
      z,
    ]
    await page.evaluate((p) => window.selectionEvidence.focusSide(p, 10), point)
    const pick = await clickWorld(point)
    await page.waitForFunction(
      () =>
        window.selectionEvidence
          .state()
          ?.references.some(
            ({ reference, artifact }) =>
              reference.type === 'face' && artifact?.type === 'edgeCut'
          ),
      null,
      { timeout: 9000 }
    )
    const blend = (await state()).references.find(
      ({ artifact }) => artifact?.type === 'edgeCut'
    )
    await checkpoint(name + '-blend', { pick, blend })
    const id = blend.reference.face_id
    const walls = new Set()
    for (const [rail, contact] of [
      ['large', [(14 * x) / large, (14 * y) / large, z]],
      ['small', [x, 8, z]],
    ]) {
      const witness = await clickWorld(contact)
      await page.waitForFunction(
        ({ id, seen }) =>
          window.selectionEvidence
            .state()
            ?.references.some(
              ({ reference: r }) =>
                r.type === 'edge' &&
                r.side_faces.length === 2 &&
                r.side_faces.includes(id) &&
                !r.side_faces.some((face) => seen.includes(face))
            ),
        { id, seen: [...walls] },
        { timeout: 9000 }
      )
      const edge = (await state()).references.find(
        ({ reference: r }) => r.type === 'edge' && r.side_faces.includes(id)
      )
      const wall = edge.reference.side_faces.find((face) => face !== id)
      assert(wall && !walls.has(wall))
      walls.add(wall)
      await checkpoint(name + '-' + rail, { witness, edge })
    }
  }

  async function awaitCornerMesh(previousToken = null) {
    await page.waitForFunction(
      (previous) => {
        const s = window.selectionEvidence?.state()
        return (
          s?.implicitToken &&
          s.implicitToken !== previous &&
          s.progressiveMesh?.token === s.implicitToken &&
          s.progressiveMesh.frames.some((detail) => detail > 32)
        )
      },
      previousToken,
      { timeout: waitMs }
    )
    const current = await state()
    const geometry = await recordedFrame(
      (frame) =>
        frame.direction === 'framereceived' &&
        frame.type === 'implicit_snapshot_result' &&
        frame.token === current.implicitToken,
      'The refined model has no matching field packet'
    )
    assert.equal(geometry.nativeSolids, 0)
    assert.equal(status.sockets.length, 1)
    const selection = await recordedFrame(
      (frame) =>
        frame.direction === 'framereceived' &&
        frame.token === current.implicitToken &&
        [
          'implicit_selection_glb_result',
          'implicit_selection_glb_error',
        ].includes(frame.type),
      'The refined model has no matching selection response'
    )
    if (selection.type === 'implicit_selection_glb_result') {
      return { view: await verifyReady(-1, previousToken), selection }
    }
    return { view: current, selection }
  }

  async function probeUnavailableCornerPicker(name, mesh) {
    assert.equal(mesh.selection.selectionError, 'unsupported')
    const point = [-5, -5, 20]
    await page.evaluate((p) => window.selectionEvidence.focusTop(p, 31), point)
    const clicked = await clickWorld(point)
    const menu = await clickWorld(point, 'right')
    const view = await state()
    const sketchAction = page.getByText('Start sketch on selection', {
      exact: true,
    })
    const enabled =
      (await sketchAction.isVisible()) && (await sketchAction.isEnabled())
    await checkpoint(name, {
      clicked,
      menu,
      enabled,
      selection: mesh.selection,
    })
    assert.equal(view.selectionToken, null)
    assert.ok(
      view.references.every(
        ({ reference }) =>
          reference.type !== 'face' && reference.type !== 'edge'
      )
    )
    assert.equal(enabled, false)
    await page.keyboard.press('Escape')
  }

  function verifyCsgCorner(view, radiusMm, withBoss) {
    const nodes = rollingNodes.get(view.implicitToken)
    assert.deepEqual(
      nodes.map(({ op }) => op),
      withBoss ? ['base', 'csgCorner', 'union'] : ['base', 'csgCorner']
    )
    assert.equal(nodes[1].radius, radiusMm)
  }

  async function pickSurvivingCapEdge(name, radiusMm) {
    // The opposite wall and cap still meet along a straight trimmed edge.
    // Cylinder seams have no mapped face IDs in this selector.
    const world = [9 - radiusMm, -10, 20]
    await page.evaluate(
      (point) => window.selectionEvidence.focusTop(point, 29),
      world
    )
    const pick = await clickWorld(world)
    await page.waitForFunction(
      () =>
        window.selectionEvidence
          .state()
          ?.references.some(
            ({ reference }) =>
              reference.type === 'edge' && reference.side_faces.length === 2
          ),
      null,
      { timeout: 8500 }
    )
    const selected = (await state()).references.find(
      ({ reference }) => reference.type === 'edge'
    )
    const supports = await page.evaluate(
      (ids) => window.selectionEvidence.artifactKinds(ids),
      selected.reference.side_faces
    )
    await checkpoint(name, { pick, selected, supports })
    assert.deepEqual(supports.map(({ kind }) => kind).sort(), ['cap', 'wall'])
  }

  async function checkCornerCylinderOcclusion() {
    const diagonal = Math.SQRT1_2
    const point = [6 + 4 * diagonal, -1, 16 + 4 * diagonal]
    await page.evaluate(
      ({ point, diagonal }) =>
        window.selectionEvidence.focusFace(point, [diagonal, 0, diagonal], 31),
      { point, diagonal }
    )
    const pick = await clickWorld(point)
    const view = await state()
    await checkpoint('r4-unlabelled-cylinder', { pick })
    assert.ok(
      view.references.every(
        ({ reference }) =>
          reference.type !== 'face' && reference.type !== 'edge'
      ),
      'An unlabelled cylinder returned a CAD face or edge'
    )
  }

  async function runCsgCornerEditor() {
    await navigateScene()
    await attachScene()
    const initial = await awaitCornerMesh()
    verifyCsgCorner(initial.view, 4, false)
    await checkpoint('r4-refined', { selection: initial.selection })
    if (initial.selection.type === 'implicit_selection_glb_error') {
      await probeUnavailableCornerPicker('r4-cap-picker-unavailable', initial)
      await editLiteral(radiusPattern, '4', '2')
      const edited = await awaitCornerMesh(initial.view.implicitToken)
      verifyCsgCorner(edited.view, 2, false)
      await probeUnavailableCornerPicker('r4-edited-picker-unavailable', edited)
      await writeFile(`${output}/r4-radius-edited.kcl`, await source())
      throw Error('Engine refused R4 CAD selection after both refinements')
    }
    await attempt('r4-cylinder-occlusion', checkCornerCylinderOcclusion)
    await attempt('r4-straight-cap-edge-original', () =>
      pickSurvivingCapEdge('r4-straight-cap-edge-original', 4)
    )
    const cap = [-5, -5, 20]
    await page.evaluate(
      (point) => window.selectionEvidence.focusTop(point, 31),
      cap
    )
    const beforeSketch = await requestSketch('r4-cap', cap)
    await waitForSketch(beforeSketch)
    assert.match(
      await source(),
      /faceOf\(\s*(rounded|block)\s*,\s*face\s*=\s*END/
    )
    await checkpoint('r4-sketch-started')
    await drawRectangle('r4-sketch', [-7, -7, 20], [-3, -3, 20])
    await awaitCornerMesh(initial.view.implicitToken)
    await extrudeRectangle('r4-boss', cap, 3, { retryProfileClick: true })
    const { view: boss, selection: bossSelection } = await awaitCornerMesh(
      initial.view.implicitToken
    )
    assert.equal(bossSelection.type, 'implicit_selection_glb_result')
    verifyCsgCorner(boss, 4, true)
    await checkpoint('r4-boss-refined')
    await editLiteral(radiusPattern, '4', '2')
    const { view: edited, selection: editedSelection } = await awaitCornerMesh(
      boss.implicitToken
    )
    assert.equal(editedSelection.type, 'implicit_selection_glb_result')
    verifyCsgCorner(edited, 2, true)
    assert.ok(
      edited.references.length === 0,
      'A prior pick survived a new token'
    )
    await checkpoint('r4-radius-edited')
    await attempt('r4-straight-cap-edge-edited', () =>
      pickSurvivingCapEdge('r4-straight-cap-edge-edited', 2)
    )
    await page.evaluate(() =>
      window.selectionEvidence.focusTop([-5, -5, 23], 31)
    )
    const roof = await pickCap('r4-edited-boss', [-5, -5, 23])
    assert.notEqual(
      roof.reference.face_id,
      status.checkpoints['r4-cap-face'].selected.reference.face_id,
      'The post-edit click selected the stock cap instead of the boss roof'
    )
    await writeFile(`${output}/r4-radius-edited.kcl`, await source())
    assert.equal(status.sockets.length, 1)
  }

  if (r4PointAndClick) {
    await attempt('r4-point-and-click', runCsgCornerEditor)
  } else if (rollingReplay) {
    const [original, changed] = rollingField
      ? fieldRadii[rollingField]
      : ['2', '1']
    await attempt(rollingField || 'skew-union', async () => {
      await navigateScene()
      await attachScene()
      let previous = null
      for (const [name, from, to] of [
        ['rounded', null, original],
        ['edited', original, changed],
        ['restored', changed, original],
      ]) {
        if (from) await editLiteral(radiusPattern, from, to)
        const current = await waitForField(previous)
        if (!rollingField) await verifyReady(-1, previous)
        previous = current.implicitToken
        assert.equal(
          await source(),
          fixture.replace(radiusPattern, 'radius = ' + to)
        )
        if (rollingField) {
          const nodes = rollingNodes.get(current.implicitToken)
          const last = nodes.at(-1)
          assert.equal(
            last.op,
            {
              r1: 'rim',
              r2: 'rollingTrace',
              r3: 'rollingBore',
              r4: 'rollingCorner',
            }[rollingField]
          )
          assert.equal(Math.abs(last.offset ?? last.radius), Number(to))
          if (name === 'restored') {
            assert.deepEqual(
              nodes,
              rollingNodes.get(status.checkpoints.rounded.state.implicitToken)
            )
          }
          await page.evaluate(async (id) => {
            const scene = window.selectionEvidence
            if (id === 'r1')
              await scene.focusFace([0, 0, 5], [0.3, 0.75, 0.59], 46)
            if (id === 'r2')
              await scene.focusFace([0, 2, 14], [0.4, -0.8, 0.45], 34)
            if (id === 'r3')
              await scene.focusFace([0, 0, 5], [0.3, 0.75, 0.59], 38)
            if (id === 'r4')
              await scene.focusFace([0, 0, 10], [0.55, 0.65, 0.52], 53)
          }, rollingField)
        } else {
          await page.evaluate(() => window.selectionEvidence.sideCamera())
        }
        await checkpoint(name)
        if (!rollingField) await verifyRollingPick(name, Number(to))
      }
    })
  } else if (coldOnly) {
    const stop = coldTrace
      ? await (await import('./cold-open-trace.mjs')).traceColdOpen(
          page,
          coldTrace === 'gpu',
          coldCpu
        )
      : undefined
    let opened = false
    let navigationAt
    await attempt('cold', async () => {
      navigationAt = time()
      await navigateScene()
      await attachScene()
      await verifyReady()
      assert.equal(await source(), fixture)
      if (coldSkipGizmoDraw) assert.ok(status.gizmoDrawControl.replaced)
      if (coldSkipPlaneLabels) assert.ok(status.planeLabelControl.replaced)
      await checkpoint('cold', {
        navigationAt,
        coldTrace,
        coldCpu,
        coldVsyncOff,
        shaderCache,
      })
      opened = true
    })
    if (stop) {
      const finalImage = await readFile(
        `${output}/cold${opened ? '' : '-blocked'}.png`
      )
      await writeFile(
        `${output}/startup-trace.json`,
        JSON.stringify(await stop(output, finalImage, opened), null, 2) + '\n'
      )
    }
  } else if (rimReplay) {
    await attempt('rim-kcl-replay', replayRim)
  } else if (replayGenerated) {
    await attempt('generated-source-replay', async () => {
      await openScene()
      assert.equal(await source(), fixture)
      await checkpoint('generated-source-replay')
    })
  } else if (
    await attempt('cold', async () => {
      await openScene()
      assert.equal(await source(), fixture)
      await checkpoint('cold')
    })
  ) {
    if (controlledStale) {
      await attempt('controlled-stale', controlledSupersession)
    } else if (rimOperation) {
      await attempt('rim-operation', tryRimFillet)
    } else if (modelingLoop) {
      await attempt('modeling-loop', runModelingLoop)
    } else if (chamferInteraction) {
      await attempt('chamfer-interaction', runChamferInteraction)
    } else if (selectionReuse) {
      await attempt('selection-reuse', runSelectionReuse)
    } else if (authorImplicit) {
      await attempt('cold-cap', () =>
        enterAndDraw('cold-cap', [10, 8, 12], [16, 8, 12])
      )
      await attempt('radius-edit', async () => {
        const before = await state()
        await editRadius('-35', '-34.55')
        await verifyReady(before.revision, before.implicitToken)
        await page.evaluate(() => window.selectionEvidence.topCamera())
        await checkpoint('radius-edit')
        await enterAndDraw('edited-cap', [-10, 5, 12], [-16, 5, 12])
      })
      await attempt('cancel-draft', async () => {
        await page.evaluate(() => window.selectionEvidence.topCamera())
        await cancelDraft()
      })
      await attempt('edge-control', async () => {
        await page.evaluate(() => window.selectionEvidence.topCamera())
        await edgeControl(1.45)
      })
      await attempt('superseded-sketch', supersedeSketchEntry)
      const geometryReplies = status.wire.filter(
        (frame) =>
          frame.direction === 'framereceived' &&
          [
            'implicit_snapshot_result',
            'implicit_selection_glb_result',
          ].includes(frame.type)
      )
      assert.ok(geometryReplies.length > 0)
      assert.ok(
        geometryReplies.every((reply) => reply.nativeSolids === 0),
        'An authoring response reported native solid construction'
      )
    } else if (mode === 'native') {
      await attempt('cold-cap', () =>
        enterAndDraw('cold-cap', [10, 8, 12], [16, 8, 12])
      )
    } else {
      await attempt('cold-rim-control', () => edgeControl(1, 'cold-rim-edge'))
      await attempt('cold-cap', () =>
        enterAndDraw('cold-cap', [10, 8, 12], [16, 8, 12])
      )
      await attempt('radius-edit', async () => {
        const before = await state()
        await editRadius('-35', '-34.55')
        await verifyReady(before.revision)
        await page.evaluate(() => window.selectionEvidence.topCamera())
        await checkpoint('radius-edit')
        await enterAndDraw('edited-cap', [-10, 5, 12], [-16, 5, 12])
      })
      await attempt('edge-control', () => edgeControl(1.45))
      await attempt('rapid-edit', async () => {
        const before = await state()
        await editRadius('-34.55', '-34.85')
        const intermediate = await state()
        await editRadius('-34.85', '-34.35')
        const superseding = await state()
        const testedWhilePending =
          !superseding.pickingEnabled &&
          superseding.selectionToken !== before.selectionToken
        if (testedWhilePending) await clickWorld([5, 5, 12])
        const duringPick = await state()
        const after = await verifyReady(before.revision)
        assert.equal((await source()).match(radius)?.[1], '-34.35')
        assert.notEqual(after.selectionToken, before.selectionToken)
        if (testedWhilePending) {
          assert.equal(
            duringPick.references.length,
            0,
            'Stale face survived the edit'
          )
          assert.equal(
            after.references.length,
            0,
            'Pending click leaked into the new selection'
          )
        }
        await checkpoint('rapid-edit', {
          testedWhilePending,
          before,
          intermediate,
          superseding,
          duringPick,
        })
        assert.ok(testedWhilePending, 'No pending interval was sampled')
      })
    }
  }
  if (status.failures.length) process.exitCode = 1
} finally {
  await browser.close()
  await Promise.all(pendingFiles)
  await writeEvidence()
}
