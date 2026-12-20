// Verify real, owner-specific viewport picks and an Appearance edit in ZDS.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { zstdDecompressSync } from 'node:zlib'
import { decode } from '@msgpack/msgpack'
import { chromium, expect } from '@playwright/test'
import { PNG } from 'pngjs'
import { attachSelectionObservations } from './select-editor-browser.mjs'

const [output] = process.argv.slice(2)
assert.ok(output, 'Usage: assembly-selection.mjs OUTPUT')
const app = new URL(process.env.ZDS_URL ?? 'http://127.0.0.1:15224')
const engine = new URL(
  process.env.EDITOR_ENGINE_WS ?? 'ws://127.0.0.1:18124/ws/modeling/commands'
)
for (const [url, protocol] of [
  [app, 'http:'],
  [engine, 'ws:'],
]) {
  assert.equal(url.protocol, protocol)
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
  assert.ok(!url.username && !url.password && !url.search && !url.hash)
}
const fixture = await readFile(
  new URL('../../public/kcl-samples/lattice-cubic/main.kcl', import.meta.url),
  'utf8'
)
const waitMs = Number(process.env.EDITOR_WAIT_MS ?? 120000)
assert.ok(Number.isSafeInteger(waitMs) && waitMs > 0)
const selectOnly = process.env.EDITOR_SELECTION_ONLY === '1'
const time = () => performance.timeOrigin + performance.now()
const editColor = '#00ff00'
const centers = [
  [20, 0, 0],
  [40, 0, 0],
]
const project = 'interactive-lattice'
const seed = new URL('/__assembly_selection_seed__', app)
const editor = new URL(
  '/local/' + encodeURIComponent('/documents/' + project),
  app
)
const engineSocket = (url) =>
  url.origin === engine.origin && url.pathname === engine.pathname
const evidence = {
  sourceSha256: createHash('sha256').update(fixture).digest('hex'),
  sockets: [],
  wire: [],
  diagnostics: [],
  stages: {},
}
const fields = new Map()
const pickers = new Map()
const successfulNew = new Map()
const pendingWrites = []
let holdPicker = false
let staleRequestId
let engineRoute
let page

function decodeFrame(payload) {
  if (typeof payload === 'string') return JSON.parse(payload)
  const compressed =
    payload.length >= 4 && payload.readUInt32LE(0) === 0xfd2fb528
  return decode(compressed ? zstdDecompressSync(payload) : payload)
}

function bodyAt(field, center) {
  const body = field.bodies.find(
    ({ bounds }) =>
      center.every(
        (coordinate, axis) =>
          Math.abs((bounds[0][axis] + bounds[1][axis]) / 2 - coordinate) < 1e-4
      ) &&
      bounds.every((point, index) =>
        point.every(
          (coordinate, axis) =>
            Math.abs(coordinate - center[axis] - (index ? 5 : -5)) < 1e-4
        )
      )
  )
  assert.ok(body, 'No sphere body at the expected center in this field')
  return body
}

function selectionOwners(message) {
  const bytes = Buffer.from(message.glb, 'base64')
  assert.equal(bytes.length, message.bytes)
  assert.equal(bytes.toString('ascii', 0, 4), 'glTF')
  const length = bytes.readUInt32LE(12)
  const json = JSON.parse(bytes.toString('utf8', 20, 20 + length))
  const ids = json.extensions.KITTYCAD_boundary_representation.solids.map(
    ({ extras }) => extras.KITTYCAD.uuid
  )
  return { bytes, ids }
}

