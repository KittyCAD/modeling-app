import { chromium } from '@playwright/test'
import { PNG } from 'pngjs'
import { mkdir, readFile, writeFile, appendFile } from 'node:fs/promises'
import { startWorker } from './worker.mjs'
import { startTrace } from './trace.mjs'
import { installPacingMonitor, pacingOverrides } from './pacing.mjs'
import assert from 'node:assert/strict'

const out = process.argv[2] || 'target/live-report'
const runs = Number(process.argv[3] ?? 30)
const url = process.env.ZDS_URL || 'http://127.0.0.1:3000'
const { disabled: disabledPacing, args: pacingArgs } = pacingOverrides(
  process.env
)
const trace = process.env.PACING_TRACE || 'screenshots'
assert.ok(['screenshots', 'off'].includes(trace))
const monitor = process.env.PACING_MONITOR === '1'
const capture = process.env.PACING_CAPTURE || 'full'
assert.ok(['full', 'trace-only'].includes(capture))
assert.ok(
  capture !== 'trace-only' || (trace === 'screenshots' && !process.env.CONTROLS)
)
const initialWaitMs = Number(process.env.PACING_INITIAL_WAIT_MS || 0)
assert.ok(Number.isFinite(initialWaitMs) && initialWaitMs >= 0)
const source = (name) =>
  readFile(`target/implicit-fixtures/${name}.kcl`, 'utf8')
await mkdir(out, { recursive: true })
assert.ok(Number.isSafeInteger(runs) && runs >= 0)
assert.ok(
  ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname),
  'Only allow the local Vite host'
)
await writeFile(`${out}/samples.jsonl`, '')
const worker = await startWorker(
  process.env.IMPLICIT_ENGINE || '../engine/target/release/examples/implicit'
)
const report = {
  controls: {},
  startupMs: worker.startupMs,
  unpaced: disabledPacing.length > 0,
  disabledPacing,
  trace,
  capture,
  monitor,
  initialWaitMs,
  legacyScreenshot: Boolean(process.env.PLAYWRIGHT_LEGACY_SCREENSHOT),
  runs,
  samples: [],
  errors: [],
}
let browser
async function open(name, top = true) {
  const p = await browser.newPage({ viewport: { width: 1000, height: 740 } })
  if (monitor) {
    await p.addInitScript(installPacingMonitor)
  }
  p.on('pageerror', (e) => report.errors.push(e.message))
  p.on('request', (r) => {
    if (/implicit-fixtures/.test(r.url())) {
      report.errors.push(`Fixture fetch ${r.url()}`)
    }
  })
  await p.exposeBinding('runKcl', ({ frame }, req) => {
    if (
      frame !== p.mainFrame() ||
      new URL(frame.url()).origin !== new URL(url).origin
    ) {
      throw Error('Unexpected origin')
    }
    return worker.run(req)
  })
  await p.goto(
    `${url}/implicit-preview.html?live&case=${name}${top ? '&top' : ''}`,
    { waitUntil: 'domcontentloaded' }
  )
  await p.bringToFront()
  await p.waitForFunction(() => window.ready)
  report.gpu = await p.evaluate(async () => {
    const { vendor, architecture } = (await navigator.gpu.requestAdapter()).info
    return { vendor, architecture }
  })
  return p
}
const edit = (page, text, mode) =>
  page.evaluate(([s, m]) => window.editKcl(s, m), [text, mode])
