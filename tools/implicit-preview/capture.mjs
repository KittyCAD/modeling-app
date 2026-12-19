import { chromium } from '@playwright/test'
import { PNG } from 'pngjs'
import { mkdir, writeFile } from 'node:fs/promises'

const output = process.argv[2] || 'tmp/implicit-preview'
const runs = Number(process.argv[3] ?? 30)
await mkdir(output, { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN,
  headless: false,
  args: [
    '--enable-unsafe-webgpu',
    '--ignore-gpu-blocklist',
    ...(process.env.UNPACED
      ? ['--disable-frame-rate-limit', '--disable-gpu-vsync']
      : []),
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
  ],
})
const url = process.env.ZDS_URL || 'http://127.0.0.1:3000'
const results = {
  browser: browser.version(),
  unpaced: Boolean(process.env.UNPACED),
  viewport: { width: 1000, height: 740 },
  samples: {},
  views: {},
}
const errors = []
async function open(query) {
  const p = await browser.newPage({ viewport: results.viewport })
  p.on('pageerror', (e) => errors.push(e.stack || e.message))
  p.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(msg.text())
    }
  })
  await p.goto(`${url}/implicit-preview.html?${query}`, {
    waitUntil: 'domcontentloaded',
  })
  await p.bringToFront()
  await p.waitForFunction(() => window.ready)
  results.gpu = await p.evaluate(async () => {
    const { vendor, architecture } = (await navigator.gpu.requestAdapter()).info
    return { vendor, architecture }
  })
  return p
}
async function compare(page, name, suffix) {
  const images = []
  for (const mode of ['native', 'field']) {
    await page.evaluate(([n, m]) => window.show(n, m), [name, mode])
    const bytes = await page.screenshot({
      path: `${output}/${name}-${mode}${suffix}.png`,
    })
    images.push(PNG.sync.read(bytes))
  }
  const [a, b] = images
  const delta = new PNG(a)
  let mismatch = 0,
    material = 0,
    exhausted = 0,
    large = 0
  for (let i = 0; i < a.data.length; i += 4) {
    if (b.data[i] > 240 && b.data[i + 1] < 240 && b.data[i + 2] > 240) {
      exhausted++
    }
    const inA = a.data[i] < 215,
      inB = b.data[i] < 215
    if (inA || inB) {
      material++
    }
    if (inA !== inB) {
      mismatch++
    }
    if (Math.abs(a.data[i] - b.data[i]) > 20) {
      large++
    }
    for (let j = 0; j < 3; j++) {
      delta.data[i + j] = Math.min(
        255,
        Math.abs(a.data[i + j] - b.data[i + j]) * 5
      )
    }
    delta.data[i + 3] = 255
  }
  await writeFile(`${output}/${name}-diff${suffix}.png`, PNG.sync.write(delta))
  const stats = { material, mismatch, large, exhausted }
  results.views[name + suffix] = stats
  if (name === 'bike-hub-washer' && suffix === '-top') {
    // Keep the common silhouette gate. Diagnose faceting separately by
    // comparing both masks with the original sample's analytical annulus.
    stats.annulus = images.map((image) => {
      let errors = 0,
        maxDeviationMm = 0
      for (let i = 0; i < image.width * image.height; i++) {
        const radius =
          (Math.hypot(
            (i % image.width) + 0.5 - image.width / 2,
            Math.floor(i / image.width) + 0.5 - image.height / 2
          ) *
            36) /
          image.height
        if (image.data[4 * i] < 215 !== (radius >= 7.8 && radius <= 14.5)) {
          errors++
          maxDeviationMm = Math.max(
            maxDeviationMm,
            Math.min(Math.abs(radius - 7.8), Math.abs(radius - 14.5))
          )
        }
      }
      return { errors, maxDeviationMm }
    })
  }
  if (material < 10000 || mismatch / material > 0.01) {
    throw Error(`Bad silhouette ${name}${suffix}`)
  }
  if (exhausted) {
    throw Error(`Step limit reached on ${exhausted} pixels of ${name}${suffix}`)
  }
  const count = { one: 1, edit: 1, ten: 10, hundred: 100, 'hundred-edit': 100 }[
    name
  ]
  if (suffix === '-top' && count) {
    for (const image of images) {
      for (let i = 0; i < 100; i++) {
        const px = (x) => Math.floor(image.width / 2 + (x * image.height) / 86)
        const y = Math.floor(
          image.height / 2 -
            ((-22.5 + 5 * Math.floor(i / 10)) * image.height) / 86
        )
        const x = -36 + 8 * (i % 10)
        const hole = (offset) =>
          image.data[4 * (image.width * y + px(x + offset))] > 215
        if (hole(0) !== i < count || hole(1.65)) {
          throw Error(`Bore probe failed ${name} ${i}`)
        }
        if (i === 0 && hole(1.13) !== name.includes('edit')) {
          throw Error(`Radius edit failed ${name}`)
        }
      }
    }
  }
  console.log(name + suffix, results.views[name + suffix])
}
try {
  if (runs) {
    for (const mode of ['field', 'native']) {
      const p = await open(`case=hundred&mode=${mode}`)
      const first = await p.evaluate(() => window.first)
      const samples = []
      for (let i = 0; i < runs; i++) {
        samples.push(
          await p.evaluate(
            ([n, m]) => window.show(n, m),
            [i % 2 ? 'hundred' : 'hundred-edit', mode]
          )
        )
      }
      const ms = samples.map((x) => x.completeMs).sort((a, b) => a - b)
      results.samples[mode] = {
        first,
        orbit: await p.evaluate(() => window.orbit()),
        samples,
        p50: ms[Math.ceil(0.5 * runs) - 1],
        p95: ms[Math.ceil(0.95 * runs) - 1],
      }
      console.log(
        mode,
        first,
        results.samples[mode].p50,
        results.samples[mode].p95
      )
      await p.close()
    }
  }
  const turns = process.argv.includes('--revolve')
  for (const pose of turns
    ? ['', 'perspective', 'top']
    : ['top', '', 'perspective', 'detail']) {
    const p = await open(pose)
    for (const name of turns
      ? ['cone', 'golf-tee', 'engine-valve', 'bike-hub-washer']
      : pose === 'detail'
        ? ['stopped']
        : [
            'angled',
            'stopped',
            'hundred',
            'one',
            'edit',
            'ten',
            'hundred-edit',
          ]) {
      await compare(p, name, pose ? `-${pose}` : '')
    }
    await p.close()
  }
} finally {
  await browser.close()
  await writeFile(
    `${output}/report.json`,
    JSON.stringify({ ...results, errors }, null, 2)
  )
}
if (errors.length) {
  throw Error(errors.join('\n'))
}
