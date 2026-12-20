// Build Zoo's real Electron main process and preload in a local scratch directory.
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { build } from 'vite'

const out = resolve(process.argv[2] ?? 'target/desktop-timing-build')
const emptyEnv = resolve(out, 'env')
await mkdir(emptyEnv, { recursive: true })
for (const [name, define] of [
  [
    'main',
    { MAIN_WINDOW_VITE_DEV_SERVER_URL: 'process.env.ZDS_TIMING_DEV_URL' },
  ],
  ['preload', {}],
]) {
  await build({
    configFile: resolve(`vite.${name}.config.ts`),
    mode: 'development',
    envDir: emptyEnv,
    publicDir: false,
    define,
    build: { outDir: out },
  })
}
