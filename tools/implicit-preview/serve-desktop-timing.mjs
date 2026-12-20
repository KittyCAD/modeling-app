// Dedicated localhost Vite origin for a desktop or Chrome measurement.
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const port = Number(process.argv[2])
const engine = Number(process.argv[3])
const mode = process.argv[4]
for (const value of [port, engine])
  assert(Number.isInteger(value) && value > 1024 && value <= 65535)
assert(['native', 'implicit'].includes(mode))

const origin = `http://127.0.0.1:${port}`
Object.assign(process.env, {
  VITE_ZOO_API_TOKEN: 'localhost',
  VITE_ZOO_API_BASE_URL: origin,
  VITE_ZOO_BASE_DOMAIN: 'localhost',
  VITE_KITTYCAD_WEBSOCKET_URL: `ws://127.0.0.1:${engine}/ws/modeling/commands`,
  VITE_ZOOKEEPER_WEBSOCKET_URL: `ws://127.0.0.1:${port}/local-disabled`,
  VITE_ZOO_SITE_BASE_URL: origin,
  VITE_ZOO_SITE_APP_URL: origin,
  VITE_WASM_URL: '',
  VITE_ZOO_IMPLICIT_FIELD: mode === 'implicit' ? '1' : '0',
  VITE_ZOO_IMPLICIT_SELECTION: mode === 'implicit' ? '1' : '0',
})
const server = await createServer({
  envDir: 'target/desktop-timing-build/env',
  cacheDir: `node_modules/.vite-desktop-timing-${port}`,
  optimizeDeps: {
    include: [
      '@lezer/lr',
      'vite-plugin-node-polyfills/shims/buffer',
      'vite-plugin-node-polyfills/shims/process',
    ],
  },
  server: {
    host: '127.0.0.1',
    port,
    strictPort: true,
    hmr: false,
    watch: null,
  },
})
await server.listen()
server.printUrls()
