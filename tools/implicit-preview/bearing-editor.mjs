// Live, localhost-only verification of the shipped four-file Pillow Block Bearing.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { zstdDecompressSync } from 'node:zlib'
import { decode } from '@msgpack/msgpack'
import { chromium, expect } from '@playwright/test'
import { PNG } from 'pngjs'

const [out] = process.argv.slice(2)
assert(out, 'Usage: bearing-editor.mjs OUTPUT')
const app = new URL(process.env.ZDS_URL ?? 'http://127.0.0.1:15244')
const engine = new URL(
  process.env.EDITOR_ENGINE_WS ?? 'ws://127.0.0.1:18144/ws/modeling/commands'
)
for (const [url, protocol] of [
  [app, 'http:'],
  [engine, 'ws:'],
]) {
  assert.equal(url.protocol, protocol)
  assert(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
  assert(!url.username && !url.password && !url.search && !url.hash)
}
const isEngine = (url) =>
  url.origin === engine.origin && url.pathname === engine.pathname
const timeout = Number(process.env.EDITOR_WAIT_MS ?? 120000)
assert(Number.isSafeInteger(timeout) && timeout > 0)
const expectPicker = process.env.EDITOR_EXPECT_PICKER === '1'
const editCopy = process.env.EDITOR_BEARING_IMPORTED_COPY === '1'
const checkStandardPicks = process.env.EDITOR_BEARING_STANDARD_PICKS === '1'
const inputMethod = process.env.EDITOR_BEARING_INPUT ?? 'buffer'
assert(['buffer', 'tab'].includes(inputMethod))
const sample = new URL(
  '../../public/kcl-samples/pillow-block-bearing/',
  import.meta.url
)
const inputFiles = (await readdir(sample))
  .filter((name) => name.endsWith('.kcl'))
  .sort()
assert.deepEqual(inputFiles, [
  'ball-bearing.kcl',
  'block.kcl',
  'main.kcl',
  'parameters.kcl',
])
const files = await Promise.all(
  inputFiles.map(async (name) => [
    name,
    await readFile(new URL(name, sample), 'utf8'),
  ])
)
const parameters = Object.fromEntries(files)['parameters.kcl']
const original = 'export boltSpacingX = 5'
const replacement = 'export boltSpacingX = 4.5'
assert.equal(parameters.split(original).length, 2)
const edited = parameters.replace(original, replacement)
const reopenPath = process.env.EDITOR_BEARING_REOPEN
assert(!editCopy || (expectPicker && !reopenPath && inputMethod === 'buffer'))
assert(!checkStandardPicks || (expectPicker && !editCopy && !reopenPath))
const reopenedParameters = reopenPath && (await readFile(reopenPath, 'utf8'))
if (reopenPath) assert.equal(reopenedParameters.trimEnd(), edited.trimEnd())
const seedFiles = files.map(([name, text]) => [
  name,
  name === 'parameters.kcl' && reopenedParameters ? reopenedParameters : text,
])
const now = () => performance.timeOrigin + performance.now()
const project = 'live-pillow-block-bearing'
const seed = new URL('/__bearing_editor_seed__', app)
const editor = new URL(
  '/local/' + encodeURIComponent('/documents/' + project),
  app
)
const wire = []
const sockets = []
const fields = new Map()
const pickers = new Map()
const report = {
  sourceSha256: Object.fromEntries(
    seedFiles.map(([name, text]) => [
      name,
      createHash('sha256').update(text).digest('hex'),
    ])
  ),
  edit: { file: 'parameters.kcl', before: original, after: replacement },
  sockets,
  wire,
  expectPicker,
  inputMethod: editCopy ? 'imported-copy' : reopenPath ? 'reopen' : inputMethod,
  failure: null,
}
const checkpoint = () =>
  writeFile(`${out}/editor.json`, JSON.stringify(report, null, 2) + '\n')

function decodeMessage(payload) {
  if (typeof payload === 'string') return JSON.parse(payload)
  const compressed =
    payload.length >= 4 && payload.readUInt32LE(0) === 0xfd2fb528
  return decode(compressed ? zstdDecompressSync(payload) : payload)
}

function closeMm(actual, expected) {
  assert(
    Math.abs(actual - expected) < 1e-6,
    `Expected ${expected} mm, got ${actual}`
  )
}

function verifyGeometry(scene, rightX) {
  assert.equal(scene.version, 2)
  assert.equal(scene.bodies.length, 51)
  assert.equal(new Set(scene.bodies.map(({ body }) => body)).size, 51)
  const base = scene.bodies.find(
    ({ bounds, nodes }) =>
      bounds[0][0] < -77 &&
      bounds[1][0] > 77 &&
      nodes?.filter(({ op }) => op === 'subtract').length === 8
  )
  assert(base, 'Missing machined cast block with eight cutter sweeps')
  closeMm(base.bounds[0][0], -77.7875)
  closeMm(base.bounds[1][0], 77.7875)
  closeMm(base.bounds[1][2], 12.7)
  const cuts = base.nodes
    .filter(({ op }) => op === 'subtract')
    .map((node) => {
      assert.deepEqual(node.normal, [0, 0, 1])
      const [circle] = node.curves
      assert.deepEqual(circle.slice(0, 2), ['circle', [0, 0]])
      assert.equal(node.curves.length, 1)
      return {
        center: node.origin.slice(0, 2),
        startZ: node.origin[2],
        length: node.length,
        radius: circle[2],
      }
    })
  for (const [radius, z] of [
    [9.525, 7.9375],
    [4.7625, -12.7],
  ]) {
    const group = cuts.filter((cut) => Math.abs(cut.radius - radius) < 1e-6)
    assert.equal(group.length, 4)
    for (const x of [-63.5, rightX]) {
      for (const y of [-38.1, 38.1]) {
        const [hole, ...others] = group.filter(
          ({ center }) =>
            Math.abs(center[0] - x) < 1e-6 && Math.abs(center[1] - y) < 1e-6
        )
        assert(
          hole && !others.length,
          `Missing unique ${radius} mm cutter at ${x}, ${y}`
        )
        closeMm(hole.startZ, z)
        assert(hole.startZ + hole.length > 12.7)
      }
    }
  }
  return { body: base.body, cuts }
}

const witnesses = [
  {
    key: 'right-original-near',
    point: [63.5, -38.1, 12.7],
    blue: [false, true],
  },
  { key: 'right-moved-near', point: [50.8, -38.1, 12.7], blue: [true, false] },
  { key: 'right-original-far', point: [63.5, 38.1, 12.7], blue: [false, true] },
  { key: 'right-moved-far', point: [50.8, 38.1, 12.7], blue: [true, false] },
  { key: 'left-fixed-near', point: [-63.5, -38.1, 12.7], blue: [false, false] },
  { key: 'left-fixed-far', point: [-63.5, 38.1, 12.7], blue: [false, false] },
  { key: 'intact-stock', point: [0, 46, 12.7], blue: [true, true] },
]

function scorePixels(screenshot, projection, phase) {
  const { data, width, height } = PNG.sync.read(screenshot)
  return witnesses.map(({ key, blue }, i) => {
    const [x, y] = projection[i].map(Math.round)
    assert(
      x >= 4 && y >= 4 && x < width - 4 && y < height - 4,
      'Pixel witness outside the frame'
    )
    let blues = 0
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const offset = 4 * ((y + dy) * width + x + dx)
        const [r, g, b] = data.subarray(offset, offset + 3)
        if (b > 105 && b - g > 20 && b - r > 25) blues++
      }
    }
    return {
      key,
      pixel: [x, y],
      bluePixels: blues,
      expectsBlue: blue[phase],
      passes: blue[phase] ? blues >= 35 : blues <= 8,
    }
  })
}

