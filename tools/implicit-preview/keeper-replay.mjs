// Deterministic local replay of Keeper's execute-and-inspect request shape.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from '@playwright/test'
import { startWorker } from './worker.mjs'
import { createLocalKeeperTool } from './keeper-local-tool.mjs'

const [directory, repeat = '3'] = process.argv.slice(2)
assert(
  directory && /^[1-9][0-9]*$/.test(repeat),
  'Usage: keeper-replay.mjs OUTPUT [REPEATS]'
)
const includeHundred = process.env.KEEPER_CONTROL_ONLY !== '1'
const executable = process.env.IMPLICIT_ENGINE
assert(executable, 'IMPLICIT_ENGINE must identify the local preview worker')
const app = new URL(process.env.ZDS_URL ?? 'http://127.0.0.1:15202')
assert.equal(app.protocol, 'http:')
assert(['localhost', '127.0.0.1', '[::1]'].includes(app.hostname))
assert(!app.username && !app.password && !app.search && !app.hash)
const input = new URL(
  '../../../implicit-results/phase-6b2a/100-1/main.kcl',
  import.meta.url
)
const hundred = await readFile(process.env.KEEPER_FIXTURE ?? input, 'utf8')
const one = hundred.slice(0, hundred.indexOf('sk1 = sketch'))
assert(hundred.includes('sk99 = sketch') && one.includes('body1 = subtract'))
const fixtures = [
  ['one', one, 1],
  ...(includeHundred ? [['hundred', hundred, 100]] : []),
]
const root = resolve(directory)
const size = Number(process.env.KEEPER_VIEW_SIZE ?? 768)
const bounds = [
  [-40, -25, 0],
  [40, 25, 12],
]
const padding = 0
const namedViews = [['top'], ['top', 'front', 'right', 'isometric']]
const digest = (data) => createHash('sha256').update(data).digest('hex')
await mkdir(root, { recursive: true })
const report = {
  scope:
    'local Engine geometry + headless Chromium; native uses the 3dm preview tessellator',
  resolution: size,
  frameBoundsMm: bounds,
  padding,
  nativeDefault: true,
  fallbackCount: 0,
  diagnosticsContract:
    'worker errors only; Keeper warnings/sketch reports not exposed by this worker',
  rows: [],
}
const evidence = () =>
  writeFile(`${root}/report.json`, JSON.stringify(report, null, 2) + '\n')

function readJpeg(image) {
  const {
    stdout: data,
    status,
    error,
  } = spawnSync(process.env.EDITOR_DJPEG_BIN ?? 'djpeg', ['-pnm'], {
    input: Buffer.from(image, 'base64'),
    maxBuffer: size * size * 4 + 4096,
  })
  if (status !== 0 || error)
    throw error ?? new Error('Cannot decode replay image')
  const header = data
    .subarray(0, 64)
    .toString('ascii')
    .match(/^P6\s+(\d+)\s+(\d+)\s+255\n/)
  assert(header && Number(header[1]) === size && Number(header[2]) === size)
  return (x, y) => {
    const px = Math.min(
      size - 1,
      Math.max(0, Math.floor((x / 80 + 0.5) * size))
    )
    const py = Math.min(
      size - 1,
      Math.max(0, Math.floor((0.5 - y / 80) * size))
    )
    const i = header[0].length + (py * size + px) * 3
    return (data[i] + data[i + 1] + data[i + 2]) / 3
  }
}

function verifyImages(result, expectedHoles, edited) {
  const read = readJpeg(result.images.find(({ view }) => view === 'top').data)
  const background = read(0, 33)
  const material = read(0, 0)
  assert(background - material > 25, 'Blank or unreadable top view')
  const isHole = (x, y) => read(x, y) > (background + material) / 2
  let openCount = 0
  let closedCount = 0
  for (let i = 0; i < expectedHoles; i++) {
    const x = -36 + (i % 10) * 8
    const y = -22.5 + Math.floor(i / 10) * 5
    if (isHole(x, y)) openCount++
    if (!isHole(x + 2, y)) closedCount++
  }
  assert.equal(openCount, expectedHoles, 'Missing bore witness')
  assert.equal(closedCount, expectedHoles, 'Missing surrounding material')
  const changedRadius = isHole(-34.78, -22.5)
  assert.equal(changedRadius, edited, 'Wrong revision at the edited bore')
  // The centre in front view passes through the solid exterior wall, so
  // the bore centrelines should not make the front silhouette transparent.
  const front = result.images.find(({ view }) => view === 'front')
  if (front) {
    const side = readJpeg(front.data)
    assert(
      side(-36, 0) < side(0, 33) - 20,
      'Missing wall occluding the bore from the front'
    )
  }
  return {
    boreCenters: openCount,
    surroundingMaterial: closedCount,
    changedRadius,
    frontWallProbe: Boolean(front),
  }
}

