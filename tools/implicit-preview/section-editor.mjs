// Exercise the section control in the regular ZDS editor with a live local Engine.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { zstdDecompressSync } from 'node:zlib'
import { decode } from '@msgpack/msgpack'
import { chromium, expect } from '@playwright/test'
import { PNG } from 'pngjs'

const [out, fixture] = process.argv.slice(2)
assert(
  out && ['plate', 'bearing'].includes(fixture),
  'Usage: section-editor.mjs OUTPUT plate|bearing'
)
const bearing = fixture === 'bearing'
const app = new URL(process.env.ZDS_URL ?? 'http://127.0.0.1:15248')
const engine = new URL(
  process.env.EDITOR_ENGINE_WS ?? 'ws://127.0.0.1:18148/ws/modeling/commands'
)
const fieldOnly = process.env.SECTION_FIELD_ONLY === '1'
const timingReplay = bearing && process.env.SECTION_TIMING_REPLAY === '1'
const disableGpuVsync = process.env.SECTION_DISABLE_GPU_VSYNC === '1'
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
const read = (path) => readFile(new URL(path, import.meta.url), 'utf8')
const files = bearing
  ? Object.fromEntries(
      await Promise.all(
        ['main.kcl', 'parameters.kcl', 'block.kcl', 'ball-bearing.kcl'].map(
          async (name) => [
            name,
            await read(`../../public/kcl-samples/pillow-block-bearing/${name}`),
          ]
        )
      )
    )
  : {
      'main.kcl': await read(
        '../../../engine/assets/tests/api/kcl/implicit/04-through-hole.kcl'
      ),
    }