async function attachObservation() {
  if (!window.app?.registry) return false
  const { modelingViewContextsService } = await import(
    '/src/lib/kcl/registry/contract.ts'
  )
  const views = window.app.registry.optional(modelingViewContextsService)
  const main = () =>
    [...(views?.peek()?.values() ?? [])].find(({ executor }) =>
      executor.editor.src.peek()?.endsWith('/main.kcl')
    )
  const runtime = () => main()?.session.resource.peek()
  if (!runtime()?.isConnected()) return false
  let restoreDepthFit = () => {}
  const nextFrame = (renderer) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        stop()
        reject(new Error('No renderer frame after framing'))
      }, 5000)
      const stop = renderer.subscribeFrames(() => {
        clearTimeout(timer)
        stop()
        resolve()
      })
      renderer.invalidateBaseRender()
    })

  window.bearingEvidence = {
    pickedBodies() {
      return runtime()
        .selection.displayed.peek()
        .map(({ reference }) => reference)
    },
    sweepOwner(regionId) {
      const graph = runtime().runtime.state.peek().artifactGraph
      const region = graph.get(regionId)
      const sweep = region?.type === 'path' && graph.get(region.sweepId)
      return sweep?.type === 'sweep' && sweep.pathId === regionId
        ? sweep.id
        : null
    },
    async inspectCopies(source, owners) {
      const { getImportedPatternCopyBinding, getImportedPatternCopySource } =
        await import('/tools/implicit-preview/bearing-reference.mjs')
      const { assertParse } = await import('/src/lang/wasm.ts')
      const execution = runtime().runtime.state.peek()
      const ast = assertParse(source, await main().wasm)
      return {
        matches: owners.flatMap((owner) => {
          const match = getImportedPatternCopySource(owner, execution)
          if (!match) return []
          return [
            { ...match, binding: getImportedPatternCopyBinding(ast, match) },
          ]
        }),
        filenames: execution.filenames,
        patterns: [...execution.artifactGraph.values()].filter(
          ({ type }) => type === 'pattern'
        ),
        calls: Object.values(execution.operations.map)
          .flat()
          .filter(
            (op) =>
              op.type === 'ModuleInstance' ||
              (op.type === 'StdLibCall' &&
                op.name.includes('patternCircular3d'))
          ),
      }
    },
    async cutawayBearing(center) {
      restoreDepthFit()
      const scene = runtime()
      const renderer = scene.sceneInfra.localRenderer
      const controls = scene.sceneInfra.camControls
      await controls.lookAt({
        center: { x: center[0], y: center[1], z: center[2] },
        vantage: { x: center[0], y: center[1], z: 40 },
        up: { x: 0, y: 1, z: 0 },
      })
      // The normal orthographic fitter frames the full depth on every
      // invalidation. Apply the diagnostic cutaway after that fit for both
      // the displayed frame and the ID query.
      const fit = renderer.prepareDepth
      renderer.prepareDepth = () => {
        fit.call(renderer)
        renderer.camera.near = renderer.camera.position.y - 0.0093
        renderer.camera.updateProjectionMatrix()
      }
      restoreDepthFit = () => {
        renderer.prepareDepth = fit
        restoreDepthFit = () => {}
      }
      await nextFrame(renderer)
      return {
        position: renderer.camera.position.toArray(),
        near: renderer.camera.near,
        far: renderer.camera.far,
      }
    },
    async armCopyPick(token, ids) {
      const { IntegerIdPicker } = await import(
        '/src/clientSideScene/localRenderer/IntegerIdPicker.ts'
      )
      const scene = runtime()
      const renderer = scene.sceneInfra.localRenderer
      const isCurrent = () =>
        runtime() === scene &&
        renderer.implicitSelectionToken === token &&
        !scene.runtime.executing.peek() &&
        renderer.isLoadedSceneCurrent()
      if (!isCurrent()) throw new Error('Picker is not current')
      const candidateIds = new Set(ids)
      const targets = []
      const isTarget = (object) =>
        candidateIds.has(object.userData.selectionBodyUuid)
      const drawn = renderer.drawnFaces
      if (!drawn)
        renderer.currentModel.traverse((object) => {
          if (object.isMesh && isTarget(object)) targets.push(object)
        })
      const pane = document.querySelector('[data-testid="stream"]')
      const canvas = renderer.gpu.renderer.domElement
      const picker = new IntegerIdPicker(renderer.gpu.renderer)
      // Restrict targets without discarding depth from other solids.
      picker.setTargets(
        targets,
        drawn ? null : renderer.currentModel,
        undefined,
        undefined,
        drawn ? { drawn, isTarget } : undefined
      )
      window.bearingEvidence.copyPick = new Promise((resolve, reject) => {
        const click = (event) => {
          if (!pane.contains(event.target)) return
          clearTimeout(timer)
          window.removeEventListener('click', click, true)
          event.stopImmediatePropagation()
          const { x, y, width, height } = canvas.getBoundingClientRect()
          renderer.prepareDepth()
          picker
            .pick({
              x: event.clientX - x,
              y: event.clientY - y,
              streamWidth: width,
              streamHeight: height,
              camera: renderer.camera,
            })
            .then((hit) => {
              resolve(
                isCurrent() && !hit?.stale && hit?.target
                  ? hit.target.userData.selectionBodyUuid
                  : null
              )
            }, reject)
            .finally(() => {
              picker.dispose()
              renderer.baseRenderDirty = true
              renderer.scheduleRender()
            })
        }
        const timer = setTimeout(() => {
          window.removeEventListener('click', click, true)
          picker.dispose()
          reject(new Error('No viewport click reached the diagnostic picker'))
        }, 5000)
        window.addEventListener('click', click, true)
      })
    },
    async copyAppearance(source, bodyId, token) {
      const { getImportedPatternCopyBinding, getImportedPatternCopySource } =
        await import('/tools/implicit-preview/bearing-reference.mjs')
      const { getNodePathFromSourceRange } = await import(
        '/src/lang/queryAstNodePathUtils.ts'
      )
      const { addAppearance } = await import(
        '/src/lang/modifyAst/transforms.ts'
      )
      const { assertParse, recast } = await import('/src/lang/wasm.ts')
      const scene = runtime()
      const wasmInstance = await main().wasm
      const execution = scene.runtime.state.peek()
      if (
        scene.sceneInfra.localRenderer.implicitSelectionToken !== token ||
        scene.runtime.executing.peek()
      )
        throw new Error('The selected revision expired')
      const selected = getImportedPatternCopySource(bodyId, execution)
      if (!selected) throw new Error('Ambiguous pattern copy')
      const executedSource = scene.runtime.sources
        .peek()
        ?.files.get(selected.path)
      if (
        !executedSource ||
        new TextDecoder().decode(executedSource) !== source
      )
        throw new Error(
          'The proved dependency no longer matches its executed source'
        )
      const ast = assertParse(source, wasmInstance)
      if (!getImportedPatternCopyBinding(ast, selected))
        throw new Error(
          'The selected pattern does not have a safe local binding'
        )
      const range = [selected.range[0], selected.range[1], 0]
      const codeRef = {
        ...selected.pattern.codeRef,
        range,
        pathToNode: getNodePathFromSourceRange(ast, range),
      }
      const artifact = { ...selected.pattern, codeRef }
      const artifactGraph = new Map(execution.artifactGraph)
      artifactGraph.set(artifact.id, artifact)
      const result = addAppearance({
        ast,
        artifactGraph,
        objects: {
          graphSelections: [
            {
              artifact,
              codeRef,
              engineEntityId: bodyId,
              patternIndex: selected.index,
            },
          ],
          otherSelections: [],
        },
        color: '#00ff00',
        wasmInstance,
      })
      if (result instanceof Error) throw result
      if (
        result.modifiedAst.body.length !== ast.body.length + 1 ||
        JSON.stringify(result.modifiedAst.body.slice(0, -1)) !==
          JSON.stringify(ast.body)
      )
        throw new Error('Appearance codemod changed the existing dependency')
      const statement = result.modifiedAst.body.at(-1)
      const command = recast(
        {
          ...assertParse('0', wasmInstance),
          body: [statement],
        },
        wasmInstance
      )
      if (command instanceof Error) throw command
      return { path: selected.path, command: command.trim() }
    },
    state() {
      const view = main()
      const scene = runtime()
      const field = scene?.runtime.implicitField?.peek()
      const renderer = scene?.sceneInfra.localRenderer
      const camera = renderer?.camera
      return {
        field: field?.kind ?? null,
        token: field?.kind === 'ready' ? field.token : null,
        submitted: renderer?.implicitFieldSubmission ?? null,
        picker: renderer?.implicitSelectionToken ?? null,
        pickerStage: renderer?.implicitSelectionLoad?.stage ?? null,
        pickingEnabled: scene?.selection.pickingEnabled.peek() ?? false,
        revision: scene?.runtime.executionRevision.peek() ?? null,
        generation: scene?.runtime.state.peek().engineSceneGeneration ?? null,
        failed: scene?.runtime.failed.peek() ?? null,
        running: view?.viewExecution.state.peek().running ?? null,
        rendering: scene?.runtime.executing.peek() ?? null,
        camera: camera?.matrixWorld.elements ?? null,
        rect:
          renderer?.gpu?.renderer.domElement.getBoundingClientRect().toJSON() ??
          null,
      }
    },
    async top() {
      restoreDepthFit()
      const scene = runtime()
      const renderer = scene.sceneInfra.localRenderer
      const controls = scene.sceneInfra.camControls
      await controls.lookAt({
        center: { x: 0, y: 0, z: 6.35 },
        vantage: { x: 0, y: 0, z: 440 },
        up: { x: 0, y: 1, z: 0 },
      })
      await controls.zoomToFit({ padding: 0.2 })
      await nextFrame(renderer)
    },
    project(points) {
      const renderer = runtime().sceneInfra.localRenderer
      const { camera } = renderer
      const rect = renderer.gpu.renderer.domElement.getBoundingClientRect()
      return points.map(([x, y, z]) => {
        const p = new camera.position.constructor(
          x / 1000,
          z / 1000,
          -y / 1000
        ).project(camera)
        return [
          rect.left + ((p.x + 1) * rect.width) / 2,
          rect.top + ((1 - p.y) * rect.height) / 2,
        ]
      })
    },
    async workspace() {
      const root = await navigator.storage.getDirectory()
      const documents = await root.getDirectoryHandle('documents')
      const folder = await documents.getDirectoryHandle(
        'live-pillow-block-bearing'
      )
      const sources = {}
      for (const file of [
        'ball-bearing.kcl',
        'block.kcl',
        'main.kcl',
        'parameters.kcl',
      ]) {
        sources[file] = await (
          await (await folder.getFileHandle(file)).getFile()
        ).text()
      }
      return sources
    },
  }
  return true
}

