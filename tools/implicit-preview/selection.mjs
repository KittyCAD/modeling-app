import { chromium } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const out = process.argv[2] || '../implicit-results/phase-6b2a'
const browser = await chromium.launch({
  headless: false,
  executablePath:
    process.env.CHROME_BIN || '/run/current-system/sw/bin/google-chrome-stable',
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
})
try {
  for (const name of ['1-1', '1-1.25', '10-1', '100-1', 'native']) {
    const native = name === 'native'
    if (native && !process.argv[3]) {
      continue
    }
    const dir = `${out}/${native ? '1-1' : name}`
    const [count, radius] = (native ? '1-1' : name).split('-').map(Number)
    const p = await browser.newPage({ viewport: { width: 960, height: 640 } })
    // Ignore Vite hot reloads while reading back the GPU buffer.
    await p.routeWebSocket('**', () => {})
    p.on('pageerror', (e) => console.error(e.message.slice(0, 200)))
    await p.route('**/selection.html', (r) =>
      r.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><body></body>',
      })
    )
    await p.route('**/selection.glb', (r) =>
      r.fulfill({ path: native ? process.argv[3] : `${dir}/selection.glb` })
    )
    await p.goto(
      new URL(
        '/selection.html',
        process.env.ZDS_URL || 'http://127.0.0.1:15190'
      ).href
    )
    const result = await p.evaluate(async (n) => {
      ;(await import('/@react-refresh')).injectIntoGlobalHook(window)
      window.$RefreshReg$ = () => {}
      window.$RefreshSig$ = () => (t) => t
      return (
        await import('/tools/implicit-preview/selection-browser.js')
      ).check('/selection.glb', n)
    }, count)

    await writeFile(`${out}/${name}.json`, JSON.stringify(result, null, 2))
    await p.screenshot({ path: `${out}/${name}.png` })
    await p.close()

    assert.equal(result.gpu, true)
    assert.equal(result.outside, null)
    assert.ok(result.holes.every((id) => id === null))
    assert.equal(result.rim, radius === 1 ? result.top : null)
    assert.equal(result.planes, 6)
    const picked = [result.top, result.bottom, ...result.sides]
    assert.deepEqual(
      picked.map((id) => result.supports[id]),
      [
        [0, 1e6, 0, 12000],
        [0, -1e6, 0, 0],
        [1e6, 0, 0, 40000],
        [-1e6, 0, 0, 40000],
        [0, 0, 1e6, 25000],
        [0, 0, -1e6, 25000],
      ]
    )
    for (const [i, id] of result.bores.entries()) {
      const s = result.supports[id]
      assert.equal(s.sign, -1)
      assert.ok(Math.abs(s.radius * 1000 - (i === 0 ? radius : 1)) < 1e-6)
      assert.ok(Math.abs(s.origin[0] * 1000 - (-36 + 8 * (i % 10))) < 1e-6)
      assert.ok(
        Math.abs(s.origin[2] * 1000 - (22.5 - 5 * Math.floor(i / 10))) < 1e-6
      )
    }
    assert.equal(result.supports[result.bore].sign, -1)
    // Native export can split a single cylindrical support at a seam. Compare
    // physical hits above, and require exact UUIDs within the implicit execution.
    if (!native) {
      const { faces } = JSON.parse(await readFile(`${dir}/result.json`, 'utf8'))
      const graph = JSON.parse(await readFile(`${dir}/graph.json`, 'utf8')).map
      for (const face of faces) {
        assert.equal(graph[face.face]?.type, face.role.Wall ? 'wall' : 'cap')
      }
      assert.equal(result.top, faces.find((f) => f.role === 'Top').face)
      assert.equal(result.bottom, faces.find((f) => f.role === 'Bottom').face)
      assert.equal(result.bore, result.bores[0])
      assert.deepEqual(
        new Set(result.bores),
        new Set(faces.filter((f) => f.bore).map((f) => f.face))
      )
      assert.deepEqual(
        new Set(result.sides),
        new Set(faces.filter((f) => !f.bore && f.role.Wall).map((f) => f.face))
      )
      assert.deepEqual(new Set(result.ids), new Set(faces.map((f) => f.face)))
      assert.equal(result.edges, 12 + 2 * count)
    }
    console.log(name, result.ids.length, 'faces, WebGPU picks passed')
  }
} finally {
  await browser.close()
}
