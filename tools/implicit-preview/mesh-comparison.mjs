import assert from 'node:assert/strict'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { PNG } from 'pngjs'

const [mode, fieldPath, out, detail = '16', refineDetail] =
  process.argv.slice(2)
const resolution = Number(detail)
const webgl = process.env.MESH_WEBGL === '1'
assert(!webgl || mode === 'cpu', 'WebGL is supported for the CPU control')
assert(['smoke', 'ray', 'gpu', 'worker', 'cpu'].includes(mode))
assert(
  out &&
    Number.isInteger(resolution) &&
    resolution >= 8 &&
    resolution <= (mode === 'gpu' ? 256 : 64)
)
const refinement = refineDetail === undefined ? null : Number(refineDetail)
assert(
  refinement === null ||
    (mode === 'gpu' &&
      Number.isInteger(refinement) &&
      refinement > resolution &&
      refinement <= 256)
)
const origin = new URL(process.env.ZDS_URL ?? 'http://127.0.0.1:15289')
assert(origin.protocol === 'http:' && origin.hostname === '127.0.0.1')
const source = mode === 'smoke' ? '' : await readFile(fieldPath, 'utf8')
const field = source ? JSON.parse(source) : null
await mkdir(out, { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN,
  headless: false,
  args:
    process.env.MESH_SOFTWARE === '1'
      ? [
          '--enable-unsafe-webgpu',
          '--use-webgpu-adapter=swiftshader',
          '--use-gl=angle',
          '--use-angle=swiftshader',
          '--enable-unsafe-swiftshader',
        ]
      : [],
})
const report = {
  mode,
  rendering: webgl ? 'webgl' : 'webgpu',
  resolution,
  fieldBytes: Buffer.byteLength(source),
  chrome: browser.version(),
}
let timeout
const deadline = new Promise((_, reject) => {
  timeout = setTimeout(
    () => reject(Error('Browser comparison exceeded 90 seconds')),
    90000
  )
})
try {
  await Promise.race([
    deadline,
    (async () => {
      const page = await browser.newPage({
        viewport: { width: 480, height: 360 },
        deviceScaleFactor: 1,
      })
      const consoleErrors = []
      report.consoleErrors = consoleErrors
      page.on('console', (message) => {
        if (
          message.type() === 'error' ||
          /device lost|Metal command buffer/i.test(message.text())
        )
          consoleErrors.push(message.text())
      })
      const url = new URL('/__implicit_mesh_comparison', origin).href
      await page.route(url, (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><title>Implicit mesh comparison</title>',
        })
      )
      await page.goto(url)
      await page.bringToFront()
      await page.evaluate(async () => {
        window.runMeshComparison = (
          await import('/tools/implicit-preview/mesh-comparison-browser.js')
        ).run
      })
      const start = performance.now()
      Object.assign(
        report,
        await page.evaluate((options) => window.runMeshComparison(options), {
          mode,
          field,
          resolution,
          webgl,
        })
      )
      const name = join(out, 'first-frame.png')
      const image = PNG.sync.read(
        await page.screenshot({ path: name, timeout: 80000 })
      )
      report.firstScreenshotWallMs = Math.round(performance.now() - start)
      const background = image.data.subarray(0, 3)
      let visiblePixels = 0
      for (let i = 0; i < image.data.length; i += 4) {
        if (
          background.some(
            (value, channel) => Math.abs(value - image.data[i + channel]) > 18
          )
        )
          visiblePixels++
      }
      report.visiblePixels = visiblePixels
      report.deviceLoss = await page.evaluate(
        () => window.meshComparisonDeviceLoss ?? null
      )
      assert(visiblePixels > 500, 'Screenshot contains no visible geometry')
      if (mode !== 'smoke')
        report.orbitGpuCompleteMs = await page.evaluate(() =>
          window.meshComparisonOrbit()
        )
      if (refinement !== null) {
        report.refinement = await page.evaluate(
          (detail) => window.meshComparisonRefine(detail),
          refinement
        )
        await page.screenshot({
          path: join(out, 'refined-frame.png'),
          timeout: 80000,
        })
      }
      report.deviceLoss = await page.evaluate(
        () => window.meshComparisonDeviceLoss ?? null
      )
      assert.equal(report.deviceLoss, null)
      assert.deepEqual(report.errors, [])
    })(),
  ])
} catch (error) {
  report.failure = String(error)
  process.exitCode = 1
} finally {
  clearTimeout(timeout)
  await browser.close()
  await writeFile(
    join(out, 'report.json'),
    JSON.stringify(report, null, 2) + '\n'
  )
  console.log(report)
}