// Use the application's canonical buffer without replacing main's Modeling view.
// ProjectSources observes this normal editor transaction.
async function editProjectDependency({
  source,
  original,
  replacement,
  path,
  token,
}) {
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
  const dependencies = projects
    .listFiles()
    .filter((file) =>
      path ? file.path === path : file.path.endsWith('/parameters.kcl')
    )
  if (dependencies.length !== 1)
    throw new Error('Expected one matching dependency editor document')
  const editor = await loadProjectEditor(
    dependencies[0].path,
    registry.required(editorsService),
    () => projects,
    () => registry.required(fileOperationsService),
    { reuseExisting: true }
  )
  if (editor instanceof Error) throw editor
  if (editor.readOnly.peek() || editor.contents.peek() !== source)
    throw new Error(
      'The dependency editor is read-only or has unexpected contents'
    )
  const from = original ? source.indexOf(original) : source.length
  if (from < 0) throw new Error('The original parameter is missing')
  if (token) {
    const current = window.bearingEvidence.state()
    if (
      current.token !== token ||
      current.picker !== token ||
      current.rendering
    )
      throw new Error('The selected revision expired before the save')
  }
  editor.dispatch({
    changes: { from, to: from + original.length, insert: replacement },
    userEvent: 'input',
  })
  const result = await registry.required(editorSaveService).save(editor)
  if (result instanceof Error) throw result
  return editor.contents.peek()
}

