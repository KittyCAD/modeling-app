// Paired gallery opens with two frozen Engine builds. Only the optional axial
// outlines should differ between the builds. Both use the same editor bundle.
import assert from 'node:assert/strict'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { PNG } from 'pngjs'

const [output, off, on, count = '3'] = process.argv.slice(2)
const origin = new URL(process.env.ZDS_URL ?? 'http://127.0.0.1:15494')
assert.equal(origin.hostname, '127.0.0.1')
assert.ok(output && [off, on].every((p) => /^\d{4,5}$/.test(p)) && off !== on)
assert.ok(Number.isInteger(+count) && +count >= 1 && +count <= 12)
const pngs = process.env.PIXELS !== '0'
const unpaced = process.env.UNPACED === '1'
const viewport = { width: 1440, height: 940 }
const src = new URL(
  '../../public/kcl-samples/car-wheel-assembly/',
  import.meta.url
)
const files = await Promise.all(
  (await readdir(src))
    .filter((name) => name.endsWith('.kcl'))
    .map(async (name) => [name, await readFile(new URL(name, src), 'utf8')])
)

function sample(png, x, y) {
  const i =
    (Math.floor(y * png.height) * png.width + Math.floor(x * png.width)) * 4
  return [png.data[i], png.data[i + 1], png.data[i + 2]]
}

const distance = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0)
function pixelWitness(frames, result, { edged, plain }) {
  if (!frames.length) return {}
  const final = PNG.sync.read(edged)
  const hidden = PNG.sync.read(plain)
  const wirePoints = []
  const bodyPoints = []
  const outside = []
  const rect = result.rect
  const background = sample(
    hidden,
    (rect.x + 8) / viewport.width,
    (rect.y + 100) / viewport.height
  )
  for (
    let y = rect.y + rect.height * 0.24;
    y < rect.y + rect.height * 0.66;
    y += 2
  ) {
    for (
      let x = rect.x + rect.width * 0.19;
      x < rect.x + rect.width * 0.81;
      x += 2
    ) {
      const u = x / viewport.width
      const v = y / viewport.height
      const a = sample(final, u, v)
      const b = sample(hidden, u, v)
      if (a.every((c) => c < 110) && distance(a, b) > 150)
        wirePoints.push([u, v, a, b])
      if (distance(b, background) > 135) bodyPoints.push([u, v])
      else outside.push([u, v])
    }
  }
  assert.ok(
    wirePoints.length > 50 && bodyPoints.length > 500 && outside.length > 200
  )
  const renderStart = result.clock + result.firstSubmit
  const edgeStart = result.clock + result.outlineSubmit
  const checks = []
  for (const frame of frames) {
    if (frame.at + 3 < renderStart) continue
    const image = PNG.sync.read(Buffer.from(frame.data, 'base64'))
    const retained =
      bodyPoints.filter(
        ([u, v]) => distance(sample(image, u, v), background) > 95
      ).length / bodyPoints.length
    const spill =
      outside.filter(
        ([u, v]) => distance(sample(image, u, v), background) > 145
      ).length / outside.length
    const evidence =
      frame.at + 3 < edgeStart
        ? null
        : wirePoints.reduce((sum, [u, v, a, b]) => {
            const color = sample(image, u, v)
            return (
              sum + (distance(color, b) - distance(color, a)) / distance(a, b)
            )
          }, 0) / wirePoints.length
    checks.push({ at: frame.at - result.clock, retained, spill, evidence })
  }
  // The first progressive frame can have a slightly coarser silhouette.
  const visible = checks.find((v) => v.retained >= 0.8 && v.spill <= 0.27)
  const edges = checks.find(
    (v) =>
      v.retained >= 0.8 &&
      v.spill <= 0.27 &&
      v.evidence !== null &&
      v.evidence > 0.15
  )
  return {
    visible: visible?.at ?? null,
    outlines: edges?.at ?? null,
    checks,
    wireSamples: wirePoints.length,
  }
}

