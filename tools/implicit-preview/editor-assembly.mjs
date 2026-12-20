// Capture an unchanged local KCL sample and one controlled edit in the real editor.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { zstdDecompressSync } from 'node:zlib'
import { decode } from '@msgpack/msgpack'
import { chromium } from '@playwright/test'
import { attachEditorBenchmark } from './editor-browser.mjs'
import { classifyImage } from './editor-trace.mjs'

const samples = {
  'round-table': {
    edit: ['tableTopRadius = 350', 'tableTopRadius = 375'],
    bodies: 3,
    center: [0, 0, 375],
    distance: 1650,
    axis: 'y',
  },
  'thermal-block-insert': {
    edit: ['insertHeight = 200', 'insertHeight = 220'],
    bodies: 2,
    center: [0, 0, 110],
    distance: 900,
    axis: 'z',
  },
  'zoo-logo': {
    edit: ['logoDepth = 0.1', 'logoDepth = 0.125'],
    bodies: 5,
    center: [38.1, 12.7, 1.6],
    distance: 160,
    axis: 'z',
  },
  washer: {
    edit: ['outerDiameter = 0.438', 'outerDiameter = 0.46'],
    bodies: 1,
    center: [0, 0, 0],
    distance: 25,
    axis: 'z',
  },
  'hex-nut': {
    edit: ['thickness = 0.266', 'thickness = 0.29'],
    bodies: 1,
    center: [0, -3, 0],
    distance: 32,
    axis: 'y',
  },
  'modular-shelf-grid': {
    edit: ['columnCount = 5', 'columnCount = 4'],
    bodies: 60,
    editedBodies: 48,
    center: [800, -200, 750],
    distance: 4400,
    axis: 'y',
  },
  rigid: {
    control: 'controls/rigid.kcl',
    editedControl: 'controls/rigid-edit.kcl',
    bodies: 1,
    center: [-6, 0, 11],
    distance: 17,
    axis: 'z',
  },
  patterns: {
    control: 'controls/patterns.kcl',
    editedControl: 'controls/patterns-edit.kcl',
    bodies: 7,
    editedBodies: 6,
    center: [0, 6, 0],
    distance: 65,
    axis: 'z',
  },
  depth: {
    control: 'assembly-depth-main.kcl',
    edit: [
      'rearDisk = extrude(rearProfile, length = 6)',
      'rearDisk = extrude(rearProfile, length = 8)',
    ],
    bodies: 2,
    center: [0, 0, 12],
    distance: 150,
    axis: 'z',
  },
  'impeller-before-hub': {
    control: 'controls/impeller-before-hub.kcl',
    edit: ['bladeCount = 4', 'bladeCount = 5'],
    bodies: 5,
    editedBodies: 6,
    center: [0, 0, 16],
    distance: 500,
    axis: 'z',
  },
  'impeller-original': {
    control: 'controls/impeller-original.kcl',
    edit: ['bladeCount = 4', 'bladeCount = 5'],
    bodies: 5,
    editedBodies: 6,
    center: [0, 0, 16],
    distance: 500,
    axis: 'z',
  },
}
const [sample, out] = process.argv.slice(2)
assert.ok(
  Object.hasOwn(samples, sample) && out,
  'Use <sample-name> <output-directory>'
)
const fixture = samples[sample]
const mode = process.env.EDITOR_MODE || 'implicit'
assert.ok(['implicit', 'native'].includes(mode))
const origin = new URL(process.env.ZDS_URL || 'http://127.0.0.1:15194')
const engine = new URL(
  process.env.EDITOR_ENGINE_WS || 'ws://127.0.0.1:18094/ws/modeling/commands'
)
const loopback = new Set(['127.0.0.1', 'localhost', '[::1]'])
assert.ok(origin.protocol === 'http:' && loopback.has(origin.hostname))
assert.ok(engine.protocol === 'ws:' && loopback.has(engine.hostname))
assert.ok(
  !origin.username && !origin.password && !engine.username && !engine.password
)
const isEngine = (url) =>
  url.origin === engine.origin && url.pathname === engine.pathname
const control = (path) =>
  new URL(`../../../implicit-results/assembly/${path}`, import.meta.url)
