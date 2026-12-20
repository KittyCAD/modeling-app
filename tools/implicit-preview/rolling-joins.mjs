import { chromium } from '@playwright/test'
import { PNG } from 'pngjs'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { startWorker } from './worker.mjs'

const read = (name) =>
  readFile(`../engine/assets/tests/api/kcl/implicit/${name}.kcl`, 'utf8')
const cone = await read('r2-cone-cylinder')
const corner = await read('r4-corner')
const directory = 'target/implicit-fixtures'
await mkdir(directory, { recursive: true })
const out = process.argv[2]
const url = new URL(process.env.ZDS_URL || 'http://127.0.0.1:3000')
assert(
  url.protocol === 'http:' &&
    ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
)
let browser
const worker = await startWorker(
  process.env.IMPLICIT_ENGINE ?? '../engine/target/release/examples/implicit'
)
try {
  let revision = 0
  for (const [name, source, op] of [
    ['r2', cone, 'rollingTrace'],
    ['r2-intersect', cone.replace('union(', 'intersect('), 'rollingTrace'],
    ['r2-edit', cone.replace('radius = 1)', 'radius = 0.5)'), 'rollingTrace'],
    ['r4', corner, 'rollingCorner'],
    ['r4-edit', corner.replace('radius = 4', 'radius = 2'), 'rollingCorner'],
    ['r4-sharp', corner.split('rounded =')[0], 'base'],
  ]) {
    const { payload, nativeSolids, bytes } = await worker.run({
      revision: ++revision,
      source,
      mode: 'field',
    })
    assert.equal(nativeSolids, 0)
    const data = Buffer.from(payload, 'base64')
    const last = JSON.parse(data).nodes.at(-1)
    assert.equal(last.op, op)
    await writeFile(`${directory}/${name}.json`, data)
    console.log(name, bytes, 'bytes', last.samples?.length ?? '')
  }
  if (out) {
    await mkdir(out, { recursive: true })
    browser = await chromium.launch({
      executablePath: process.env.CHROME_BIN,
      headless: false,
      args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
    })
    for (const [name, original, edit] of [
      ['r2', cone, cone.replace('radius = 1)', 'radius = 0.5)')],
      ['r4', corner, corner.replace('radius = 4', 'radius = 2')],
    ]) {
      const page = await browser.newPage({
        viewport: { width: 880, height: 660 },
      })
      page.on('pageerror', (err) => console.error(err.message))
      await page.exposeBinding('runKcl', ({ frame }, request) => {
        assert(
          frame === page.mainFrame() &&
            new URL(frame.url()).origin === url.origin
        )
        return worker.run(request)
      })
      await page.goto(
        url.origin +
          '/implicit-preview.html?live&case=' +
          name +
          (name === 'r2' ? '&detail' : '')
      )
      await page.waitForFunction(() => window.ready)
      const images = []
      for (const [i, source] of [original, edit, original].entries()) {
        const result = await page.evaluate(
          (kcl) => window.editKcl(kcl, 'field'),
          source
        )
        assert.equal(result.status, 'ok', result.message)
        assert.equal(result.nativeSolids, 0)
        assert.equal(result.revision, i + 1)
        const png = await page.screenshot({
          path: `${out}/${name}-${i}.png`,
        })
        images.push(PNG.sync.read(png).data)
      }
      let changed = 0
      for (let j = 0; j < images[0].length; j += 4) {
        if (Math.abs(images[0][j] - images[1][j]) > 3) {
          changed++
        }
      }
      assert(changed > 100, `${name} edit did not change the viewport`)
      assert(images[0].equals(images[2]), `${name} reverted pixels differ`)
      console.log(name, changed, 'changed pixels, identical revert')
      await page.close()
    }
  }
} finally {
  await browser?.close()
  await worker.close()
}

// Optional reference directories produced by rolling_solid.py and rolling_corner.py.
const [r2, r4] = process.argv.slice(3)
if (r2 || r4) {
  assert(r2 && r4)
  const { measureField } = await import('./field-probes.mjs')
  const json = async (path) => JSON.parse(await readFile(path, 'utf8'))
  for (const [name, root] of [
    ['r2', `${r2}/union-upper`],
    ['r2-intersect', `${r2}/intersect-upper`],
    ['r4', `${r4}/x10-r4/direct`],
  ]) {
    const { replay_points: points } = await json(`${root}/job.json`)
    const result = await json(`${root}/result.json`)
    assert(
      result.status === 'solid' &&
        !result.native_constructions &&
        !result.fallback
    )
    const [expected] = Object.values(result.replay.field_samples_mm)
    assert(points.length && expected.length === points.length)
    const actual = await measureField(
      await json(`${directory}/${name}.json`),
      points.map((p) => [...p, 0])
    )
    assert.equal(actual.length, points.length)
    const max = actual.reduce(
      (worst, v, i) => Math.max(worst, Math.abs(v - expected[i])),
      0
    )
    console.log(name, points.length, 'points, worst field error', max, 'mm')
    assert(max < 0.0001)
  }
}