const browser = await chromium.launch({
  ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {}),
  headless: false,
  args: [
    '--enable-unsafe-webgpu',
    '--ignore-gpu-blocklist',
    ...(unpaced
      ? [
          '--disable-gpu-vsync',
          '--disable-frame-rate-limit',
          '--disable-background-timer-throttling',
          '--disable-renderer-backgrounding',
          '--disable-backgrounding-occluded-windows',
        ]
      : []),
  ],
})
await mkdir(output, { recursive: true })
try {
  for (let pair = 0; pair < +count; pair++) {
    for (const mode of pair % 2 ? ['on', 'off'] : ['off', 'on']) {
      const page = await browser.newPage({ viewport, deviceScaleFactor: 1 })
      const errors = []
      const frames = []
      const label = `${pair + 1}-${mode}`
      page.on('pageerror', (error) => errors.push(error.message))
      const cdp = await page.context().newCDPSession(page)
      try {
        await page.route('**/demo', async (route) => {
          const response = await route.fetch()
          const original = await response.text()
          const body = original.replace(
            /const files=.*\n/,
            () => 'const files=' + JSON.stringify(files) + '\n'
          )
          assert.notEqual(body, original)
          await route.fulfill({ response, body })
        })
        await page.route(/\/@vite\/client(\?|$)/, async (route) => {
          const response = await route.fetch()
          const body = (await response.text()).replace(
            'setupForwardConsoleHandler(transport, forwardConsole);',
            ''
          )
          await route.fulfill({ response, body })
        })
        await page.route(/\/LocalRenderer\.ts(\?|$)/, async (route) => {
          const response = await route.fetch()
          const original = await response.text()
          const marker = 'const rendered = this.render();'
          const body = original.replace(
            marker,
            `const cpuStart=performance.now();
            ${marker}
            const data=window.outlineTiming;
            if (rendered && this.implicitModel) {
              window.outlineRenderer=this;
              const at=performance.now();
              data.firstSubmit??=at;
              if(this.implicitSelectionToken && this.isLoadedSceneCurrent() &&
                this.gpu.edgeRenderer.lines.geometry.instanceCount > 0) data.outlineSubmit??=at;
              if(data.orbit) data.orbit.push({at,cpuMs:at-cpuStart});
            }`
          )
          assert.notEqual(body, original)
          await route.fulfill({ response, body })
        })
        await page.addInitScript(
          ({ port }) => {
            localStorage.setItem('playwright', 'true')
            sessionStorage.setItem('zoo.localGeometryMode', 'implicit')
            const data = (window.outlineTiming = {
              clock: performance.timeOrigin,
              events: [],
              replies: [],
              windows: [],
            })
            navigator.gpu
              ?.requestAdapter()
              .then((adapter) => (data.adapter = adapter?.info.vendor))
            new PerformanceObserver((list) => {
              for (const entry of list.getEntries())
                data.windows.push([entry.startTime, entry.duration])
            }).observe({ type: 'longtask', buffered: true })
            window.WebSocket = class extends WebSocket {
              constructor(url, protocols) {
                const next = new URL(url)
                if (next.pathname === '/ws/modeling/commands') {
                  assertLocal(next)
                  next.port = port
                  data.events.push({
                    port,
                    mode: next.searchParams.get('implicit_field'),
                    t: performance.now(),
                  })
                }
                super(next, protocols)
                if (next.pathname === '/ws/modeling/commands')
                  this.addEventListener('message', ({ data: text }) => {
                    if (typeof text !== 'string') return
                    const type =
                      /^\{"type":"(implicit_snapshot_result|implicit_selection_glb_result)"/.exec(
                        text.slice(0, 96)
                      )?.[1]
                    if (!type) return
                    // Peek at the response footer. Avoid decoding the multi-MB
                    // GLB string ahead of the editor's own message handler.
                    const count = /"native_solids":(\d+)/.exec(
                      text.slice(-8192)
                    )?.[1]
                    data.replies.push({
                      type,
                      received: performance.now(),
                      nativeSolids: count === undefined ? null : Number(count),
                      wireChars: text.length,
                    })
                  })
              }
            }
            function assertLocal(url) {
              if (url.hostname !== '127.0.0.1')
                throw Error('Expected a local Engine')
            }
          },
          { port: mode === 'on' ? on : off }
        )
        if (pngs) {
          cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
            void cdp
              .send('Page.screencastFrameAck', { sessionId })
              .catch(() => {})
            if (metadata.timestamp && frames.length < 400)
              frames.push({ data, at: metadata.timestamp * 1000 })
          })
          await cdp.send('Page.startScreencast', {
            format: 'png',
            maxWidth: 720,
            maxHeight: 470,
            everyNthFrame: 1,
          })
        }
        await page.goto(new URL('/demo', origin).href, { waitUntil: 'commit' })
        await page.waitForURL('**/local/**', { waitUntil: 'commit' })
        await page.waitForFunction(
          () => {
            const r = window.outlineRenderer
            return (
              r?.implicitModel?.progressive === 'complete' &&
              r.isLoadedSceneCurrent() &&
              r.implicitSelectionTiming &&
              window.outlineTiming.outlineSubmit
            )
          },
          undefined,
          { timeout: 85000 }
        )
        const result = await page.evaluate(() => {
          const r = window.outlineRenderer
          const scene = document.querySelector(
            '[data-modeling-viewport]'
          ).playwrightScene
          const rect = r.gpu.renderer.domElement.getBoundingClientRect()
          return {
            ...window.outlineTiming,
            selection: r.implicitSelectionTiming,
            targets: r.targetsByEntityId.size,
            edges: r.gpu.edgeRenderer.lines.geometry.instanceCount,
            bodies: r.implicitModel.root.children.length,
            adapter: window.outlineTiming.adapter,
            camera: scene.snapshotCamera(),
            rect: rect.toJSON(),
            focus: [document.visibilityState, document.hasFocus()],
          }
        })
        assert.equal(result.bodies, 51)
        assert.equal(result.targets, 718)
        assert.equal(result.edges, mode === 'on' ? 29039 : 26614)
        assert.deepEqual(
          result.replies.map((x) => x.nativeSolids),
          [0, 0]
        )
        assert.deepEqual(
          result.events.map((x) => x.mode),
          ['1']
        )
        if (pngs) await cdp.send('Page.stopScreencast')
        const edged = await page.screenshot()
        let pixels
        if (pngs) {
          await page.evaluate(() => {
            const r = window.outlineRenderer
            r.gpu.edgeRenderer.lines.visible = false
            r.invalidateBaseRender()
          })
          await page.waitForTimeout(240)
          const plain = await page.screenshot()
          pixels = pixelWitness(frames, result, { edged, plain })
          await page.evaluate(() => {
            const r = window.outlineRenderer
            r.gpu.edgeRenderer.lines.visible = true
            r.invalidateBaseRender()
          })
          await writeFile(join(output, label + '-plain.png'), plain)
        }
        const orbit = await page.evaluate(async () => {
          const r = window.outlineRenderer
          const controls = r.host.sceneInfra.camControls
          const { camera, target } = controls
          const axis = camera.position.clone().set(0, 0, 1)
          const initial = camera.position.clone().sub(target)
          const up = camera.up.clone()
          await new Promise((resolve) => requestAnimationFrame(resolve))
          window.outlineTiming.orbit = []
          const completed = []
          const deadline = performance.now() + 6000
          for (let i = 0; i < 36 && performance.now() < deadline; i++) {
            const angle = 0.006 * (i + 1)
            await controls.lookAt({
              center: target,
              vantage: initial.clone().applyAxisAngle(axis, angle).add(target),
              up: up.clone().applyAxisAngle(axis, angle),
            })
            const rendered = await new Promise((resolve) => {
              const finish = (rendered) => {
                remove()
                clearTimeout(timer)
                resolve(rendered)
              }
              const remove = r.subscribeFrames(() => finish(true))
              const timer = setTimeout(() => finish(false), 1500)
              r.invalidateBaseRender()
            })
            if (!rendered) break
            const done = await new Promise((resolve) => {
              const timeout = setTimeout(() => resolve(false), 1500)
              r.gpu.device.queue.onSubmittedWorkDone().then(
                () => {
                  clearTimeout(timeout)
                  resolve(true)
                },
                () => {
                  clearTimeout(timeout)
                  resolve(false)
                }
              )
            })
            if (!done) break
            completed.push(performance.now())
          }
          const submitted = window.outlineTiming.orbit
          delete window.outlineTiming.orbit
          return { completed, submitted }
        })
        await writeFile(join(output, label + '.png'), edged)
        await writeFile(
          join(output, label + '.json'),
          JSON.stringify(
            { mode, pair, unpaced, pngs, result, pixels, orbit, errors },
            null,
            2
          )
        )
        console.log(label, {
          build: result.selection.buildMs,
          bytes: result.selection.bytes,
          picker: result.selection.installedAt - result.events[0].t,
          pixels: pixels?.visible && pixels.visible - result.events[0].t,
        })
      } catch (e) {
        await page
          .screenshot({ path: join(output, label + '-failed.png') })
          .catch(() => {})
        throw e
      } finally {
        await page.close()
      }
    }
  }
} finally {
  await browser.close()
}
