// Capture an unchanged local KCL sample and one controlled edit in the real editor.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { decode } from '@msgpack/msgpack'
import { chromium, expect } from '@playwright/test'
import { PNG } from 'pngjs'
import { openDesktopTiming } from './desktop-timing.mjs'
import { attachEditorBenchmark } from './editor-browser.mjs'
import { classifyImage } from './editor-trace.mjs'

const samples = {
  'gear-rack': {
    edit: ['instances = 63', 'instances = 55'],
    bodies: 64,
    editedBodies: 56,
    center: [0, 6, 2.5],
    distance: 210,
    axis: 'z',
  },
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
  'flat-bladed-impeller': {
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
const projectRoot = process.env.EDITOR_PROJECT_DIR
const openOnly = Boolean(projectRoot)
const gearWitnesses = process.env.EDITOR_GEAR_WITNESSES === '1'
const bearingWitnesses = process.env.EDITOR_BEARING_WITNESSES === '1'
const wheelInteraction = process.env.EDITOR_WHEEL_INTERACTION === '1'
const wheelPicker =
  process.env.EDITOR_WHEEL_PICKER ??
  (wheelInteraction && process.env.EDITOR_EXPECT_PICKER === '1' ? 'glb' : null)
const wheelAppearance = process.env.EDITOR_WHEEL_APPEARANCE === '1'
const wheelCapPick = process.env.EDITOR_WHEEL_CAP_PICK === '1'
const wheelTranslate = process.env.EDITOR_WHEEL_TRANSLATE === '1'
const wheelShift = 100
assert.ok(
  !wheelPicker || (wheelInteraction && ['field', 'glb'].includes(wheelPicker))
)
assert.ok(!wheelAppearance || wheelPicker)
assert.ok(!wheelCapPick || wheelPicker === 'field')
assert.ok(
  !wheelTranslate ||
    (wheelPicker === 'field' && !wheelAppearance && !wheelCapPick)
)
const wheelParameter = {
  file: 'parameters.kcl',
  original: 'export nVentBosses = 36',
  replacement: 'export nVentBosses = 30',
  coldVents: 36,
  editedVents: 30,
}
assert.ok(!gearWitnesses || (openOnly && sample === 'gear-rack'))
assert.ok(!bearingWitnesses || (openOnly && sample === 'pillow-block-bearing'))
assert.ok(!wheelInteraction || (openOnly && sample === 'car-wheel-assembly'))
assert.ok(
  (openOnly || Object.hasOwn(samples, sample)) &&
    typeof sample === 'string' &&
    /^[a-z0-9-]+$/.test(sample) &&
    out,
  'Use <sample-name> <output-directory>'
)
const fixture = openOnly
  ? { bodies: Number(process.env.EDITOR_EXPECTED_BODIES) }
  : samples[sample]
if (openOnly) assert.ok(Number.isInteger(fixture.bodies) && fixture.bodies > 0)
const mode = process.env.EDITOR_MODE || 'implicit'
assert.ok(['implicit', 'native'].includes(mode))
assert.ok(!wheelInteraction || (mode === 'implicit' && fixture.bodies === 51))
const expectRefusal = process.env.EDITOR_EXPECT_FIELD_REFUSAL === '1'
assert.ok(!expectRefusal || (openOnly && mode === 'implicit'))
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
  projectRoot
    ? resolve(projectRoot, 'main.kcl')
    : fixture.control
      ? control(fixture.control)
      : new URL(`../../public/kcl-samples/${sample}/main.kcl`, import.meta.url),
  'utf8'
)
const projectFiles = openOnly
  ? await Promise.all(
      (await readdir(projectRoot, { recursive: true }))
        .filter((name) => name.endsWith('.kcl'))
        .sort()
        .map(async (name) => [
          name,
          await readFile(resolve(projectRoot, name), 'utf8'),
        ])
    )
  : [['main.kcl', source]]
const wheelSource = wheelInteraction
  ? Object.fromEntries(projectFiles)[wheelParameter.file]
  : null
if (wheelInteraction) {
  assert.equal(wheelSource?.split(wheelParameter.original).length, 2)
  fixture.editedBodies =
    fixture.bodies - (wheelParameter.coldVents - wheelParameter.editedVents)
}
if (fixture.edit) {
  assert.equal(
    source.split(fixture.edit[0]).length,
    2,
    'Expected one parameter to edit'
  )
}
const edited = fixture.editedControl
  ? await readFile(control(fixture.editedControl), 'utf8')
  : fixture.edit
    ? source.replace(...fixture.edit)
    : source
const seedUrl = new URL('/__assembly_editor_seed__', origin)
const document = `assembly-${sample}`
let editorUrl = new URL(
  `/local/${encodeURIComponent('/documents/' + document)}`,
  origin
)
const startTime = () => performance.timeOrigin + performance.now()
const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const report = {
  sample,
  mode,
  sourceSha256: sha256(source),
  sourceFiles: Object.fromEntries(
    projectFiles.map(([name, text]) => [name, sha256(text)])
  ),
  editedSha256: sha256(
    wheelSource
      ? wheelSource.replace(wheelParameter.original, wheelParameter.replacement)
      : edited
  ),
  editedSourceFile:
    wheelInteraction && !wheelTranslate ? wheelParameter.file : 'main.kcl',
  edit: wheelTranslate
    ? { command: 'Translate', xMm: wheelShift }
    : wheelInteraction
      ? wheelParameter
      : fixture.edit,
  sockets: [],
  frames: [],
  cases: {},
}
const snapshots = new Map()
const selectionReplies = new Map()
const timeout = Number(process.env.EDITOR_WAIT_MS || 120000)
assert.ok(Number.isSafeInteger(timeout) && timeout > 0)
const electronBin = process.env.ZDS_TIMING_ELECTRON
assert(
  !electronBin || (openOnly && !wheelInteraction),
  'Desktop assembly timing requires an unchanged project directory'
)
const viewport = { width: 1300, height: 900 }
const timingSettings = [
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

await mkdir(out, { recursive: true })
let browser
let desktop
try {
  let context
  if (electronBin) {
    desktop = await openDesktopTiming({
      executablePath: electronBin,
      app: origin,
      engine,
      files: Object.fromEntries(projectFiles),
      settings: timingSettings,
      viewport,
      wait: timeout,
    })
    editorUrl = desktop.editor
    context = desktop.context
    Object.assign(report, desktop.version)
  } else {
    browser = await chromium.launch({
      executablePath: process.env.CHROME_BIN,
      headless: false,
      args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
    })
    context = await browser.newContext({ viewport, serviceWorkers: 'block' })
  }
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
  const page = desktop?.page ?? (await context.newPage())
  if (wheelPicker) {
    const diagnostics = (report.browserDiagnostics = [])
    function record(level, message) {
      if (diagnostics.length < 24)
        diagnostics.push({ level, message: message.slice(0, 750) })
    }
    page.on('console', (message) => {
      if (
        ['error', 'warning'].includes(message.type()) &&
        /\b(WebGPU|GPU|WGSL|shader|pipeline|scissor)\b/i.test(message.text())
      )
        record(message.type(), message.text())
    })
    page.on('pageerror', ({ name, message }) => record(name, message))
  }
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
        selectionBytes:
          message.type === 'implicit_selection_glb_result'
            ? message.bytes
            : undefined,
        failedCommandId: message.failed_command_id,
        errors: message.errors?.map(({ error_code }) => error_code),
        nativeSolids: message.native_solids,
        fieldBytes: message.bytes,
      }
      if (message.type === 'implicit_snapshot_result') {
        snapshots.set(frame.token, { field: message.field, frame })
      }
      if (
        message.type === 'implicit_selection_glb_result' ||
        message.type === 'implicit_selection_glb_error'
      ) {
        selectionReplies.set(frame.token, { frame, glb: message.glb })
      }
      report.frames.push(frame)
    })
  })
  if (!desktop) {
    await page.goto(seedUrl.href)
    await page.evaluate(
      async ({ document, projectFiles, timingSettings }) => {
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
        for (const [name, text] of projectFiles) {
          const parts = name.split('/')
          const file = parts.pop()
          let parent = folder
          for (const part of parts) {
            parent = await parent.getDirectoryHandle(part, { create: true })
          }
          await write(parent, file, text)
        }
        await write(root, 'settings.toml', timingSettings)
      },
      { document, projectFiles, timingSettings }
    )
  }
  const coldStarted = startTime()
  report.coldStartedAtMs = coldStarted
  await page.goto(editorUrl.href, { waitUntil: 'domcontentloaded', timeout })
  await page.bringToFront()
  if (expectRefusal) {
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      const refusal = report.frames.find(
        ({ type }) => type === 'implicit_snapshot_error'
      )
      if (refusal) {
        assert.equal(report.sockets[refusal.index].field, true)
        assert.equal(snapshots.size, 0, 'Refused execution published a field')
        report.fieldRefusal = refusal
        break
      }
      await page.waitForTimeout(50)
    }
    assert.ok(report.fieldRefusal, 'No typed field refusal received')
  } else {
    await driveEditor(page, coldStarted, desktop?.capture)
  }
} catch (error) {
  report.failure = { name: error.name, message: error.message }
  throw error
} finally {
  await desktop?.close()
  await browser?.close()
  await writeFile(`${out}/editor.json`, JSON.stringify(report, null, 2) + '\n')
}