await mkdir(output, { recursive: true })
await writeFile(output + '/input.kcl', fixture)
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
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === app.origin
      ? route.continue()
      : route.abort()
  )
  await context.routeWebSocket(
    (url) => !engineSocket(url) && url.host !== app.host,
    (socket) => socket.close()
  )
  await context.routeWebSocket(engineSocket, (socket) => {
    const server = socket.connectToServer()
    engineRoute = server
    evidence.sockets.push({
      field: new URL(socket.url()).searchParams.get('implicit_field') === '1',
    })
    console.log('Engine socket', evidence.sockets.at(-1))
    socket.onMessage((payload) => {
      try {
        const message = decodeFrame(payload)
        evidence.wire.push({
          direction: 'sent',
          atMs: time(),
          type: message.type,
          token: message.execution_token,
          requestId: message.request_id ?? message.cmd_id ?? message.batch_id,
          commands:
            message.requests?.map(({ cmd }) => cmd?.type) ??
            (message.cmd ? [message.cmd.type] : []),
        })
      } catch {
        // The ordinary editor can also transmit binary messages unrelated to evidence.
      }
      server.send(payload)
    })
    server.onMessage((payload) => {
      let message
      try {
        message = decodeFrame(payload)
      } catch {
        socket.send(payload)
        return
      }
      const frame = {
        direction: 'received',
        atMs: time(),
        type: message.type,
        token: message.execution_token,
        requestId: message.request_id,
        nativeSolids: message.native_solids,
        bytes: message.bytes,
        reason: message.reason,
        buildMs: message.build_ms,
      }
      evidence.wire.push(frame)
      if (message.type?.startsWith('implicit_')) {
        console.log(frame.type, frame.token ?? '', frame.reason ?? '')
      }
      if (message.type === 'implicit_snapshot_result') {
        fields.set(frame.token, { message, frame })
      }
      if (staleRequestId && message.request_id === staleRequestId) {
        // The harness created this request ID; it does not belong to the application.
        return
      }
      if (message.type === 'implicit_selection_glb_result') {
        const record = { message, frame, forward: () => socket.send(payload) }
        pickers.set(frame.token, record)
        if (holdPicker) {
          successfulNew.set(frame.token, record)
          return
        }
      }
      socket.send(payload)
    })
  })
  await context.route(seed.href, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<title>Local lattice replay</title>',
    })
  )
  page = await context.newPage()
  page.on('pageerror', ({ name }) =>
    evidence.diagnostics.push({ atMs: time(), name })
  )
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
      async function write(dir, name, text) {
        const handle = await dir.getFileHandle(name, { create: true })
        const stream = await handle.createWritable()
        await stream.write(text)
        await stream.close()
      }
      await write(folder, 'main.kcl', fixture)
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
        ].join('\n')
      )
    },
    { project, fixture }
  )

  const startedAt = time()
  evidence.navigationAtMs = startedAt
  await page.goto(editor.href, {
    waitUntil: 'domcontentloaded',
    timeout: waitMs,
  })
  await page.bringToFront()
  const pageEpoch = await page.evaluate(() => performance.timeOrigin)
  await expect
    .poll(
      () => {
        assert.ok(
          evidence.sockets.every(({ field }) => field),
          'Expected the implicit Engine opt-in, not a native connection'
        )
        return page.evaluate(attachSelectionObservations)
      },
      { timeout: waitMs }
    )
    .toBe(true)

  const state = () => page.evaluate(() => window.selectionEvidence.state())
  const source = () => page.evaluate(() => window.selectionEvidence.source())
  const projectPoint = (position) =>
    page.evaluate((world) => window.selectionEvidence.project(world), position)
  const waitField = async (previous = null) => {
    await page.waitForFunction(
      (token) => {
        const current = window.selectionEvidence.state()
        if (current?.failure) throw new Error('Lattice KCL execution failed')
        return (
          current?.implicitToken &&
          current.implicitToken !== token &&
          current.fieldSubmission?.token === current.implicitToken &&
          !current.failure
        )
      },
      previous,
      { timeout: waitMs }
    )
    const current = await state()
    const field = fields.get(current.implicitToken)
    assert.equal(
      field?.frame.nativeSolids,
      0,
      'No proven zero-native field result'
    )
    return { current, field }
  }
  const waitPicker = async (token) => {
    let current
    await expect
      .poll(
        async () => {
          const refusal = evidence.wire.find(
            (frame) =>
              frame.type === 'implicit_selection_glb_error' &&
              frame.token === token
          )
          if (refusal)
            throw new Error('Selector refused revision: ' + refusal.reason)
          current = await state()
          return (
            !current.running &&
            !current.executing &&
            current.selectionToken === token &&
            current.implicitToken === token &&
            current.pickingEnabled &&
            current.currentLocalPicker
          )
        },
        { timeout: waitMs, intervals: [20, 40, 80] }
      )
      .toBe(true)
    return { atMs: time(), state: current }
  }
  async function focusFromFront() {
    // Fixture witnesses sit in the y=0 layer. The negative-y camera leaves the
    // later copies behind these first pattern copies, rather than on top.
    await page.evaluate(async () => {
      const { modelingViewContextsService } = await import(
        '/src/lib/kcl/registry/contract.ts'
      )
      const views = window.app.registry.optional(modelingViewContextsService)
      const view = [...views.peek().values()].find(({ executor }) =>
        executor.editor.src.peek()?.endsWith('/main.kcl')
      )
      const { camControls } = view.session.resource.peek().sceneInfra
      await camControls.setCameraToAxis({
        axis: '-y',
        target: { x: 30, y: 0, z: 0 },
        distance: 86,
      })
    })
  }
  async function viewportClick(position) {
    const pixel = await projectPoint(position)
    assert.ok(
      await page.evaluate(
        ({ x, y }) =>
          Boolean(
            document.elementFromPoint(x, y)?.closest('[data-testid="stream"]')
          ),
        pixel
      ),
      'The intended body click is covered by UI'
    )
    await page.mouse.click(pixel.x, pixel.y)
    return pixel
  }
  async function pick(center, expectedId, filename) {
    const atMs = time()
    const pixel = await viewportClick(center)
    await page.waitForFunction(
      (id) =>
        window.selectionEvidence
          .state()
          ?.references.some(
            ({ reference }) =>
              reference.type === 'solid3d' && reference.solid3d_id === id
          ),
      expectedId,
      { timeout: 8000 }
    )
    const selected = (await state()).references
    const selectionAtMs = time()
    if (filename)
      await page.screenshot({ path: output + '/' + filename + '.png' })
    return { center, pixel, atMs, selectionAtMs, selected }
  }
  const red = ([r, g, b]) => r > 80 && r > g * 1.55 && r > b * 1.15
  const green = ([r, g, b]) => g > 80 && g > r * 1.55 && g > b * 1.35
  async function firstVisible(name, pixelTest) {
    let screenshot
    let observedAtMs
    let witness
    await expect
      .poll(
        async () => {
          screenshot = await page.screenshot()
          observedAtMs = time()
          const { data, width, height } = PNG.sync.read(screenshot)
          witness = pixelTest(data, width, height)
          return witness.correct
        },
        { timeout: waitMs, intervals: [25, 50, 100, 200] }
      )
      .toBe(true)
    await writeFile(output + '/' + name + '.png', screenshot)
    return { observedAtMs, presentationMs: null, witness }
  }
  function hasLatticePixels(data, width, height) {
    // The initial unmodified perspective can vary by GPU and panel layout.
    // Count its distinctive sphere and rod colors in the central viewport.
    let spherePixels = 0
    let rodPixels = 0
    for (let y = 150; y < height - 100; y++) {
      for (let x = 350; x < width - 100; x++) {
        const i = 4 * (y * width + x)
        const rgb = [data[i], data[i + 1], data[i + 2]]
        if (red(rgb)) spherePixels++
        if (
          rgb[1] > 65 &&
          rgb[2] > 65 &&
          Math.min(rgb[1], rgb[2]) > 1.3 * rgb[0]
        )
          rodPixels++
      }
    }
    return {
      correct: spherePixels > 1000 && rodPixels > 250,
      spherePixels,
      rodPixels,
    }
  }
  function changedPixels(points) {
    return (data, width, height) => {
      const hits = points.map(({ x, y }, index) => {
        const test = index ? red : green
        let count = 0
        for (let dy = -3; dy <= 3; dy++) {
          for (let dx = -3; dx <= 3; dx++) {
            const column = Math.round(x) + dx
            const row = Math.round(y) + dy
            if (column < 0 || column >= width || row < 0 || row >= height)
              continue
            const i = 4 * (row * width + column)
            if (test([data[i], data[i + 1], data[i + 2]])) count++
          }
        }
        return count
      })
      return { correct: hits.every((hits) => hits >= 35), hits }
    }
  }
  function captureRevision(name, field, record) {
    assert.equal(
      record?.frame.nativeSolids,
      0,
      'No proven zero-native GLB result'
    )
    const scene = JSON.parse(field.message.field)
    const { bytes, ids } = selectionOwners(record.message)
    assert.equal(new Set(ids).size, 54)
    assert.deepEqual(
      new Set(ids),
      new Set(scene.bodies.map(({ body }) => body))
    )
    const copies = centers.map((center) => bodyAt(scene, center))
    assert.ok(copies[0].prototype)
    assert.equal(copies[0].prototype, copies[1].prototype)
    assert.notEqual(copies[0].body, copies[1].body)
    pendingWrites.push(
      writeFile(output + '/' + name + '.field.json', field.message.field)
    )
    pendingWrites.push(writeFile(output + '/' + name + '.glb', bytes))
    return copies
  }

  const cold = await waitField()
  console.log('Initial field submitted')
  const coldToken = cold.current.implicitToken
  assert.equal(await source(), fixture, 'Editor changed initial shipped KCL')
  const [coldVisible, coldPicker] = await Promise.all([
    firstVisible('initial-visible', hasLatticePixels),
    waitPicker(coldToken),
  ])
  const coldRecord = pickers.get(coldToken)
  const copies = captureRevision('initial', cold.field, coldRecord)
  console.log('Initial picker ready')
  evidence.stages.initial = {
    field: cold.field.frame,
    visible: coldVisible,
    picker: coldPicker,
    copies,
    fieldReplyMs: cold.field.frame.atMs - startedAt,
    fieldSubmissionMs:
      pageEpoch + cold.current.fieldSubmission.submittedAt - startedAt,
    firstCorrectScreenshotMs: coldVisible.observedAtMs - startedAt,
    pickerReadyMs: coldPicker.atMs - startedAt,
  }

  await focusFromFront()
  await page.getByTestId('selection-filter-status').click()
  await page.getByRole('button', { name: 'Bodies', exact: true }).click()
  await expect
    .poll(() =>
      page.evaluate(() => window.selectionEvidence.profilePicker().filter)
    )
    .toEqual(['solid3d'])
  evidence.stages.initial.picks = []
  // Pick the sibling first, then the edited copy to leave a real viewport
  // selection for the command palette.
  for (const index of [1, 0]) {
    evidence.stages.initial.picks.push(
      await pick(centers[index], copies[index].body, 'initial-pick-' + index)
    )
  }
  console.log('Distinct copies selected')

  if (!selectOnly) {
    await page.getByTestId('command-bar-open-button').click()
    await page.getByTestId('cmd-bar-search').fill('Appearance')
    await page
      .getByTestId('cmd-bar-option')
      .getByText('Appearance', { exact: true })
      .click()
    const dialog = page.getByTestId('modeling-dialog')
    const color = dialog.locator('input[type="color"]')
    const objectButton = dialog.getByRole('button', {
      name: 'Select Objects',
      exact: true,
    })
    await dialog.waitFor()
    if (await objectButton.isVisible()) {
      await objectButton.click()
      if ((await objectButton.innerText()).includes('Select in the scene')) {
        await pick(centers[0], copies[0].body, 'appearance-pick')
      }
    }
    await color.fill(editColor)
    await page.screenshot({ path: output + '/appearance-dialog.png' })
    holdPicker = true
    const editStartedAt = time()
    evidence.stages.edit = { startedAtMs: editStartedAt }
    await dialog.getByRole('button', { name: 'Submit', exact: true }).click()
    await page.waitForFunction(
      (original) => window.selectionEvidence.source() !== original,
      fixture,
      { timeout: waitMs }
    )
    const generated = await source()
    console.log('Appearance generated KCL')
    const sourceMutatedAtMs = time()
    await writeFile(output + '/edited.kcl', generated)
    assert.match(
      generated,
      /appearance\(\s*(?:\[\s*)?nodesPatternAlongX\[1\](?:\s*\])?\s*,\s*color\s*=\s*"#00ff00"/,
      'The editor must write a copy-specific appearance'
    )

    const changed = await waitField(coldToken)
    const token = changed.current.implicitToken
    assert.ok(changed.current.revision > cold.current.revision)
    const points = await Promise.all(centers.map(projectPoint))
    const [visible] = await Promise.all([
      firstVisible('edited-field-visible', changedPixels(points)),
      expect
        .poll(() => successfulNew.has(token), { timeout: waitMs })
        .toBe(true),
    ])
    const replacement = successfulNew.get(token)
    const editedCopies = captureRevision('edited', changed.field, replacement)
    const isEditedColor = (body) =>
      body.material.baseColor.every(
        (value, i) => Math.abs(value - [0, 1, 0][i]) < 1e-5
      )
    assert.ok(
      isEditedColor(editedCopies[0]),
      'The chosen field body was not recolored'
    )
    assert.deepEqual(
      JSON.parse(changed.field.message.field)
        .bodies.filter(isEditedColor)
        .map(({ body }) => body),
      [editedCopies[0].body],
      'Appearance unexpectedly changed other copies'
    )
    assert.deepEqual(
      editedCopies[1].material,
      copies[1].material,
      'The sibling changed'
    )
    assert.equal((await state()).selectionToken, null)
    assert.equal((await state()).pickingEnabled, false)

    staleRequestId = randomUUID()
    const staleRequest = {
      type: 'implicit_selection_glb',
      request_id: staleRequestId,
      execution_token: coldToken,
    }
    engineRoute.send(JSON.stringify(staleRequest))
    await expect
      .poll(
        () =>
          evidence.wire.find(({ requestId }) => requestId === staleRequestId)
            ?.reason,
        {
          timeout: 8000,
        }
      )
      .toBe('stale')

    const oldReplyReplayedAtMs = time()
    coldRecord.forward()
    await viewportClick(centers[0])
    await page.waitForTimeout(150)
    const stale = await state()
    assert.equal(stale.implicitToken, token)
    assert.equal(
      stale.selectionToken,
      null,
      'The old reply reinstalled its picker'
    )
    assert.equal(stale.pickingEnabled, false)
    assert.deepEqual(stale.references, [])
    const releasedAt = time()
    holdPicker = false
    replacement.forward()
    const installed = await waitPicker(token)
    assert.deepEqual(installed.state.references, [])
    await page.getByTestId('selection-filter-status').click()
    await page.getByRole('button', { name: 'Bodies', exact: true }).click()
    const editedPicks = []
    for (const index of [0, 1]) {
      editedPicks.push(
        await pick(
          centers[index],
          editedCopies[index].body,
          'edited-pick-' + index
        )
      )
    }
    evidence.stages.edit = {
      startedAtMs: editStartedAt,
      sourceMutatedAtMs,
      authoringMs: sourceMutatedAtMs - editStartedAt,
      field: changed.field.frame,
      visible,
      picker: installed,
      copies: editedCopies,
      picks: editedPicks,
      fieldReplyMs: changed.field.frame.atMs - editStartedAt,
      fieldSubmissionMs:
        pageEpoch + changed.current.fieldSubmission.submittedAt - editStartedAt,
      firstCorrectScreenshotMs: visible.observedAtMs - editStartedAt,
      pickerResponseMs: replacement.frame.atMs - editStartedAt,
      controlledPickerInstallMs: installed.atMs - releasedAt,
      releasedAtMs: releasedAt,
      staleRequest,
      oldReplyReplayedAtMs,
      staleState: stale,
    }
  }
  assert.deepEqual(
    evidence.sockets,
    [{ field: true }],
    'Native fallback or replacement connection'
  )
} catch (error) {
  evidence.failure = {
    name: error.name,
    message: error.message,
    state: await page
      ?.evaluate(() => window.selectionEvidence?.state())
      .catch(() => null),
  }
  if (page)
    await page.screenshot({ path: output + '/blocked.png' }).catch(() => {})
  throw error
} finally {
  await browser.close()
  await Promise.all(pendingWrites)
  await writeFile(
    output + '/evidence.json',
    JSON.stringify(evidence, null, 2) + '\n'
  )
}