function check(image, count, index, radius) {
  const { width, height, data } = image
  const pixel = (x, y) =>
    data[
      4 *
        (Math.floor(height / 2 - (y * height) / 86) * width +
          Math.floor(width / 2 + (x * height) / 86))
    ]
  for (let i = 0; i < 100; i++) {
    const x = -36 + 8 * (i % 10),
      y = -22.5 + 5 * Math.floor(i / 10)
    assert.equal(pixel(x, y) > 215, i < count, `centre ${i}`)
    assert.ok(pixel(x + 1.8, y) < 215, `wall ${i}`)
    if (i < count) {
      assert.equal(
        pixel(x + 1.2, y) > 215,
        i === index && radius > 1.3,
        `radius ${i}`
      )
    }
  }
}
async function run(p, mode, text, key, expected) {
  const endTrace = expected && trace === 'screenshots' && (await startTrace(p))
  if (monitor) {
    await p.evaluate(() => window.beginPacingSample())
  }
  const initiated = performance.now()
  const sample = await edit(p, text, mode)
  assert.equal(sample.status, 'ok', JSON.stringify(sample))
  assert.ok(
    mode === 'field' ? sample.nativeSolids === 0 : sample.nativeSolids > 0
  )

  if (endTrace) {
    await p.waitForTimeout(180)
    const { jpeg, ...metrics } = await endTrace(sample.revision, expected)
    Object.assign(sample, metrics)
    if (jpeg) {
      await writeFile(
        `${out}/${key}-${mode}-shown.jpg`,
        Buffer.from(jpeg, 'base64')
      )
    }
  }
  let image
  let screenshotProxy
  if (capture === 'full') {
    const screenshotStarted = performance.now()
    const png = await p.screenshot({ path: `${out}/${key}-${mode}.png` })
    screenshotProxy = {
      requestedAfterEditCallMs: screenshotStarted - initiated,
      receivedAfterEditCallMs: performance.now() - initiated,
    }
    image = PNG.sync.read(png)
  } else {
    assert.ok(
      Number.isFinite(sample.presentationMs),
      `No verified trace image for ${key}`
    )
  }
  if (monitor) {
    sample.pacing = await p.evaluate(() => window.endPacingSample())
    sample.screenshotProxy = screenshotProxy
  }
  await writeFile(`${out}/${key}.kcl`, text)
  if (expected && image) {
    check(image, ...expected)
  }
  report.samples.push({ key, ...sample })
  await appendFile(
    `${out}/samples.jsonl`,
    `${JSON.stringify({ key, ...sample })}\n`
  )
  console.log(
    key,
    mode,
    Math.round(sample.executionMs),
    Math.round(sample.completeMs),
    sample.presentationMs,
    sample.matchedCandidates
  )
  return image
}
function change(s, index, radius) {
  const x = -36 + 8 * (index % 10),
    y = -22.5 + 5 * Math.floor(index / 10)
  const from = `start = [${x + 1}, ${y}], center = [${x}, ${y}]`
  assert.ok(s.includes(from))
  return s.replace(from, `start = [${x + radius}, ${y}], center = [${x}, ${y}]`)
}
async function controls() {
  const one = await source('one')
  const ten = await source('ten')
  for (const mode of ['field', 'native']) {
    const p = await open('one')
    await run(p, mode, one, 'one', [1, 0, 1])
    const failed = await edit(p, 'broken = (', mode)
    assert.equal(failed.status, 'error')
    assert.match(failed.message, /execution/)
    assert.match(await p.locator('summary').innerText(), /failed/)
    check(PNG.sync.read(await p.screenshot()), 1, 0, 1)
    await run(p, mode, change(one, 0, 1.55), 'one-recovered', [1, 0, 1.55])
    await run(p, mode, ten, 'ten', [10, 0, 1])
    await run(p, mode, change(ten, 9, 1.45), 'ten-edit', [10, 9, 1.45])
    const burst = await p.evaluate(
      ([texts, m]) => Promise.all(texts.map((s) => window.editKcl(s, m))),
      [[one, ten, change(one, 0, 1.45)], mode]
    )
    assert.deepEqual(
      burst.map((r) => r.status),
      ['superseded', 'superseded', 'ok']
    )
    check(PNG.sync.read(await p.screenshot()), 1, 0, 1.45)
    report.controls[mode] = {
      invalid: failed.status,
      burst: burst.map((r) => r.status),
    }
    // The interactive input uses the same scheduling logic as the timed edit.
    await p.locator('summary').click()
    await p.getByLabel('KCL source').fill(ten)
    await p.getByText('Edit KCL', { exact: true }).waitFor()
    await p.locator('summary').click()
    check(PNG.sync.read(await p.screenshot()), 10, 0, 1)
    await p.close()
  }
  for (const [name, from, to] of [
    ['angled', 'start = [6, 0]', 'start = [7, 0]'],
    ['stopped', 'radius = 5', 'radius = 3'],
  ]) {
    const p = await open(name, false)
    const original = await source(name)
    const changed = original.replace(from, to)
    assert.notEqual(original, changed)
    const pairs = []
    for (const [key, text] of [
      [name, original],
      [`${name}-edit`, changed],
    ]) {
      const field = await run(p, 'field', text, key)
      const native = await run(p, 'native', text, key)
      let union = 0,
        mismatch = 0,
        large = 0
      for (let i = 0; i < field.data.length; i += 4) {
        const a = field.data[i],
          b = native.data[i]
        if (a < 215 || b < 215) {
          union++
        }
        if (a < 215 !== b < 215) {
          mismatch++
        }
        if (Math.abs(a - b) > 20) {
          large++
        }
        assert.ok(
          !(a > 240 && field.data[i + 1] < 240 && field.data[i + 2] > 240)
        )
      }
      assert.ok(
        union > 10000 && mismatch / union < 0.01 && large / union < 0.02
      )
      report.controls[key] = { union, mismatch, large }
      pairs.push([field, native])
    }
    for (let i = 0; i < 2; i++) {
      const before = pairs[0][i].data,
        after = pairs[1][i].data
      let changedPixels = 0
      for (let j = 0; j < before.length; j += 4) {
        if (Math.abs(before[j] - after[j]) > 5) {
          changedPixels++
        }
      }
      assert.ok(changedPixels > 100, `edit did not change ${name}`)
    }
    await p.close()
  }
}
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN,
    headless: false,
    args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', ...pacingArgs],
  })
  report.browser = browser.version()
  if (monitor) {
    const cdp = await browser.newBrowserCDPSession()
    try {
      const { arguments: args } = await cdp.send(
        'Browser.getBrowserCommandLine'
      )
      report.chromePacingArguments = args.filter((arg) =>
        /vsync|frame-rate|background|occlud|compositor/i.test(arg)
      )
    } catch (error) {
      report.chromeCommandLineDiagnostic = error.message
    }
    await cdp.detach()
  }
  if (process.env.CONTROLS) {
    await controls()
  }
  if (runs) {
    const hundred = await source('hundred')
    for (const mode of (process.env.MODES || 'field,native').split(',')) {
      const p = await open('hundred')
      if (initialWaitMs) {
        await p.waitForTimeout(initialWaitMs)
      }
      await run(p, mode, hundred, 'first', [100, 0, 1])
      for (let i = 0; i < runs; i++) {
        const index = i < 2 * Math.ceil(runs / 4) ? 0 : 99
        const radius = i % 2 ? 1 : i % 4 === 0 ? 1.45 : 1.55
        await run(p, mode, change(hundred, index, radius), `edit-${i}`, [
          100,
          index,
          radius,
        ])
      }
      await p.close()
    }
  }
} finally {
  await browser?.close()
  await worker.close()
  await writeFile(`${out}/report.json`, JSON.stringify(report, null, 2))
}
assert.deepEqual(report.errors, [])