await mkdir(out, { recursive: true })
await writeFile(
  `${out}/input-parameters.kcl`,
  Object.fromEntries(seedFiles)['parameters.kcl']
)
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
    new URL(route.request().url()).origin === app.origin
      ? route.continue()
      : route.abort()
  )
  await context.routeWebSocket(
    (url) => !isEngine(url) && url.host !== app.host,
    (socket) => socket.close()
  )
  await context.route(seed.href, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<title>Local bearing seed</title>',
    })
  )
  page = await context.newPage()
  page.on('websocket', (socket) => {
    const url = new URL(socket.url())
    if (!isEngine(url)) return
    const index = sockets.length
    sockets.push({
      atMs: now(),
      mode: url.searchParams.get('implicit_field'),
      schema: url.searchParams.get('implicit_scene'),
    })
    socket.on('framereceived', ({ payload }) => {
      const atMs = now()
      let message
      try {
        message = decodeMessage(payload)
      } catch {
        return
      }
      if (!message.type?.startsWith('implicit_')) return
      const frame = {
        atMs,
        index,
        type: message.type,
        token: message.execution_token,
        reason: message.reason,
        bytes: message.bytes,
        nativeSolids: message.native_solids,
      }
      wire.push(frame)
      if (frame.type === 'implicit_snapshot_result')
        fields.set(frame.token, { field: message.field, frame })
      if (frame.type === 'implicit_selection_glb_result')
        pickers.set(frame.token, { glb: message.glb, frame })
    })
  })
  await page.goto(seed.href)
  await page.evaluate(
    async ({ project, files }) => {
      const root = await navigator.storage.getDirectory()
      const documents = await root.getDirectoryHandle('documents', {
        create: true,
      })
      const folder = await documents.getDirectoryHandle(project, {
        create: true,
      })
      async function write(dir, name, text) {
        const stream = await (
          await dir.getFileHandle(name, { create: true })
        ).createWritable()
        await stream.write(text)
        await stream.close()
      }
      for (const [name, text] of files) await write(folder, name, text)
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
    { project, files: seedFiles }
  )

  const started = now()
  report.startedAtMs = started
  await page.goto(editor.href, { waitUntil: 'domcontentloaded', timeout })
  await page.bringToFront()
  await expect
    .poll(() => page.evaluate(attachObservation), { timeout })
    .toBe(true)
  const state = () => page.evaluate(() => window.bearingEvidence.state())
  const capture = async (
    phase,
    priorToken,
    start,
    label = phase ? 'edited' : 'initial'
  ) => {
    await expect
      .poll(
        async () => {
          if (
            sockets.some(({ mode, schema }) => mode !== '1' || schema !== '2')
          )
            throw new Error('The editor opened a native fallback socket')
          const current = await state()
          const currentPacket = fields.get(current.token)
          return Boolean(
            current.token &&
              current.token !== priorToken &&
              current.submitted?.token === current.token &&
              !current.failed &&
              currentPacket
          )
        },
        { timeout: phase ? Math.min(timeout, 35000) : timeout }
      )
      .toBe(true)
    const current = await state()
    const response = fields.get(current.token)
    assert.equal(response.frame.nativeSolids, 0)
    const parsed = JSON.parse(response.field)
    const geometry = verifyGeometry(parsed, phase ? 50.8 : 63.5)
    await writeFile(`${out}/${label}.field.json`, response.field)
    const observed = now()
    await page.screenshot({ path: `${out}/${label}-visible.png` })
    const visibleReceipt = now()
    let pickerObservedMs = null
    if (expectPicker) {
      await expect
        .poll(
          async () => {
            const selector = wire.find(
              ({ type, token }) =>
                type === 'implicit_selection_glb_error' &&
                token === current.token
            )
            if (selector)
              throw new Error(`Bearing selector refused ${selector.reason}`)
            const currentState = await state()
            return (
              currentState.picker === current.token &&
              currentState.pickingEnabled &&
              pickers.has(current.token)
            )
          },
          { timeout }
        )
        .toBe(true)
      const picker = pickers.get(current.token)
      assert.equal(picker.frame.nativeSolids, 0)
      const bytes = Buffer.from(picker.glb, 'base64')
      assert.equal(bytes.length, picker.frame.bytes)
      assert.equal(bytes.toString('ascii', 0, 4), 'glTF')
      const document = JSON.parse(
        bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12))
      )
      const owners =
        document.extensions.KITTYCAD_boundary_representation.solids.map(
          ({ extras }) => extras.KITTYCAD.uuid
        )
      assert.equal(owners.length, 51)
      assert.deepEqual(
        new Set(owners),
        new Set(parsed.bodies.map(({ body }) => body))
      )
      await writeFile(`${out}/${label}.selection.glb`, bytes)
      pickerObservedMs = now() - start
    }
    await page.evaluate(() => window.bearingEvidence.top())
    let scores
    let shot
    try {
      await expect
        .poll(
          async () => {
            const projected = await page.evaluate(
              (points) => window.bearingEvidence.project(points),
              witnesses.map(({ point }) => point)
            )
            shot = await page.screenshot({ timeout: 5000 })
            scores = scorePixels(shot, projected, phase)
            return scores.every(({ passes }) => passes)
          },
          { timeout: 8000, intervals: [100, 250, 500] }
        )
        .toBe(true)
    } finally {
      if (shot) await writeFile(`${out}/${label}-top.png`, shot)
      if (scores)
        await writeFile(
          `${out}/${label}-top-witnesses.json`,
          JSON.stringify(scores, null, 2) + '\n'
        )
    }
    return {
      state: current,
      field: response.frame,
      observedSubmissionMs: observed - start,
      snapshotReplyMs: response.frame.atMs - start,
      firstSavedFrameReceiptMs: visibleReceipt - start,
      pickerObservedMs,
      geometry,
      topPixels: scores,
    }
  }

  if (reopenPath) report.reopened = await capture(1, null, started)
  else report.initial = await capture(0, null, started)
  await checkpoint()
  console.log(
    reopenPath
      ? 'Verified reopened field and changed bolt holes'
      : 'Verified original field and bolt holes'
  )
  if (!editCopy) {
    const { rect, camera } = await state()
    const point = {
      x: rect.x + rect.width * 0.52,
      y: rect.y + rect.height * 0.58,
    }
    assert(
      await page.evaluate(
        ({ x, y }) =>
          Boolean(
            document.elementFromPoint(x, y)?.closest('[data-testid="stream"]')
          ),
        point
      ),
      'Orbit position covered by editor UI'
    )
    await page.mouse.move(point.x, point.y)
    await page.mouse.down({ button: 'right' })
    await page.mouse.move(point.x + 95, point.y - 72, { steps: 12 })
    await page.mouse.up({ button: 'right' })
    let orbit
    await expect
      .poll(
        async () => {
          orbit = (await state()).camera
          return orbit?.some((v, i) => i < 12 && Math.abs(v - camera[i]) > 0.05)
        },
        { timeout: 5000 }
      )
      .toBe(true)
    await page.screenshot({ path: `${out}/orbit.png` })
    report.orbit = { drag: 'right', before: camera, after: orbit }
    await checkpoint()
  }

  if (editCopy) {
    const filename = 'ball-bearing.kcl'
    const source = Object.fromEntries(files)[filename]
    const beforeToken = report.initial.state.token
    const before = JSON.parse(fields.get(beforeToken).field)
    const inspect = async (field, text) =>
      page.evaluate(
        ({ owners, text }) =>
          window.bearingEvidence.inspectCopies(text, owners),
        { owners: field.bodies.map(({ body }) => body), text }
      )
    const proof = await inspect(before, source)
    await writeFile(
      `${out}/copy-source-before.json`,
      JSON.stringify(proof, null, 2) + '\n'
    )
    assert.equal(proof.matches.length, 45)
    assert.equal(
      new Set(proof.matches.map(({ pattern }) => pattern.id)).size,
      3
    )
    assert.equal(proof.matches.filter(({ binding }) => binding).length, 30)
    const candidate = proof.matches.find(
      ({ binding, index }) => binding === 'balls' && index === 1
    )
    assert(candidate)
    const bounds = before.bodies.find(
      ({ body }) => body === candidate.bodyId
    ).bounds
    const center = bounds[0].map((min, i) => (min + bounds[1][i]) / 2)
    const pick = async (token, sourceProof, label, inside) => {
      let clipCamera = null
      if (inside)
        clipCamera = await page.evaluate(
          (center) => window.bearingEvidence.cutawayBearing(center),
          center
        )
      else await page.evaluate(() => window.bearingEvidence.top())
      const [[x, y]] = await page.evaluate(
        (center) => window.bearingEvidence.project([center]),
        center
      )
      await page.evaluate(
        ({ token, ids }) => window.bearingEvidence.armCopyPick(token, ids),
        {
          token,
          ids: sourceProof.matches
            .filter(({ binding }) => binding)
            .map(({ bodyId }) => bodyId),
        }
      )
      await page.mouse.click(x, y)
      const bodyId = await page.evaluate(() => window.bearingEvidence.copyPick)
      const hit = sourceProof.matches.find((match) => match.bodyId === bodyId)
      await page.screenshot({ path: `${out}/copy-${label}.png` })
      return { ...hit, at: [x, y], token, bodyId, clipCamera }
    }
    const occluded = await pick(beforeToken, proof, 'occluded', false)
    assert.equal(
      occluded.bodyId,
      null,
      'The upper race must occlude the bearing ball'
    )
    const selected = await pick(beforeToken, proof, 'before', true)
    report.importedCopy = { selected, occluded }
    await checkpoint()
    assert.equal(selected.bodyId, candidate.bodyId)
    const edit = await page.evaluate(
      ({ source, selected }) =>
        window.bearingEvidence.copyAppearance(
          source,
          selected.bodyId,
          selected.token
        ),
      { source, selected }
    )
    assert.equal(edit.path, selected.path)
    assert.equal(edit.command, `appearance(balls[1], color = "#00ff00")`)
    const appended = `\n${edit.command}\n`
    const editStarted = now()
    const updated = await page.evaluate(editProjectDependency, {
      source,
      original: '',
      replacement: appended,
      path: edit.path,
      token: selected.token,
    })
    assert.equal(updated, source + appended)
    const workspace = await page.evaluate(() =>
      window.bearingEvidence.workspace()
    )
    for (const [name, text] of files) {
      assert.equal(workspace[name], name === filename ? updated : text)
    }
    report.edit = { file: filename, appended }
    await writeFile(`${out}/edited-${filename}`, updated)
    report.edited = await capture(0, beforeToken, editStarted, 'copy-edited')
    const after = JSON.parse(fields.get(report.edited.state.token).field)
    await assert.rejects(
      page.evaluate(
        ({ source, selected }) =>
          window.bearingEvidence.copyAppearance(
            source,
            selected.bodyId,
            selected.token
          ),
        { source, selected }
      ),
      /The selected revision expired/
    )
    report.importedCopy.staleRejected = true
    const replay = await inspect(after, updated)
    await writeFile(
      `${out}/copy-source-after.json`,
      JSON.stringify(replay, null, 2) + '\n'
    )
    assert.equal(replay.matches.length, 45)
    assert.equal(replay.matches.filter(({ binding }) => binding).length, 30)
    const reselected = await pick(
      report.edited.state.token,
      replay,
      'after',
      true
    )
    assert.equal(reselected.binding, selected.binding)
    assert.equal(reselected.index, selected.index)
    const lime = after.bodies.filter(({ material }) =>
      material?.baseColor.every(
        (v, i) => Math.abs(v - (i === 1 ? 1 : 0)) < 1e-7
      )
    )
    assert.deepEqual(
      lime.map(({ body }) => body),
      [reselected.bodyId]
    )
    const materialSummary = (field, ignore, properties) =>
      field.bodies
        .filter(({ body }) => body !== ignore)
        .map((body) => JSON.stringify(properties.map((key) => body[key])))
        .sort()
    assert.deepEqual(
      materialSummary(before, null, ['bounds']),
      materialSummary(after, null, ['bounds'])
    )
    assert.deepEqual(
      materialSummary(before, selected.bodyId, ['material', 'bounds']),
      materialSummary(after, reselected.bodyId, ['material', 'bounds'])
    )
    report.importedCopy.reselected = reselected
    report.importedCopy.material = lime[0].material
    assert.equal(
      sockets.length,
      1,
      'Both bearing revisions must use the same session'
    )
  } else if (!reopenPath) {
    const beforeToken = (await state()).token
    const file = (name) => page.getByRole('treeitem', { name, exact: true })
    let editStarted
    if (inputMethod === 'tab') {
      await file('parameters.kcl').click()
      const content = page
        .locator('.cm-content[data-language="kcl"]')
        .filter({ hasText: original })
        .first()
      const codePane = page.getByTestId('code-pane-button')
      if ((await codePane.getAttribute('aria-expanded')) !== 'true')
        await codePane.click()
      await content.click({ timeout: 10000 })
      editStarted = now()
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.insertText(edited)
      await expect(
        page
          .locator('.cm-content[data-language="kcl"]')
          .filter({ hasText: replacement })
          .first()
      ).toBeVisible({ timeout: 15000 })
    } else {
      editStarted = now()
      const result = await page.evaluate(editProjectDependency, {
        source: parameters,
        original,
        replacement,
      })
      assert.equal(result, edited)
    }
    report.sourceEditedAtMs = now()
    await expect
      .poll(
        async () =>
          (await page.evaluate(() => window.bearingEvidence.workspace()))[
            'parameters.kcl'
          ],
        { timeout: 15000 }
      )
      .toContain(replacement)
    const workspace = await page.evaluate(() =>
      window.bearingEvidence.workspace()
    )
    for (const [name, text] of files) {
      if (name !== 'parameters.kcl') assert.equal(workspace[name], text)
      else assert.equal(workspace[name].trimEnd(), edited.trimEnd())
    }
    await writeFile(`${out}/edited-parameters.kcl`, workspace['parameters.kcl'])
    await checkpoint()
    if (inputMethod === 'tab') {
      await file('main.kcl').click()
      await expect
        .poll(() => page.evaluate(attachObservation), { timeout })
        .toBe(true)
    }
    report.edited = await capture(1, beforeToken, editStarted)
    if (checkStandardPicks) {
      const field = JSON.parse(fields.get(report.edited.state.token).field)
      const upper = field.bodies.filter(({ material }) =>
        material?.baseColor.every((value) => value < 0.1)
      )
      assert.equal(
        upper.length,
        1,
        'The upper race has a distinct dark material'
      )
      const expectedRace = await page.evaluate(
        (bodyId) => window.bearingEvidence.sweepOwner(bodyId),
        upper[0].body
      )
      assert(expectedRace, 'Verify the reciprocal region and sweep artifact')
      await page.getByTestId('selection-filter-status').click()
      await page.getByRole('button', { name: 'Bodies', exact: true }).click()
      const points = [
        {
          name: 'housing',
          world: [45, 0, 12.7],
          expected: report.edited.geometry.body,
        },
        { name: 'upper-race', world: [0, 27, 12.7], expected: expectedRace },
        { name: 'empty-bore', world: [0, 0, 12.7], expected: null },
      ]
      const pixels = await page.evaluate(
        (world) => window.bearingEvidence.project(world),
        points.map(({ world }) => world)
      )
      report.standardPicks = []
      for (const [i, [x, y]] of pixels.entries()) {
        const point = points[i]
        const references = point.expected
          ? [{ type: 'solid3d', solid3d_id: point.expected }]
          : []
        await page.mouse.click(x, y)
        await expect
          .poll(
            () => page.evaluate(() => window.bearingEvidence.pickedBodies()),
            { timeout: 20000 }
          )
          .toEqual(references)
        await page.screenshot({ path: `${out}/pick-${point.name}.png` })
        report.standardPicks.push({ ...point, at: [x, y], references })
        await checkpoint()
      }
    }
  }
  assert(
    sockets.length >= 1 &&
      sockets.every(({ mode, schema }) => mode === '1' && schema === '2'),
    'Unexpected native fallback'
  )
  assert(
    wire
      .filter(({ type }) => type === 'implicit_snapshot_result')
      .every(({ nativeSolids }) => nativeSolids === 0)
  )
  console.log(
    editCopy
      ? 'Verified single imported-copy edit and re-selection'
      : 'Verified edited field, moved bolt holes and real orbit'
  )
} catch (error) {
  report.failure = { name: error.name, message: error.message }
  if (page && !page.isClosed()) {
    report.failureState = await page
      .evaluate(() => window.bearingEvidence?.state())
      .catch(() => null)
    await page
      .screenshot({ path: `${out}/failure.png`, timeout: 2000 })
      .catch(() => {})
  }
  throw error
} finally {
  await browser.close()
  await checkpoint()
}