let browser
let worker
try {
  const browserStart = performance.now()
  browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN,
    headless: true,
    args: [
      '--enable-unsafe-webgpu',
      '--ignore-gpu-blocklist',
      ...(process.env.KEEPER_SOFTWARE_GPU === '1'
        ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
        : []),
      ...(process.env.KEEPER_VULKAN === '1'
        ? ['--use-angle=vulkan', '--enable-features=Vulkan']
        : []),
    ],
  })
  const context = await browser.newContext({ serviceWorkers: 'block' })
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === app.origin
      ? route.continue()
      : route.abort()
  )
  await context.routeWebSocket('**/*', (socket) => socket.close())
  const entry = new URL('/__keeper_headless_replay__', app)
  await context.route(entry.href, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<title>Local Keeper replay</title>',
    })
  )
  const page = await context.newPage()
  page.on('pageerror', (error) => console.warn(error.message))
  await page.goto(entry.href)
  report.adapter = await page.evaluate(async (size) => {
    const { createRenderer } = await import(
      '/tools/implicit-preview/keeper-render.mjs'
    )
    window.keeperPreview = await createRenderer({ size })
    return window.keeperPreview.adapter
  }, size)
  report.browserStartupMs = performance.now() - browserStart
  worker = await startWorker(resolve(executable))
  report.engineStartupMs = worker.startupMs
  const render = (request) =>
    page.evaluate((data) => window.keeperPreview.render(data), request)
  const frame = () => ({ bounds, padding })
  const native = createLocalKeeperTool({ worker, render, frame })
  const field = createLocalKeeperTool({ worker, render, frame, mode: 'field' })
  const execute = (source, views, mode) =>
    (mode === 'native' ? native : field)({
      source,
      snapshotViews: views,
    })

  async function sample({
    fixture,
    source,
    holes,
    views,
    mode,
    repeat,
    stage,
  }) {
    const filename = `${fixture}-${views.length}-${mode}-${stage}-${repeat}`
    const response = await execute(source, views, mode)
    const { images, combined, ...row } = response
    report.rows.push({
      filename,
      fixture,
      mode,
      views,
      repeat,
      stage,
      sourceSha256: digest(source),
      ...row,
    })
    await evidence()
    assert(response.ok, JSON.stringify(response.error))
    const checks = verifyImages(response, holes, stage === 'edited')
    for (const { view, data } of images)
      await writeFile(
        `${root}/${filename}-${view}.jpg`,
        Buffer.from(data, 'base64')
      )
    if (images.length > 1)
      await writeFile(
        `${root}/${filename}-collage.jpg`,
        Buffer.from(combined, 'base64')
      )
    Object.assign(report.rows.at(-1), {
      checks,
      viewsTiming: images.map(({ data, ...rest }) => ({
        ...rest,
        bytes: Buffer.from(data, 'base64').length,
      })),
      returnedBytes: Buffer.from(combined, 'base64').length,
    })
    await evidence()
    console.log(filename, Math.round(row.elapsedMs), 'ms', checks)
  }

  for (const [fixture, before, holes] of fixtures) {
    assert.equal(before.split('[-35, -22.5]').length, 2)
    const after = before.replace('[-35, -22.5]', '[-34.55, -22.5]')
    await writeFile(`${root}/${fixture}-before.kcl`, before)
    await writeFile(`${root}/${fixture}-edited.kcl`, after)
    for (const views of namedViews) {
      for (const mode of ['native', 'field'])
        await sample({
          fixture,
          source: before,
          holes,
          views,
          mode,
          repeat: 0,
          stage: 'baseline',
        })
      for (let run = 1; run <= Number(repeat); run++) {
        const order = run % 2 ? ['field', 'native'] : ['native', 'field']
        for (const mode of order)
          await sample({
            fixture,
            source: after,
            holes,
            views,
            mode,
            repeat: run,
            stage: 'edited',
          })
      }
    }
    for (const mode of ['field', 'native']) {
      const failure = await execute(
        `${after}\nbroken = doesNotExist()`,
        ['top'],
        mode
      )
      assert(!failure.ok && failure.images.length === 0)
      report.rows.push({ fixture, mode, stage: 'failed-edit', ...failure })
    }
    await sample({
      fixture,
      source: after,
      holes,
      views: ['top'],
      mode: 'field',
      repeat: 0,
      stage: 'edited',
    })
  }
  await page.evaluate(() => window.keeperPreview.dispose())
} catch (error) {
  report.failure = String(error)
  throw error
} finally {
  await worker?.close()
  await browser?.close()
  await evidence()
}