await mkdir(out)
const report = {
  fixture,
  fieldOnly,
  timingReplay,
  disableGpuVsync,
  sockets: [],
  wire: [],
  samples: {},
  pixels: {},
  errors: [],
}
const checkpoint = () =>
  writeFile(`${out}/report.json`, JSON.stringify(report, null, 2) + '\n')
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN,
  headless: false,
  args: [
    '--enable-unsafe-webgpu',
    '--ignore-gpu-blocklist',
    ...(disableGpuVsync ? ['--disable-gpu-vsync'] : []),
  ],
})
let page
try {
  const context = await browser.newContext({
    viewport: { width: 1300, height: 900 },
    serviceWorkers: 'block',
  })
  const seed = new URL('/__section_seed__', app)
  const project = `section-${fixture}`
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === app.origin
      ? route.continue()
      : route.abort()
  )
  await context.route(seed.href, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<title>Section project seed</title>',
    })
  )
  await context.routeWebSocket(
    (url) => !isEngine(url) && url.host !== app.host,
    (socket) => socket.close()
  )
  page = await context.newPage()
  page.on('pageerror', (error) => report.errors.push(error.message))
  page.on('console', (message) => {
    if (/wgsl|shader module|render pipeline|device lost/i.test(message.text()))
      report.errors.push(message.text())
  })
  page.on('websocket', (socket) => {
    const url = new URL(socket.url())
    if (!isEngine(url)) return
    report.sockets.push(url.searchParams.get('implicit_field'))
    for (const direction of ['framesent', 'framereceived']) {
      socket.on(direction, ({ payload }) => {
        try {
          const data =
            typeof payload === 'string'
              ? JSON.parse(payload)
              : decode(
                  payload.readUInt32LE(0) === 0xfd2fb528
                    ? zstdDecompressSync(payload)
                    : payload
                )
          report.wire.push({
            direction,
            type: data.type,
            command: data.cmd?.type,
            token: data.execution_token,
            nativeSolids: data.native_solids,
          })
        } catch {
          report.wire.push({ direction, type: 'undecoded' })
        }
      })
    }
  })

  await page.goto(seed.href)
  await page.evaluate(
    async ({ project, files }) => {
      const root = await navigator.storage.getDirectory()
      const docs = await root.getDirectoryHandle('documents', { create: true })
      const dir = await docs.getDirectoryHandle(project, { create: true })
      async function write(parent, name, contents) {
        const file = await (
          await parent.getFileHandle(name, { create: true })
        ).createWritable()
        await file.write(contents)
        await file.close()
      }
      for (const [name, contents] of Object.entries(files))
        await write(dir, name, contents)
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
    { project, files }
  )
  const editor = new URL(
    '/local/' + encodeURIComponent('/documents/' + project),
    app
  )
  editor.searchParams.set('implicitSection', '1')
  await page.goto(editor.href, { waitUntil: 'domcontentloaded' })
  await page.bringToFront()
  await expect
    .poll(
      () =>
        page
          .evaluate(async () => {
            const registry = window.app?.registry
            if (!registry) return false
            const { modelingViewContextsService } = await import(
              '/src/lib/kcl/registry/contract.ts'
            )
            const view = [
              ...(registry
                .optional(modelingViewContextsService)
                ?.peek()
                ?.values() ?? []),
            ].find(({ executor }) =>
              executor.editor.src.peek()?.endsWith('/main.kcl')
            )
            const runtime = view?.session.resource.peek()
            const renderer = runtime?.sceneInfra.localRenderer
            if (!runtime?.isConnected() || !renderer?.gpu?.device) return false
            const controls = runtime.sceneInfra.camControls
            const point = ([x, y, z]) => ({ x, y, z })
            const paint = (action) =>
              new Promise((resolve) => {
                const stop = renderer.subscribeFrames(() => {
                  stop()
                  resolve(performance.now())
                })
                action()
              })
            window.sectionEvidence = {
              view,
              runtime,
              renderer,
              controls,
              paint,
              async look(vantage, up, center = [0, 0, 6.35], fit = true) {
                await controls.lookAt({
                  center: point(center),
                  vantage: point(vantage),
                  up: point(up),
                })
                if (fit) await controls.zoomToFit({ padding: 0.25 })
                await paint(() => renderer.invalidateBaseRender())
              },
              project(points) {
                const { camera } = renderer
                const rect =
                  renderer.gpu.renderer.domElement.getBoundingClientRect()
                return points.map(([x, y, z]) => {
                  const p = new camera.position.constructor(
                    x / 1000,
                    z / 1000,
                    -y / 1000
                  ).project(camera)
                  return [
                    Math.round(rect.left + ((p.x + 1) * rect.width) / 2),
                    Math.round(rect.top + ((1 - p.y) * rect.height) / 2),
                  ]
                })
              },
              state() {
                const field = runtime.runtime.implicitField.peek()
                return {
                  token: field?.token ?? null,
                  submitted: renderer.implicitFieldSubmission?.token ?? null,
                  picker: renderer.implicitSelectionToken,
                  revision: runtime.runtime.executionRevision.peek(),
                  bodies: field?.field?.bodies.length,
                  pickView: !!renderer.getPickView(),
                  displayed: runtime.selection.displayed
                    .peek()
                    .map(({ reference }) => reference),
                  fieldVisible: renderer.implicitModel?.root.visible,
                  glbVisible: renderer.drawnModel?.visible ?? null,
                  plane: renderer.sectionControl?.plane.value.toArray(),
                  adapter: Object.fromEntries(
                    [
                      'vendor',
                      'architecture',
                      'device',
                      'description',
                      'isFallbackAdapter',
                    ].map((key) => [
                      key,
                      renderer.gpu.device.adapterInfo?.[key],
                    ])
                  ),
                  projection: renderer.camera.type,
                  size: [
                    renderer.gpu.renderer.domElement.width,
                    renderer.gpu.renderer.domElement.height,
                  ],
                }
              },
            }
            return true
          })
          .catch((error) => {
            if (error.message.includes('Execution context was destroyed'))
              return false
            throw error
          }),
      { timeout: 45000 }
    )
    .toBe(true)

  const state = () => page.evaluate(() => window.sectionEvidence.state())
  const settled = (previous = null) =>
    expect
      .poll(
        async () => {
          const s = await state()
          return (
            s.token &&
            s.token !== previous &&
            s.token === s.submitted &&
            (fieldOnly ? !s.picker : s.picker === s.token) &&
            s.bodies === (bearing ? 51 : 1)
          )
        },
        { timeout: 120000 }
      )
      .toBe(true)
  await settled()
  console.log('Loaded', fixture, 'in live ZDS')
  const look = (vantage, up = [0, 0, 1], center, fit = true) =>
    page.evaluate(
      (args) => window.sectionEvidence.look(...args),
      [vantage, up, center, fit]
    )
  const top = () => look([0, 0, 440], [0, 1, 0])
  await top()

  const toggle = page.getByRole('checkbox', { name: 'Section view' })
  const slider = page.getByRole('slider', { name: 'Section height (mm)' })
  const flip = page.getByRole('button', { name: 'Flip', exact: true })
  const reset = page.getByRole('button', { name: 'Reset', exact: true })
  await expect(toggle).not.toBeChecked()
  await expect(slider).toBeDisabled()
  const setHeight = (mm) =>
    slider.evaluate(
      (input, value) => {
        input.value = value ?? input.min
        input.dispatchEvent(new Event('input', { bubbles: true }))
      },
      mm === null ? null : String(mm)
    )
  const shot = async (name, witnesses = {}) => {
    await page.evaluate(async () => {
      const { paint, renderer } = window.sectionEvidence
      await paint(() => renderer.invalidateBaseRender())
      await renderer.gpu.device.queue.onSubmittedWorkDone()
    })
    const points = Object.values(witnesses)
    const projected = await page.evaluate(
      (points) => window.sectionEvidence.project(points),
      points
    )
    const buffer = await page.screenshot({
      path: `${out}/${name}.png`,
      timeout: 20000,
    })
    const { data, width, height } = PNG.sync.read(buffer)
    const values = Object.keys(witnesses).map((key, i) => {
      const [x, y] = projected[i]
      assert(x > 2 && x < width - 2 && y > 2 && y < height - 2, key)
      const sums = [0, 0, 0]
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++)
          sums.forEach((_, c) => {
            sums[c] += data[4 * ((y + dy) * width + x + dx) + c]
          })
      return [key, sums.map((total) => Math.round(total / 25))]
    })
    console.log(`Captured ${name}`)
    return (report.pixels[name] = Object.fromEntries(values))
  }

  const witnesses = bearing
    ? {
        housing: [0, 46, 6.35],
        center: [0, 0, 6.35],
        bolt: [63.5, -38.1, 6.35],
        ring: [32.3, 0, 6.35],
        background: [0, 54, 6.35],
        ...Object.fromEntries(
          Array.from({ length: 16 }, (_, i) => {
            const angle = (i * Math.PI) / 8
            return [
              `ball${i}`,
              [27.543125 * Math.cos(angle), 27.543125 * Math.sin(angle), 6.35],
            ]
          })
        ),
      }
    : {
        stock: [0, 0, 6.35],
        bore: [-36, -22.5, 6.35],
        background: [0, 29, 6.35],
      }
  const colorDistance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]))
  const noPlaneRequests = (start) =>
    report.wire
      .slice(start)
      .filter(
        ({ direction, type }) =>
          direction === 'framesent' && !['ping', 'pong'].includes(type)
      )
  if (!timingReplay) {
    const initial = await shot('01-off-top', witnesses)
    report.off = await state()
    assert.equal(report.off.pickView, !fieldOnly)
    const wireStart = report.wire.length
    await toggle.check()
    const cut = await shot('02-mid-cut-top', witnesses)
    report.section = await state()
    assert.equal(report.section.pickView, false)
    assert.equal(report.section.fieldVisible, true)
    if (!fieldOnly) assert.equal(report.section.glbVisible, false)
    assert.deepEqual(report.section.plane, [0, 1, 0, 0.00635])

    assert(
      colorDistance(cut[bearing ? 'housing' : 'stock'], cut.background) > 30
    )
    assert(colorDistance(cut[bearing ? 'center' : 'bore'], cut.background) < 5)
    if (bearing) {
      assert(colorDistance(cut.bolt, cut.background) < 5)
      assert(colorDistance(cut.housing, cut.ring) > 50)
      for (let i = 0; i < 16; i++) {
        assert(
          colorDistance(cut[`ball${i}`], initial[`ball${i}`]) > 35,
          `Ball ${i} should be exposed by the cut`
        )
        assert(colorDistance(cut[`ball${i}`], cut.background) > 25)
      }
    }
    await slider.focus()
    await page.keyboard.press('Home')
    const low = await shot('03-below-stock', witnesses)
    for (const rgb of Object.values(low))
      assert(colorDistance(rgb, low.background) < 5)
    await page.keyboard.press('End')
    const high = await shot('04-above-stock', witnesses)

    assert(
      colorDistance(high[bearing ? 'housing' : 'stock'], high.background) > 30
    )

    const track = await slider.boundingBox()
    const middle = track.y + track.height / 2
    await page.mouse.move(track.x + track.width - 8, middle)
    await page.mouse.down()
    await page.mouse.move(track.x + track.width * 0.45, middle, { steps: 6 })
    await page.mouse.up()
    assert(
      Number(await slider.inputValue()) <
        Number(await slider.getAttribute('max')) - 2
    )
    await setHeight(6.35)
    await look([160, -200, 280])
    await shot('05-oblique')
    const beforeOrbit = await page.evaluate(() =>
      window.sectionEvidence.renderer.camera.matrixWorld.toArray()
    )
    const [[x, y]] = await page.evaluate(() =>
      window.sectionEvidence.project([[0, 0, 6.35]])
    )
    await page.mouse.move(x, y)
    await page.mouse.down({ button: 'right' })
    await page.mouse.move(x + 65, y - 35, { steps: 6 })
    await page.mouse.up({ button: 'right' })
    assert.notDeepEqual(
      await page.evaluate(() =>
        window.sectionEvidence.renderer.camera.matrixWorld.toArray()
      ),
      beforeOrbit
    )
    await shot('06-orbited')
    assert.deepEqual((await state()).plane, report.section.plane)
    await look([0, -430, 6.35])
    const side = await shot('07-parallel-rays', {
      retained: [15, 0, 2],
      clipped: [15, 0, 10],
      background: [15, 0, 22],
    })
    assert(colorDistance(side.retained, side.background) > 30)
    assert(colorDistance(side.clipped, side.background) < 5)
    await flip.click()
    await look([160, -200, -250])
    await shot('08-flipped-from-below')
    await flip.click()
    await toggle.uncheck()
    await top()
    const restored = await shot('09-restored-top', witnesses)
    assert.deepEqual(restored, initial)
    assert.equal((await state()).pickView, !fieldOnly)
    const afterDrag = await state()
    assert.equal(afterDrag.token, report.off.token)
    assert.equal(afterDrag.revision, report.off.revision)

    report.interaction = {
      fromWireEntry: wireStart,
      toWireEntry: report.wire.length,
      before: { token: report.off.token, revision: report.off.revision },
      after: { token: afterDrag.token, revision: afterDrag.revision },
      outgoing: noPlaneRequests(wireStart),
    }
    assert.deepEqual(report.interaction.outgoing, [])
    await checkpoint()
    if (!fieldOnly && bearing) {
      await page.getByTestId('selection-filter-status').click()
      await page.getByRole('button', { name: 'Bodies', exact: true }).click()
      const [[x, y]] = await page.evaluate(() =>
        window.sectionEvidence.project([[45, 0, 12.7]])
      )
      await toggle.check()
      await page.mouse.click(x, y)
      await shot('09a-pick-blocked')
      assert.deepEqual((await state()).displayed, [])
      await reset.click()
      await page.mouse.click(x, y)
      await expect
        .poll(async () => (await state()).displayed.map(({ type }) => type))
        .toEqual(['solid3d'])
      await shot('09b-pick-restored')
      await page.keyboard.press('Escape')
    }

    await page.evaluate(() =>
      window.sectionEvidence.controls.setCameraProjection('perspective')
    )
    await toggle.check()
    await look([130, 115, 270])
    await shot('10-perspective')
    assert.equal((await state()).projection, 'PerspectiveCamera')
    if (!bearing) {
      // Eye above the cut but inside the original solid, looking at the cap.
      await look([0, 0, 11], [0, 1, 0], [0, 0, 4], false)
      await shot('11-inside-original-stock')
      // Eye inside retained material, looking toward the plane's back side.
      await look([0, 0, 3], [0, 1, 0], [0, 0, 11], false)
      await shot('12-inside-retained-stock')
      await look([130, 115, 270])
    }
    await page.evaluate(() =>
      window.sectionEvidence.controls.setCameraProjection('orthographic')
    )
    await top()
  }

  if (timingReplay) {
    await toggle.check()
    await setHeight(12.7)
    const coplanar = await shot('00-coplanar-housing', {
      housing: [0, 46, 12.7],
      bolt: [63.5, -38.1, 12.7],
      background: [0, 54, 12.7],
    })
    assert(colorDistance(coplanar.housing, coplanar.background) > 30)
    assert(colorDistance(coplanar.bolt, coplanar.background) < 5)

    await setHeight(6.35)
    await look([0, -430, 6.351])
    const grazing = await shot('00-grazing', {
      retained: [15, 0, 2],
      clipped: [15, 0, 10],
      background: [15, 0, 22],
    })
    assert(colorDistance(grazing.retained, grazing.background) > 30)
    assert(colorDistance(grazing.clipped, grazing.background) < 5)
    await reset.click()
    await top()
  }

  if (bearing) {
    const benchmarkStart = report.wire.length
    // Paired paths under normal browser pacing, with one warm-up per case.
    for (const [mode, enabled] of [
      ['off', false],
      ['on', true],
      ['on-repeat', true],
      ['off-repeat', false],
    ]) {
      await toggle.setChecked(enabled)
      await setHeight(6.35)
      report.samples[mode] = await page.evaluate(async (enabled) => {
        const { renderer, paint, controls } = window.sectionEvidence
        const input = renderer.container.querySelector('input[type=range]')
        async function run(kind, count) {
          const frameMs = []
          const cpuMs = []
          const render = renderer.render
          renderer.render = function (...args) {
            const start = performance.now()
            try {
              return render.apply(this, args)
            } finally {
              cpuMs.push(performance.now() - start)
            }
          }
          try {
            let last = performance.now()
            for (let i = 0; i < count; i++) {
              const phase = (2 * Math.PI * i) / count
              const at = await paint(() => {
                if (kind === 'orbit') {
                  void controls.lookAt({
                    center: { x: 0, y: 0, z: 6.35 },
                    vantage: {
                      x: 190 * Math.sin(phase),
                      y: -190 * Math.cos(phase),
                      z: 250,
                    },
                    up: { x: 0, y: 0, z: 1 },
                  })
                } else if (enabled) {
                  input.value = String(6.35 + 3 * Math.sin(phase))
                  input.dispatchEvent(new Event('input', { bubbles: true }))
                } else {
                  renderer.baseRenderDirty = true
                  renderer.scheduleRender()
                }
              })
              frameMs.push(at - last)
              last = at
            }
            await renderer.gpu.device.queue.onSubmittedWorkDone()
            return { frameMs, cpuMs, drainMs: performance.now() - last }
          } finally {
            renderer.render = render
          }
        }
        await run('orbit', 2)
        const orbit = await run('orbit', 8)
        await run('slider', 2)
        const slider = await run('slider', 8)
        return { orbit, slider }
      }, enabled)
      await checkpoint()
      console.log(`Completed ${mode} orbit and slider timing`)
      await top()
    }
    report.benchmarkOutgoing = noPlaneRequests(benchmarkStart)
    assert.deepEqual(report.benchmarkOutgoing, [])
  }
  await reset.click()
  await toggle.check()
  const beforeEdit = await state()
  report.beforeEdit = beforeEdit
  const editFile = bearing ? 'parameters.kcl' : 'main.kcl'
  await page.evaluate(
    async ({ editFile, bearing }) => {
      const registry = window.app.registry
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
      const projects = registry.required(projectSessionService)
      const file = projects
        .listFiles()
        .find(({ path }) => path.endsWith('/' + editFile))
      const editor = await loadProjectEditor(
        file.path,
        registry.required(editorsService),
        () => projects,
        () => registry.required(fileOperationsService),
        { reuseExisting: true }
      )
      if (editor instanceof Error) throw editor
      const fromText = bearing ? 'export boltSpacingX = 5' : 'length = 12'
      const toText = bearing ? 'export boltSpacingX = 4.5' : 'length = 9'
      const from = editor.contents.peek().indexOf(fromText)
      if (from < 0) throw Error('Edit anchor missing')
      editor.dispatch({
        changes: { from, to: from + fromText.length, insert: toText },
        userEvent: 'input',
      })
      const saved = await registry.required(editorSaveService).save(editor)
      if (saved instanceof Error) throw saved
    },
    { editFile, bearing }
  )
  await settled(beforeEdit.token)
  await top()
  const edited = await shot(
    '13-edited-mid-cut',
    bearing ? { ...witnesses, movedBolt: [50.8, -38.1, 6.35] } : witnesses
  )
  report.edited = await state()
  assert.deepEqual(report.edited.plane, beforeEdit.plane)
  assert.equal(report.edited.fieldVisible, true)
  assert.equal(report.edited.pickView, false)
  if (bearing) {
    assert(colorDistance(edited.bolt, edited.background) > 30)
    assert(colorDistance(edited.movedBolt, edited.background) < 5)
  }
  await reset.click()
  assert.equal((await state()).pickView, !fieldOnly)
  assert.deepEqual(report.sockets, ['1'])
  assert(
    report.wire
      .filter(({ type }) => type === 'implicit_snapshot_result')
      .every(({ nativeSolids }) => nativeSolids === 0)
  )
  assert.deepEqual(report.errors, [])
} catch (error) {
  report.failure = error.stack
  report.url = page?.url()
  await page
    ?.screenshot({ path: `${out}/failure.png`, timeout: 5000 })
    .catch(() => {})
  throw error
} finally {
  await browser.close()
  await checkpoint()
}
