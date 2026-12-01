import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'

// Run from the repository root after building the fault-injection Wasm package.
test('a replacement context can parse after a panic inside the parser', async (t) => {
  const pkg = '.vite/wasm-recovery/pkg'
  const server = await createServer({
    configFile: false,
    envFile: false,
    publicDir: false,
    server: { host: '127.0.0.1', port: 0 },
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: {
      alias: {
        '@rust/kcl-wasm-lib/pkg/kcl_wasm_lib': path.resolve(
          pkg,
          'kcl_wasm_lib.js'
        ),
        '@src': path.resolve('src'),
      },
    },
  })
  t.after(() => server.close())
  await server.listen()
  const browser = await chromium.launch({ channel: 'chrome' })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const panics = []
  page.on('console', (message) => {
    if (message.text().includes('panicked at'))
      panics.push(message.text().split('\n').slice(0, 2).join('\n'))
  })
  await page.route('**/probe.html', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<title>Parser recovery test</title>',
    })
  )
  await page.goto(new URL('/probe.html', server.resolvedUrls.local[0]).href)
  const result = await page.evaluate(async (pkg) => {
    const { createNativeContext, restartWasmModule, startWasmFromBuffer } =
      await import('/src/lib/wasmRuntime.ts')
    const buffer = await (
      await fetch(`/${pkg}/kcl_wasm_lib_bg.wasm`)
    ).arrayBuffer()
    const code = 'x = 1'
    const initial = await startWasmFromBuffer(buffer)
    const before = createNativeContext(initial, {}, {})
    const baseline = initial.parse_wasm(code)
    try {
      initial.e2e_panic()
      throw new Error('Fault injection did not trap')
    } catch (error) {
      if (!(error instanceof WebAssembly.RuntimeError)) throw error
    }
    const replacement = await restartWasmModule()
    const after = createNativeContext(replacement, {}, {})
    if (initial === replacement || before === after)
      throw new Error('Expected replacement objects')
    try {
      return { baseline, recovered: replacement.parse_wasm(code) }
    } catch (error) {
      return { error: String(error) }
    }
  }, pkg)
  assert.match(panics[0] ?? '', /intentional Rust\/Wasm panic during parse/)
  assert.ok(!result.error, [result.error, ...panics].join('\n'))
  assert.deepEqual(result.recovered, result.baseline)
})