const source = await readFile(
  fixture.control
    ? control(fixture.control)
    : new URL(`../../public/kcl-samples/${sample}/main.kcl`, import.meta.url),
  'utf8'
)
if (fixture.edit) {
  assert.equal(
    source.split(fixture.edit[0]).length,
    2,
    'Expected one parameter to edit'
  )
}
const edited = fixture.editedControl
  ? await readFile(control(fixture.editedControl), 'utf8')
  : source.replace(...fixture.edit)
const seedUrl = new URL('/__assembly_editor_seed__', origin)
const document = `assembly-${sample}`
const editorUrl = new URL(
  `/local/${encodeURIComponent('/documents/' + document)}`,
  origin
)
const startTime = () => performance.timeOrigin + performance.now()
const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const report = {
  sample,
  mode,
  sourceSha256: sha256(source),
  editedSha256: sha256(edited),
  edit: fixture.edit,
  sockets: [],
  frames: [],
  cases: {},
}
const snapshots = new Map()
const timeout = Number(process.env.EDITOR_WAIT_MS || 120000)
assert.ok(Number.isSafeInteger(timeout) && timeout > 0)

await mkdir(out, { recursive: true })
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
    new URL(route.request().url()).origin === origin.origin
      ? route.continue()
      : route.abort()
  )
  await context.routeWebSocket(
    (url) => !isEngine(url) && url.host !== origin.host,
    (socket) => socket.close()
  )
  await context.route(seedUrl.href, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<title>Local assembly seed</title>',
    })
  )
  const page = await context.newPage()
  page.on('websocket', (ws) => {
    const url = new URL(ws.url())
    if (!isEngine(url)) return
    const index = report.sockets.length
    report.sockets.push({
      field: url.searchParams.get('implicit_field') === '1',
      sceneFormat: url.searchParams.get('implicit_scene'),
    })
    ws.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string') return
      let message
      try {
        message = JSON.parse(payload)
      } catch {
        return
      }
      const commands =
        message.requests?.map(({ cmd }) => cmd?.type) ??
        (message.cmd?.type ? [message.cmd.type] : [])
      report.frames.push({
        index,
        atMs: startTime(),
        direction: 'sent',
        type: message.type,
        requestId: message.cmd_id ?? message.batch_id ?? message.request_id,
        commands,
        batchIds: message.requests?.map(({ cmd_id }) => cmd_id),
        format: message.cmd?.format?.type,
        token: message.execution_token,
      })
    })
    ws.on('framereceived', ({ payload }) => {
      const atMs = startTime()
      let message
      try {
        if (typeof payload === 'string') message = JSON.parse(payload)
        else {
          const compressed =
            payload.length >= 4 && payload.readUInt32LE(0) === 0xfd2fb528
          message = decode(compressed ? zstdDecompressSync(payload) : payload)
        }
      } catch {
        return
      }
      const frame = {
        index,
        atMs,
        direction: 'received',
        type: message.type,
        response: message.resp?.type,
        requestId: ArrayBuffer.isView(message.request_id)
          ? Buffer.from(message.request_id).toString('hex')
          : message.request_id,
        token: message.execution_token,
        success: message.success,
        reason: message.reason,
        failedCommandId: message.failed_command_id,
        errors: message.errors?.map(({ error_code }) => error_code),
        nativeSolids: message.native_solids,
        fieldBytes: message.bytes,
      }
      if (message.type === 'implicit_snapshot_result') {
        snapshots.set(frame.token, { field: message.field, frame })
      }
      report.frames.push(frame)
    })
  })
  await page.goto(seedUrl.href)
  await page.evaluate(
    async ({ document, source }) => {
      const root = await navigator.storage.getDirectory()
      const documents = await root.getDirectoryHandle('documents', {
        create: true,
      })
      const folder = await documents.getDirectoryHandle(document, {
        create: true,
      })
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
    { document, source }
  )
  const coldStarted = startTime()
  await page.goto(editorUrl.href, { waitUntil: 'domcontentloaded', timeout })
  await page.bringToFront()
  await page.waitForFunction(
    () => window.app?.settings.actor.getSnapshot().matches('idle'),
    null,
    { timeout }
  )
  const attachDeadline = Date.now() + timeout
  while (!(await page.evaluate(attachEditorBenchmark))) {
    assert.ok(Date.now() < attachDeadline, 'No active local editor')
    await page.waitForTimeout(250)
  }
  await page.evaluate(async () => {
    const { modelingViewContextsService } = await import(
      '/src/lib/kcl/registry/contract.ts'
    )
    const scene = [
      ...window.app.registry
        .optional(modelingViewContextsService)
        .peek()
        .values(),
    ]
      .find((view) => view.executor.editor.src.peek()?.endsWith('/main.kcl'))
      .session.resource.peek()
    const controls = scene.sceneInfra.camControls
    window.assemblyCamera = async ({ axis, center, distance }) => {
      const [x, y, z] = center
      await controls.setCameraToAxis({ axis, target: { x, y, z }, distance })
      const renderer = scene.sceneInfra.localRenderer
      await new Promise((resolve) => {
        const unsubscribe = renderer.subscribeFrames(() => {
          unsubscribe()
          resolve()
        })
        renderer.invalidateBaseRender()
      })
    }
    window.assemblyProject = (points) => {
      const renderer = scene.sceneInfra.localRenderer
      const camera = renderer.camera
      const rect = renderer.gpu.renderer.domElement.getBoundingClientRect()
      return points.map(([x, y, z]) => {
        const p = new camera.position.constructor(
          x / 1000,
          z / 1000,
          -y / 1000
        ).project(camera)
        return [
          (rect.left + ((p.x + 1) * rect.width) / 2) / innerWidth,
          (rect.top + ((1 - p.y) * rect.height) / 2) / innerHeight,
        ]
      })
    }
  })

  async function settled(text, previousRevision) {
    await page.waitForFunction(
      ({ text, previousRevision }) => {
        const b = window.editorBenchmark
        const state = b.state()
        return (
          b.editorMatches(text) &&
          state.revision > previousRevision &&
          !state.running &&
          !state.executing &&
          (state.settled || state.loadFailed || state.failed)
        )
      },
      { text, previousRevision },
      { polling: 50, timeout }
    )
    const state = await page.evaluate(() => window.editorBenchmark.state())
    assert.ok(state.connected && !state.failed, 'The document execution failed')
    return state
  }

  async function capture(name, state, started, frameIndex) {
    const result = (report.cases[name] = {
      state,
      settlementObservedMs: startTime() - started,
      presentationMs: null,
    })
    if (mode === 'implicit') {
      assert.ok(
        state.implicitToken && !state.selectable,
        'Expected current unselectable field'
      )
      const snapshot = snapshots.get(state.implicitToken)
      assert.equal(
        snapshot?.frame.nativeSolids,
        0,
        'Expected zero native solid builds'
      )
      const field = JSON.parse(snapshot.field)
      result.bodyCount = field.bodies?.length ?? (field.body ? 1 : 0)
      assert.equal(
        result.bodyCount,
        name === 'edit'
          ? (fixture.editedBodies ?? fixture.bodies)
          : fixture.bodies
      )
      assert.equal(
        state.implicitSubmission?.token,
        state.implicitToken,
        'Field was not submitted'
      )
      result.snapshotReplyMs = snapshot.frame.atMs - started
      result.fieldBytes = snapshot.frame.fieldBytes
      result.fieldSubmissionMs =
        (await page.evaluate(
          (submittedAt) => performance.timeOrigin + submittedAt,
          state.implicitSubmission.submittedAt
        )) - started
      await writeFile(`${out}/${name}.field.json`, snapshot.field)
    } else {
      assert.ok(
        state.selectable && state.loadedGeneration === state.generation,
        'Expected a current selectable GLB'
      )
      const wire = report.frames.slice(frameIndex)
      const normalized = (id) => id?.replaceAll('-', '')
      const glb = wire.find(
        (frame) => frame.direction === 'sent' && frame.format === 'gltf'
      )
      assert.ok(
        glb &&
          wire.some(
            (frame) =>
              frame.direction === 'received' &&
              normalized(frame.requestId) === normalized(glb.requestId) &&
              frame.success &&
              frame.response === 'export'
          ),
        'Missing successful GLB wire reply'
      )
      const files = await page.evaluate(() =>
        window.editorBenchmark.exportBoundary()
      )
      const witness = files.find((file) => file.name.endsWith('.3dm'))
      assert.ok(witness, 'Missing native 3dm witness')
      await writeFile(
        `${out}/${name}.3dm`,
        Buffer.from(witness.bytes, 'base64')
      )
    }
    await page.evaluate((camera) => window.assemblyCamera(camera), {
      axis: fixture.axis,
      center: fixture.center,
      distance: fixture.distance,
    })
    await page.waitForTimeout(450)
    const png = await page.screenshot({ path: `${out}/${name}.png` })
    async function checkMaterialPoints(points) {
      const [outside, ...materialPoints] = await page.evaluate(
        (coords) => window.assemblyProject(coords),
        points
      )
      const probes = []
      for (const material of materialPoints) {
        const checked = await page.evaluate(classifyImage, {
          data: png.toString('base64'),
          encoding: 'image/png',
          atlas: { outside, material, holes: [] },
          expected: { count: 0, enlarged: [] },
        })
        probes.push(checked)
      }
      return probes
    }
    if (sample === 'depth') {
      result.depthPixels = await checkMaterialPoints([
        [-8, 0, 26],
        [0, 0, 6],
        [33, 0, 6],
        [10, 10, 26],
      ])
      assert.ok(
        result.depthPixels.every((probe) => probe.correct),
        'Expected rear disk through the partial bore and opaque overlap'
      )
    }
    if (sample === 'washer' || sample === 'hex-nut') {
      const points =
        sample === 'washer'
          ? [
              [0, 0, 0],
              [4, 0, 0],
            ]
          : [
              [0, -3, 0],
              [5, -3, 0],
            ]
      result.borePixels = await checkMaterialPoints(points)
      assert.ok(
        result.borePixels.every((probe) => probe.correct),
        'Expected background through the compound profile bore'
      )
    }
    if (sample === 'patterns') {
      const count = name === 'edit' ? 3 : 4
      const spacing = name === 'edit' ? 8.5 : 6
      const orbit = Array.from({ length: count }, (_, i) => {
        const turn = (i * 2 * Math.PI) / count
        return [
          10 + 2.5 * Math.cos(turn) - 3 * Math.sin(turn),
          2.5 * Math.sin(turn) + 3 * Math.cos(turn),
          3,
        ]
      })
      const line = Array.from({ length: 3 }, (_, i) => [
        -14,
        -1 + i * spacing,
        1,
      ])
      result.patternPixels = await checkMaterialPoints([
        [0, 0, 3],
        ...orbit,
        ...line,
      ])
      assert.ok(
        result.patternPixels.every((probe) => probe.correct),
        'Expected visible material at each pattern copy'
      )
    }
    if (sample === 'impeller-before-hub' || sample === 'impeller-original') {
      const count = name === 'edit' ? 5 : 4
      const blades = Array.from({ length: count }, (_, i) => {
        const turn = (i * 2 * Math.PI) / count
        return [
          100 * Math.cos(turn) - 1.5 * Math.sin(turn),
          100 * Math.sin(turn) + 1.5 * Math.cos(turn),
          20,
        ]
      })
      result.patternPixels = await checkMaterialPoints([
        [90, 90, 20],
        ...blades,
      ])
      if (sample === 'impeller-before-hub') {
        assert.ok(
          result.patternPixels.every((probe) => probe.correct),
          'Expected visible material at each blade'
        )
      }
    }
    result.commands = report.frames
      .slice(frameIndex)
      .reduce((counts, frame) => {
        for (const command of frame.commands ?? [])
          counts[command] = (counts[command] ?? 0) + 1
        return counts
      }, {})
    console.log(name, result.settlementObservedMs, result.bodyCount ?? 'native')
  }

  const cold = await settled(source, 0)
  await capture('cold', cold, coldStarted, 0)
  const before = report.frames.length
  const editStarted = await page.evaluate(
    (text) => window.editorBenchmark.begin('assembly-edit', text, false),
    edited
  )
  const warm = await settled(edited, cold.revision)
  const measurement = await page.evaluate(() => {
    window.editorBenchmark.observeSettlement()
    return window.editorBenchmark.end()
  })
  assert.ok(warm.generation > cold.generation, 'Did not rebuild scene')
  if (mode === 'implicit')
    assert.notEqual(warm.implicitToken, cold.implicitToken)
  await capture('edit', warm, editStarted, before)
  report.cases.edit.measurement = measurement
  assert.deepEqual(
    report.sockets,
    [
      {
        field: mode === 'implicit',
        sceneFormat: mode === 'implicit' ? '2' : null,
      },
    ],
    'Unexpected fallback or handshake'
  )
} catch (error) {
  report.failure = { name: error.name, message: error.message }
  throw error
} finally {
  await browser.close()
  await writeFile(`${out}/editor.json`, JSON.stringify(report, null, 2) + '\n')
}