async function driveEditor(page, coldStarted, desktopCapture) {
  const captureWindow = async (path) => {
    if (!desktopCapture) return page.screenshot({ path })
    const pixels = await desktopCapture()
    if (path) await writeFile(path, pixels)
    return pixels
  }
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
    const main = [
      ...window.app.registry
        .optional(modelingViewContextsService)
        .peek()
        .values(),
    ].find((view) => view.executor.editor.src.peek()?.endsWith('/main.kcl'))
    const scene = main.session.resource.peek()
    const controls = scene.sceneInfra.camControls
    window.assemblyInteractive = () => {
      const renderer = scene.sceneInfra.localRenderer
      const view = renderer.camera
      const rect = renderer.gpu?.renderer.domElement.getBoundingClientRect()
      const bodies = new Set()
      renderer.currentModel?.traverse((mesh) => {
        if (mesh.userData.selectionBodyUuid)
          bodies.add(mesh.userData.selectionBodyUuid)
        else if (mesh.userData.bodyMeshIndex !== undefined)
          bodies.add(mesh.userData.bodyMeshIndex)
      })
      return {
        camera: view?.projectionMatrix.elements,
        viewMatrix: view?.matrixWorld.elements,
        rect: rect?.toJSON(),
        bodies: bodies.size,
        selectionLabel: document
          .querySelector('[aria-label="Scene selection"]')
          ?.textContent?.trim(),
        displayed: scene.selection.displayed
          .peek()
          .map(({ reference }) => reference),
        fieldFailure: scene.runtime.implicitField?.peek()?.kind === 'failed',
      }
    }
    window.assemblyCamera = async ({ axis, center, distance }) => {
      const [x, y, z] = center
      await controls.setCameraToAxis({ axis, target: { x, y, z }, distance })
      const renderer = scene.sceneInfra.localRenderer
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          unsubscribe()
          reject(new Error('No frame after the camera change'))
        }, 6000)
        const unsubscribe = renderer.subscribeFrames(() => {
          clearTimeout(timer)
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
    window.assemblyAnnularCaps = () =>
      Array.from(
        scene.sceneInfra.localRenderer?.implicitSelectionLoad?.annularCaps?.values() ??
          []
      )
    window.assemblyPicker = (owner) => {
      const renderer = scene.sceneInfra.localRenderer
      const artifacts = scene.runtime.state.peek().artifactGraph
      const path = artifacts.get(owner)
      const sweep = path?.type === 'path' && artifacts.get(path.sweepId)
      const id =
        sweep?.type === 'sweep' && sweep.pathId === owner ? sweep.id : owner
      const patterns = [...artifacts.values()].filter(
        (artifact) =>
          artifact.type === 'pattern' && artifact.copyIds.includes(id)
      )
      return {
        id,
        artifact: artifacts.get(id),
        patterns,
        rendererAvailable: !!renderer,
        glbToken: renderer?.implicitSelectionToken,
        fieldToken: renderer?.implicitBodySelectionToken,
        enabled: scene.selection.pickingEnabled.peek(),
        selected: scene.selection.displayed
          .peek()
          .map(({ reference }) => reference),
      }
    }
    window.assemblySource = () => main.executor.editor.contents.peek()
    window.assemblyDebugPick = async ({ x, y, id }) => {
      const renderer = scene.sceneInfra.localRenderer
      const rect = renderer.gpu.renderer.domElement.getBoundingClientRect()
      const owner = renderer.host.artifacts().get(id)
      const args = {
        x: x - rect.left,
        y: y - rect.top,
        streamWidth: rect.width,
        streamHeight: rect.height,
      }
      const raw = await Promise.race([
        renderer.gpu.integerIdPicker
          .pick({ ...args, camera: renderer.camera })
          .then((result) => ({
            stale: result?.stale,
            fieldBody: result?.target?.userData.implicitBodyId,
            glbBody: result?.target?.userData.selectionBodyUuid,
            face: result?.target?.userData.faceUuid,
            empty: !result?.target,
          })),
        new Promise((resolve) =>
          setTimeout(() => resolve({ timedOut: true }), 3500)
        ),
      ])
      const covering = document.elementFromPoint(x, y)
      return {
        args,
        rect: rect.toJSON(),
        canSelect: id ? renderer.canSelectImplicitBody(id) : null,
        artifactType: owner?.type,
        artifactRange: owner?.codeRef?.range,
        filter: renderer.host.selectionFilter.peek(),
        coveringElement: covering && {
          tag: covering.tagName,
          role: covering.getAttribute('role'),
          testId: covering.getAttribute('data-testid'),
        },
        raw,
        current: window.assemblyPicker(id),
      }
    }
    window.assemblyAppearanceTarget = async () => {
      const { getVariableExprsFromSelection, resolveToCodeRef } = await import(
        '/src/lang/queryAst.ts'
      )
      const { assertParse } = await import('/src/lang/wasm.ts')
      const references = scene.selection.displayed
        .peek()
        .map(({ reference }) => reference)
      const { artifactGraph, operations } = scene.runtime.state.peek()
      const selections = references.map((entityRef) => ({ entityRef }))
      const wasm = await main.wasm
      const source = window.assemblySource()
      const ast = assertParse(source, wasm)
      const resolved = selections.map((selection) => {
        const candidate = resolveToCodeRef(selection, artifactGraph)
        const range = candidate?.codeRef.range
        const imports = (operations.map[0] ?? []).filter(
          (op) =>
            op.type === 'ModuleInstance' &&
            !op.glob &&
            range?.every(
              (coordinate, index) => coordinate === op.sourceRange[index]
            )
        )
        return {
          range,
          imports,
          text: range?.[2] === 0 ? source.slice(range[0], range[1]) : null,
        }
      })
      const vars = getVariableExprsFromSelection(
        { graphSelections: selections, otherSelections: [] },
        artifactGraph,
        ast,
        wasm,
        undefined,
        { lastChildLookup: true }
      )
      return {
        references,
        resolved,
        expressions: vars instanceof Error ? [] : vars.exprs,
      }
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
        state.implicitToken && (openOnly || !state.selectable),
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
        name === 'edit' || name === 'appearance'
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
      if (wheelInteraction) {
        result.wheel = await captureWheel(name, field, state.implicitToken)
        return
      }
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
      if (!openOnly) {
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
    }
    if (openOnly) {
      if (mode === 'implicit') {
        const deadline = Date.now() + 6000
        while (
          !selectionReplies.has(state.implicitToken) &&
          Date.now() < deadline
        )
          await page.waitForTimeout(50)
        const reply = selectionReplies.get(state.implicitToken)
        result.selectionReply = reply?.frame ?? null
        if (reply?.glb)
          await writeFile(
            `${out}/${name}.selection.glb`,
            Buffer.from(reply.glb, 'base64')
          )
      }
      const before = await page.evaluate(() => window.assemblyInteractive())
      const shot = await captureWindow(`${out}/${name}.png`)
      result.firstScreenshotObservedMs = startTime() - started
      if (bearingWitnesses) {
        assert(before.rect, 'Bearing viewport unavailable')
        let frame = shot
        let observed = result.firstScreenshotObservedMs
        let witness = bearingPixels(frame, before.rect)
        if (!witness.ok) {
          await expect
            .poll(
              async () => {
                frame = await captureWindow()
                observed = startTime() - started
                witness = bearingPixels(frame, before.rect)
                return witness.ok
              },
              { timeout, intervals: [100, 200, 400] }
            )
            .toBe(true)
        }
        result.firstVerifiedScreenshotMs = observed
        result.bearingPixels = witness
        await writeFile(`${out}/${name}-verified.png`, frame)
      }
      const selectedState = await page.evaluate(() =>
        window.editorBenchmark.state()
      )
      result.installedPicker = selectedState.selectable
      result.visibleModelBodiesWithIdentity = before.bodies
      if (mode === 'native')
        assert.equal(
          before.bodies,
          fixture.bodies,
          'Native picker body count differs from the Engine audit'
        )
      if (before.rect) {
        const rect = before.rect
        await page.mouse.move(
          rect.left + rect.width / 2,
          rect.top + rect.height / 2
        )
        await page.mouse.wheel(0, -180)
        try {
          await page.waitForFunction(
            ({ camera, viewMatrix }) => {
              const next = window.assemblyInteractive()
              return (
                JSON.stringify([next.camera, next.viewMatrix]) !==
                JSON.stringify([camera, viewMatrix])
              )
            },
            before,
            { timeout: 3500 }
          )
          result.cameraNavigation = true
          await captureWindow(`${out}/zoom.png`)
        } catch {
          result.cameraNavigation = false
        }
      }
      if (selectedState.selectable && before.rect) {
        const rect = before.rect
        for (const [x, y] of [
          [0.5, 0.5],
          [0.42, 0.54],
          [0.59, 0.53],
          [0.5, 0.62],
          [0.48, 0.48],
        ]) {
          await page.mouse.click(
            rect.left + x * rect.width,
            rect.top + y * rect.height
          )
          try {
            await page.waitForFunction(
              () => {
                const { displayed, selectionLabel } =
                  window.assemblyInteractive()
                return (
                  displayed.length > 0 ||
                  /^1 (edge|face|body|solid)/i.test(selectionLabel ?? '')
                )
              },
              null,
              { timeout: 1300 }
            )
          } catch {
            // A miss gives no selection; try another viewport position.
            continue
          }
          const picked = await page.evaluate(() => window.assemblyInteractive())
          result.viewportPick = {
            references: picked.displayed,
            statusLabel: picked.selectionLabel,
          }
          await captureWindow(`${out}/picked.png`)
          break
        }
      }
      if (gearWitnesses && mode === 'implicit') {
        await page.evaluate(() =>
          window.assemblyCamera({
            axis: 'z',
            center: [0, 6, 2.5],
            distance: 210,
          })
        )
        const file = await page.screenshot({ path: `${out}/teeth-top.png` })
        const png = PNG.sync.read(file)
        const rack = JSON.parse(snapshots.get(state.implicitToken).field)
        const points = rack.bodies.flatMap(({ bounds: [lo, hi] }) =>
          hi[0] - lo[0] < 2
            ? [
                [(lo[0] + hi[0]) / 2, 11.55, 5],
                [(lo[0] + hi[0]) / 2, 13.2, 5],
              ]
            : []
        )
        const positions = await page.evaluate(
          (points) => window.assemblyProject(points),
          points
        )
        const pixel = ([x, y]) => {
          if (x <= 0 || x >= 1 || y <= 0 || y >= 1) return null
          const i =
            (Math.round(x * png.width) +
              Math.round(y * png.height) * png.width) *
            4
          return [...png.data.subarray(i, i + 3)]
        }
        const probes = []
        for (let i = 0; i < positions.length; i += 2) {
          const inside = pixel(positions[i])
          const outside = pixel(positions[i + 1])
          const separation =
            inside && outside
              ? Math.hypot(...inside.map((v, j) => v - outside[j]))
              : null
          probes.push({ x: points[i][0], inside, outside, separation })
        }
        await writeFile(
          `${out}/teeth-probes.json`,
          JSON.stringify(probes, null, 2) + '\n'
        )
        result.toothWitness = {
          sampled: probes.length,
          material: probes.filter(({ separation }) => separation > 16).length,
        }
      }
      result.screenshotBytes = shot.byteLength
      return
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
    if (
      [
        'impeller-before-hub',
        'impeller-original',
        'flat-bladed-impeller',
      ].includes(sample)
    ) {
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
      if (sample === 'flat-bladed-impeller') {
        result.borePixels = await checkMaterialPoints([
          [0, 0, 0],
          [15, 0, 37.5],
          [30, 0, 2.5],
        ])
        assert.ok(
          result.borePixels.every((probe) => probe.correct),
          'Expected a clear bore, hub and back plate'
        )
      }
      if (sample !== 'impeller-original') {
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

  async function captureWheel(name, field, token) {
    const translated = name === 'translate'
    const expectedVents =
      name === 'cold' || translated
        ? wheelParameter.coldVents
        : wheelParameter.editedVents
    const geometry = verifyWheel(field, expectedVents, name === 'appearance')
    const view = { axis: '-y', center: [0, 0, 0], distance: 1350 }
    await page.evaluate((view) => window.assemblyCamera(view), view)
    const points = [
      geometry.lugs[0].center,
      [translated ? wheelShift : 0, 0, 295],
      [0, 0, translated ? 295 : 326],
    ]
    const projected = await page.evaluate(
      (points) => window.assemblyProject(points),
      points
    )
    let shot
    let pixels
    try {
      await expect
        .poll(
          async () => {
            shot = await captureWindow()
            const png = PNG.sync.read(shot)
            const [lug, tire, outside] = projected.map((point) =>
              wheelPixel(png, point)
            )
            pixels = { lug, tire, outside }
            return name === 'appearance'
              ? tire[1] > tire[0] + 30 && tire[1] > tire[2] + 30
              : luminance(lug) > luminance(tire) + 35 &&
                  luminance(outside) > luminance(tire) + 35
          },
          { timeout: 12000, intervals: [100, 250, 500] }
        )
        .toBe(true)
    } finally {
      if (shot) await writeFile(`${out}/${name}.png`, shot)
      if (pixels) report.cases[name].wheelPixels = pixels
    }
    const result = { geometry, projected, pixels, picker: wheelPicker }
    report.cases[name].wheel = result
    if (!wheelPicker) return result

    if (wheelPicker === 'glb') {
      const deadline = Date.now() + timeout
      while (!selectionReplies.has(token) && Date.now() < deadline)
        await page.waitForTimeout(50)
      const reply = selectionReplies.get(token)
      report.cases[name].selectionReply = reply?.frame ?? null
      assert.ok(
        reply?.glb,
        `Selector refused: ${reply?.frame.reason ?? 'no reply'}`
      )
      assert.equal(reply.frame.nativeSolids, 0)
      const bytes = Buffer.from(reply.glb, 'base64')
      assert.equal(bytes.length, reply.frame.selectionBytes)
      assert.equal(bytes.toString('ascii', 0, 4), 'glTF')
      const json = JSON.parse(
        bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12))
      )
      result.owners =
        json.extensions.KITTYCAD_boundary_representation.solids.map(
          ({ extras }) => extras.KITTYCAD.uuid
        )
      assert.equal(result.owners.length, field.bodies.length)
      assert.deepEqual(
        new Set(result.owners),
        new Set(field.bodies.map(({ body }) => body))
      )
      await writeFile(`${out}/${name}.selection.glb`, bytes)
    }
    console.log(`[${name}] Waiting for ${wheelPicker} picker`)
    try {
      await page.waitForFunction(
        ({ token, wheelPicker }) => {
          const current = window.assemblyPicker()
          const active =
            wheelPicker === 'glb' ? current.glbToken : current.fieldToken
          return active === token && current.enabled
        },
        { token, wheelPicker },
        { timeout }
      )
    } catch (error) {
      result.pickerUnavailable = await page
        .evaluate(() => window.assemblyPicker())
        .catch(({ message }) => ({ error: message }))
      throw error
    }
    console.log(`[${name}] Current ${wheelPicker} picker ready`)
    if (name === 'cold') {
      await page.getByTestId('selection-filter-status').click()
      await page.getByRole('button', { name: 'Bodies', exact: true }).click()
    }
    result.picks = []
    const [lug, lugCopy] = geometry.lugs
    const witnesses = translated
      ? [
          ['displaced-tire', geometry.tire, points[1]],
          ['vacated-tire', null, points[2]],
        ]
      : [
          ['lug', lug.id, lug.center],
          ['lug-copy', lugCopy.id, lugCopy.center],
          ['tire', geometry.tire, points[1]],
          ['empty', null, points[2]],
        ]
    for (const [label, owner, point] of witnesses) {
      const mapped = await page.evaluate(
        (id) => window.assemblyPicker(id),
        owner
      )
      const [x, y] = (
        await page.evaluate((point) => window.assemblyProject([point]), point)
      )[0]
      const expected = owner ? [{ type: 'solid3d', solid3d_id: mapped.id }] : []
      const pixel = [x * viewport.width, y * viewport.height]
      const observation = {
        label,
        point,
        owner,
        mapped,
        expected,
        pixel,
      }
      result.picks.push(observation)
      console.log(`[${name}] Clicking ${label}`)
      await page.mouse.click(...pixel)
      try {
        await expect
          .poll(() => page.evaluate(() => window.assemblyPicker().selected), {
            timeout: 30000,
          })
          .toEqual(expected)
      } catch (error) {
        observation.diagnostics = await page
          .evaluate((input) => window.assemblyDebugPick(input), {
            x: pixel[0],
            y: pixel[1],
            id: mapped.id,
          })
          .catch(({ message }) => ({ error: message }))
        await page
          .screenshot({
            path: `${out}/${name}-miss-${label}.png`,
            timeout: 5000,
          })
          .catch(() => {})
        throw error
      }
      await captureWindow(`${out}/${name}-pick-${label}.png`)
    }
    if (wheelCapPick && name !== 'appearance') {
      result.annularPicks = await pickWheelCap(name, token)
      await page.evaluate((view) => window.assemblyCamera(view), view)
    }
    return result
  }

  async function translateWheel(cold) {
    const { picks, geometry } = report.cases.cold.wheel
    const search = page.getByTestId('cmd-bar-search')
    const option = page.getByTestId('cmd-bar-option').getByText('Translate', {
      exact: true,
    })
    async function select(label) {
      const pick = picks.find((entry) => entry.label === label)
      await page.mouse.click(...pick.pixel)
      await expect
        .poll(() => page.evaluate(() => window.assemblyPicker().selected), {
          timeout: 30000,
        })
        .toEqual(pick.expected)
      return pick
    }
    async function openTranslate() {
      await page.getByTestId('command-bar-open-button').click()
      await search.fill('Translate')
    }

    const copy = await select('lug-copy')
    assert.equal(copy.mapped.patterns.length, 1)
    await openTranslate()
    await expect(
      page.getByText('No results found', { exact: true })
    ).toBeVisible()
    await expect(option).toHaveCount(0)
    assert.equal(await page.evaluate(() => window.assemblySource()), source)
    await captureWindow(`${out}/translate-pattern-refused.png`)
    report.wheelTranslateRefusal = {
      selected: copy.expected,
      sourceUnchanged: true,
    }
    await page.keyboard.press('Escape')
    await expect(search).toBeHidden()

    await select('tire')
    const target = await page.evaluate(() => window.assemblyAppearanceTarget())
    assert.equal(target.references.length, 1)
    assert.equal(target.resolved[0].imports.length, 1)
    assert.equal(target.expressions.length, 1)
    assert.equal(target.expressions[0].name.name, 'carTire')
    report.wheelTranslateTarget = target
    await openTranslate()
    await option.click()
    const bar = page.getByTestId('command-bar')
    for (const [axis, value] of [
      ['X', String(wheelShift)],
      ['Y', '0'],
      ['Z', '0'],
    ]) {
      await expect(bar.getByTestId('cmd-bar-arg-name')).toContainText(
        axis + ' (mm)'
      )
      await bar.getByTestId('cmd-bar-arg-value').fill(value)
      await bar.getByTestId('command-bar-continue').click()
    }
    await captureWindow(`${out}/translate-review.png`)
    const frameIndex = report.frames.length
    const started = startTime()
    await bar.getByTestId('command-bar-submit').click()
    await page.waitForFunction(
      (original) => window.assemblySource() !== original,
      source,
      { timeout }
    )
    const generated = await page.evaluate(() => window.assemblySource())
    assert.match(
      generated,
      /translate\(\s*carTire,\s*x = 100mm,\s*global = true,?\s*\)/
    )
    await writeFile(`${out}/translated-main.kcl`, generated)
    const changed = await settled(generated, cold.revision)
    assert.notEqual(changed.implicitToken, cold.implicitToken)

    const original = JSON.parse(snapshots.get(cold.implicitToken).field)
    const moved = JSON.parse(snapshots.get(changed.implicitToken).field)
    expect(moved.prototypes).toEqual(
      wheelFieldWithinTolerance(original.prototypes)
    )
    const movedBodies = new Map(moved.bodies.map((body) => [body.body, body]))
    assert.equal(original.bodies.length, movedBodies.size)
    const shift = ([x, y, z]) => [x + wheelShift, y, z]
    for (const body of original.bodies) {
      const regenerated = movedBodies.get(body.body)
      if (body.body !== geometry.tire) {
        expect(regenerated).toEqual(wheelFieldWithinTolerance(body))
        continue
      }
      expect(regenerated).toEqual(
        wheelFieldWithinTolerance({
          ...body,
          bounds: body.bounds.map(shift),
          transform: {
            ...body.transform,
            origin: shift(body.transform.origin),
          },
        })
      )
    }
    await capture('translate', changed, started, frameIndex)
    report.wheelTranslation = {
      owner: geometry.tire,
      offsetMm: [wheelShift, 0, 0],
      unchangedOtherBodies: original.bodies.length - 1,
    }
  }

  async function pickWheelCap(name, token) {
    const annuli = await page.evaluate(() => window.assemblyAnnularCaps())
    const rearDisc = annuli.find((entry) =>
      entry.caps.some(
        ({ center_mm: [, y], outward: [, ny] }) =>
          ny > 0.999 &&
          Math.abs(y - 61.285374) < 0.02 &&
          Math.abs(entry.outer_radius_mm - 152.4) < 0.01
      )
    )
    assert.ok(rearDisc, 'Missing live rear-disc annulus')
    const rear = rearDisc.caps.find(({ outward: [, ny] }) => ny > 0.999)
    const expected = [{ type: 'face', face_id: rear.face_id }]
    const result = { token, rearDisc, picks: [] }
    await page.getByTestId('selection-filter-status').click()
    await page.getByRole('button', { name: 'Faces', exact: true }).click()
    async function pick(label, x, references) {
      const point = [x, rear.center_mm[1], 0]
      const [[px, py]] = await page.evaluate(
        (point) => window.assemblyProject([point]),
        point
      )
      const pixel = [px * viewport.width, py * viewport.height]
      console.log(`[${name}] Clicking annular cap ${label}`)
      await page.mouse.click(...pixel)
      await expect
        .poll(() => page.evaluate(() => window.assemblyPicker().selected), {
          timeout: 30000,
        })
        .toEqual(references)
      const mapped = await page.evaluate(
        (id) => window.assemblyPicker(id),
        rear.face_id
      )
      assert.equal(mapped.fieldToken, token)
      assert.equal(mapped.artifact?.type, 'cap')
      assert.equal(mapped.glbToken, null)
      result.picks.push({ label, point, pixel, selected: mapped.selected })
      await captureWindow(`${out}/${name}-annular-${label}.png`)
    }
    const view = { axis: 'y', center: [0, 0, 0], distance: 1350 }
    await page.evaluate((view) => window.assemblyCamera(view), view)
    await pick('rear', 120, expected)
    await pick('bore', 80, [])
    await pick('rear-repeat', 120, expected)
    await page.evaluate((view) => window.assemblyCamera(view), {
      ...view,
      axis: '-y',
    })
    await pick('occluded-front', 120, [])
    await page.getByTestId('selection-filter-status').click()
    await page.getByRole('button', { name: 'Bodies', exact: true }).click()
    return result
  }

  async function editWheelAppearance(warm) {
    const original = await page.evaluate(() => window.assemblySource())
    assert.equal(original, source)
    const { picks, geometry } = report.cases.edit.wheel
    const tirePick = picks.find(({ label }) => label === 'tire')
    console.log('[appearance] Clicking tire')
    await page.mouse.click(...tirePick.pixel)
    await expect
      .poll(() => page.evaluate(() => window.assemblyPicker().selected), {
        timeout: 30000,
      })
      .toEqual(tirePick.expected)
    const target = await page.evaluate(() => window.assemblyAppearanceTarget())
    report.wheelAppearanceTarget = target
    const exactImport = target.resolved[0]
    if (
      target.references.length !== 1 ||
      exactImport?.imports.length !== 1 ||
      !/^import\s+"car-tire\.kcl"\s+as\s+carTire\s*$/.test(
        exactImport.text ?? ''
      ) ||
      target.expressions.length !== 1 ||
      target.expressions[0].type !== 'Name' ||
      target.expressions[0].name.name !== 'carTire'
    ) {
      report.wheelAppearanceStatus =
        'The selected tire does not resolve to its exact KCL import alias'
      console.log(`[appearance] ${report.wheelAppearanceStatus}`)
      return
    }
    console.log('[appearance] Exact tire import resolved')
    await page.getByTestId('command-bar-open-button').click()
    await page.getByTestId('cmd-bar-search').fill('Appearance')
    const option = page
      .getByTestId('cmd-bar-option')
      .getByText('Appearance', { exact: true })
    await option.click()
    const dialog = page.getByTestId('modeling-dialog')
    const bar = page.getByTestId('command-bar')
    let submit = dialog.getByRole('button', { name: 'Submit', exact: true })
    if (wheelPicker === 'field') {
      await bar.getByTestId('cmd-bar-arg-value').fill('#00ff00')
      await bar.getByTestId('command-bar-continue').click()
      submit = bar.getByTestId('command-bar-submit')
    } else {
      const objectButton = dialog.getByRole('button', {
        name: 'Select Objects',
        exact: true,
      })
      await dialog.waitFor()
      if (await objectButton.isVisible()) {
        await objectButton.click()
        if ((await objectButton.innerText()).includes('Select in the scene'))
          await page.mouse.click(...tirePick.pixel)
      }
      await dialog.locator('input[type="color"]').fill('#00ff00')
    }
    await captureWindow(`${out}/appearance-dialog.png`)
    const before = report.frames.length
    const started = startTime()
    console.log('[appearance] Submitting Appearance')
    await submit.click()
    await page.waitForFunction(
      (original) => window.assemblySource() !== original,
      original,
      { timeout }
    )
    const generated = await page.evaluate(() => window.assemblySource())
    await writeFile(`${out}/edited-main.kcl`, generated)
    assert.match(
      generated,
      /appearance\(\s*(?:\[\s*)?carTire(?:\s*\])?\s*,\s*color\s*=\s*"#00ff00"/i
    )
    const changed = await settled(generated, warm.revision)
    assert.notEqual(changed.implicitToken, warm.implicitToken)
    await capture('appearance', changed, started, before)
    const recolored = report.cases.appearance.wheel.geometry
    assert.deepEqual(recolored.otherBodies, geometry.otherBodies)
    assert.deepEqual(recolored.tireBounds, geometry.tireBounds)
    report.wheelAppearanceStatus =
      'Selected import recolored and reselected on a fresh execution'
  }

  const cold = await settled(source, 0)
  await capture('cold', cold, coldStarted, 0)
  if (wheelTranslate) {
    await translateWheel(cold)
  } else if (wheelInteraction) {
    const before = report.frames.length
    const started = startTime()
    const edited = wheelSource.replace(
      wheelParameter.original,
      wheelParameter.replacement
    )
    const actual = await page.evaluate(editWheelDependency, {
      source: wheelSource,
      ...wheelParameter,
    })
    assert.equal(actual, edited)
    const files = await page.evaluate(
      async ({ document, names }) => {
        const root = await navigator.storage.getDirectory()
        const documents = await root.getDirectoryHandle('documents')
        const folder = await documents.getDirectoryHandle(document)
        return Object.fromEntries(
          await Promise.all(
            names.map(async (name) => [
              name,
              await (await (await folder.getFileHandle(name)).getFile()).text(),
            ])
          )
        )
      },
      { document, names: projectFiles.map(([name]) => name) }
    )
    for (const [name, text] of projectFiles) {
      assert.equal(files[name], name === wheelParameter.file ? edited : text)
    }
    await writeFile(`${out}/edited-parameters.kcl`, files[wheelParameter.file])
    const warm = await settled(source, cold.revision)
    assert.notEqual(warm.implicitToken, cold.implicitToken)
    await capture('edit', warm, started, before)
    assert.deepEqual(
      report.cases.edit.wheel.geometry.otherBodies,
      report.cases.cold.wheel.geometry.otherBodies,
      'Changing the vents must preserve all the other body bounds and materials'
    )
    if (wheelAppearance) await editWheelAppearance(warm)
  } else if (!openOnly) {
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
  }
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
}

async function editWheelDependency({ file, source, original, replacement }) {
  const { editorsService } = await import(
    '/src/lib/editors/registry/contract.ts'
  )
  const { projectSessionService } = await import(
    '/src/lib/projectSession/next/contract.ts'
  )
  const { loadProjectEditor } = await import(
    '/src/lib/editors/loadProjectEditor.ts'
  )
  const { fileOperationsService } = await import(
    '/src/registry/contracts/fileOperations.ts'
  )
  const { editorSaveService } = await import(
    '/src/lib/save/registry/contract.ts'
  )
  const registry = window.app.registry
  const projects = registry.required(projectSessionService)
  const list = projects
    .listFiles()
    .filter(({ path }) => path.endsWith('/' + file))
  if (list.length !== 1)
    throw new Error('Expected one matching wheel dependency')
  const editor = await loadProjectEditor(
    list[0].path,
    registry.required(editorsService),
    () => projects,
    () => registry.required(fileOperationsService),
    { reuseExisting: true }
  )
  if (editor instanceof Error) throw editor
  const from = source.indexOf(original)
  if (from < 0 || editor.readOnly.peek() || editor.contents.peek() !== source)
    throw new Error(
      'The dependency editor is read-only or has unexpected contents'
    )
  editor.dispatch({
    changes: { from, to: from + original.length, insert: replacement },
    userEvent: 'input',
  })
  const result = await registry.required(editorSaveService).save(editor)
  if (result instanceof Error) throw result
  return editor.contents.peek()
}

function verifyWheel(field, ventCount, greenTire = false) {
  assert.equal(
    new Set(field.bodies.map(({ body }) => body)).size,
    field.bodies.length
  )
  const groups = new Map()
  for (const body of field.bodies) {
    if (!body.prototype) continue
    const instances = groups.get(body.prototype) ?? []
    instances.push(body)
    groups.set(body.prototype, instances)
  }
  const vents = [...groups.values()].find(
    (instances) => instances.length === ventCount
  )
  assert.ok(vents, 'Expected one prototype shared by all vents')
  const angleIndices = vents
    .map(({ bounds, transform, material }) => {
      const y = bounds.map((point) => point[1])
      assert.ok(
        Math.abs(y[0] - 42.235374) < 1e-4 && Math.abs(y[1] - 51.760374) < 1e-4
      )
      assert.ok(material.baseColor[0] > material.baseColor[2])
      const [x, , z] = transform.axes[0]
      const angleIndex = (ventCount * Math.atan2(-z, x)) / (2 * Math.PI)
      const nearest = Math.round(angleIndex)
      assert.ok(Math.abs(nearest - angleIndex) < 1e-5)
      return (nearest + ventCount) % ventCount
    })
    .sort((a, b) => a - b)
  assert.deepEqual(
    angleIndices,
    Array.from({ length: ventCount }, (_, i) => i)
  )
  const other = field.bodies.filter((body) => !vents.includes(body))
  const tire = other.filter(({ material }) =>
    greenTire
      ? material?.baseColor.every((v, i) => Math.abs(v - [0, 1, 0][i]) < 1e-5)
      : material?.baseColor.every((v) => v < 0.1)
  )
  assert.equal(tire.length, 1)
  const lugs = other
    .flatMap(({ body, bounds: [lo, hi] }) => {
      const center = lo.map((v, i) => (v + hi[i]) / 2)
      const radius = Math.hypot(center[0], center[2])
      return Math.abs(radius - 57.15) < 3 && Math.abs(hi[1] + 26.67) < 0.1
        ? [{ id: body, center }]
        : []
    })
    .sort((a, b) => b.center[0] - a.center[0])
  assert.equal(lugs.length, 5)
  return {
    ventCount,
    angleIndices,
    tire: tire[0].body,
    lugs,
    tireBounds: tire[0].bounds,
    otherBodies: other
      .map(({ body, bounds, material }) =>
        JSON.stringify([
          bounds.map((p) => p.map((v) => Math.round(v * 1e5))),
          body === tire[0].body ? null : material,
        ])
      )
      .sort(),
  }
}

function wheelPixel({ data, width, height }, [x, y]) {
  assert.ok(x > 0 && x < 1 && y > 0 && y < 1, 'Wheel witness outside the frame')
  const rgb = [0, 0, 0]
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const i =
        4 * ((Math.round(y * height) + dy) * width + Math.round(x * width) + dx)
      for (let j = 0; j < 3; j++) rgb[j] += data[i + j]
    }
  }
  return rgb.map((v) => Math.round(v / 25))
}

function luminance([r, g, b]) {
  return (r + g + b) / 3
}

// Replaying the solved curves may change last-bit floating point values.
function wheelFieldWithinTolerance(value) {
  if (typeof value === 'number') return expect.closeTo(value, 7)
  if (Array.isArray(value)) return value.map(wheelFieldWithinTolerance)
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        wheelFieldWithinTolerance(item),
      ])
    )
  return value
}

function bearingPixels(bytes, rect) {
  const { data, width, height } = PNG.sync.read(bytes)
  let blueStock = 0
  let darkRace = 0
  let paleBore = 0
  for (let v = 0.2; v < 0.8; v += 0.005) {
    const y = Math.round(rect.top + v * rect.height)
    for (let u = 0.1; u < 0.9; u += 0.005) {
      const x = Math.round(rect.left + u * rect.width)
      if (x < 0 || x >= width || y < 0 || y >= height) continue
      const i = 4 * (y * width + x)
      const [r, g, b] = data.subarray(i, i + 3)
      if (b > 100 && b > r * 1.6 && b > g * 1.25) blueStock++
      if (Math.abs(u - 0.5) < 0.14 && Math.abs(v - 0.48) < 0.14) {
        if (
          Math.max(r, g, b) < 90 &&
          Math.max(r, g, b) - Math.min(r, g, b) < 30
        )
          darkRace++
        if (
          Math.min(r, g, b) > 180 &&
          Math.max(r, g, b) - Math.min(r, g, b) < 25
        )
          paleBore++
      }
    }
  }
  return {
    ok: blueStock > 1700 && darkRace > 60 && paleBore > 60,
    blueStock,
    darkRace,
    paleBore,
  }
}
