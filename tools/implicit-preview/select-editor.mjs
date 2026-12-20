// Headful test of the real editor, using only user-visible modeling actions.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { zstdDecompressSync } from 'node:zlib'
import { decode } from '@msgpack/msgpack'
import { chromium } from '@playwright/test'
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
const rimOperation = process.env.EDITOR_RIM_OPERATION === '1'
assert.ok(
  !authorImplicit || (mode === 'implicit' && !replayGenerated),
  'Live authoring requires the implicit editor and the original one-hole fixture'
)
if (replayGenerated) {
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
  [controlledStale, authorImplicit, replayGenerated, rimOperation].filter(
    Boolean
  ).length <= 1,
  'Run the individual browser probes separately'
)
assert.ok(
  !rimOperation || mode === 'implicit',
  'Rim operation requires implicit mode'
)
const status = {
  mode,
  authorImplicit,
  controlledStale,
  replayGenerated,
  rimOperation,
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
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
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
  if (controlledStale || authorImplicit) {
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
          snapshotEvaluation:
            msg.type === 'implicit_snapshot' ? msg.evaluation : undefined,
          snapshotError:
            msg.type === 'implicit_snapshot_error' ? msg.reason : undefined,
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
  async function openScene() {
    await page.goto(editorURL.href, {
      waitUntil: 'domcontentloaded',
      timeout: waitMs,
    })
    await page.bringToFront()
    await page.waitForFunction(
      () => window.app?.settings.actor.getSnapshot().matches('idle'),
      null,
      { timeout: waitMs }
    )
    const deadline = Date.now() + waitMs
    while (true) {
      try {
        if (await page.evaluate(attachSelectionObservations)) break
      } catch (error) {
        if (!error.message.includes('Execution context was destroyed'))
          throw error
      }
      assert.ok(Date.now() < deadline, 'No connected local editor')
      await page.waitForTimeout(200)
    }
    await verifyReady()
    await page.evaluate(() => window.selectionEvidence.topCamera())
  }
  async function clickWorld(world, button = 'left') {
    const viewportPoint = await page.evaluate(
      (point) => window.selectionEvidence.project(point),
      world
    )
    const onViewport = await page.evaluate(
      ({ x, y }) =>
        Boolean(
          document.elementFromPoint(x, y)?.closest('[data-testid="stream"]')
        ),
      viewportPoint
    )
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
      await checkpoint(name + '-blocked')
      await page.keyboard.press('Escape')
      return false
    }
  }
  async function pickCap(name) {
    const cap = await clickWorld([5, 5, 12])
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
  }
  async function requestSketch(name) {
    await pickCap(name)
    const before = await source()
    await clickWorld([5, 5, 12], 'right')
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
    const codeButton = page.getByTestId('code-pane-button')
    if ((await codeButton.getAttribute('aria-expanded')) !== 'true')
      await codeButton.click()
    const code = page.getByTestId('area-editors.code').locator('.cm-content')
    await code.focus()
    const original = await source()
    const match = original.match(radius)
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
    assert.equal((await source()).match(radius)?.[1], to)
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

  if (replayGenerated) {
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
  await writeEvidence()
}
