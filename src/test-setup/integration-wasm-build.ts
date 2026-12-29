import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

export default function buildIntegrationWasm() {
  execFileSync(
    'wasm-pack',
    [
      'build',
      'kcl-wasm-lib',
      '--release',
      '--no-opt',
      '--target=web',
      '--out-dir',
      resolve('.vite/kcl-wasm-integration'),
      '--',
      '--locked',
      '--features',
      'integration-test-history',
    ],
    { cwd: 'rust', stdio: 'inherit' }
  )
}
