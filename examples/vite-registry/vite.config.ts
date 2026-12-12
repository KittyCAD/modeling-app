import { lezer } from '@lezer/generator/rollup'
import { fileURLToPath } from 'node:url'
import { defineConfig, searchForWorkspaceRoot } from 'vite'
import { demoSourceAssets } from './src/plugins/demo/source-assets.ts'

const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

const registryId = 'virtual:static-contributions'
const kclSources = new URL('../../packages/codemirror-lang-kcl/src/', import.meta.url)

export default defineConfig({
  css: { postcss: {} },
  server: {
    host: 'localhost', port: 3000, strictPort: true, headers: isolationHeaders,
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), fileURLToPath(kclSources)] },
  },
  preview: { host: 'localhost', port: 3000, strictPort: true, headers: isolationHeaders },
  resolve: {
    alias: { 'virtual:prototype-kcl': fileURLToPath(new URL('index.ts', kclSources)) },
    dedupe: ['@codemirror/state', '@codemirror/view', '@codemirror/language', '@lezer/highlight', '@lezer/lr'],
  },
  optimizeDeps: {
    exclude: ['@kittycad/kcl-wasm-lib', '@rolldown/browser', 'virtual:prototype-kcl'],
    include: [
      'codemirror', '@codemirror/state', '@codemirror/view', '@codemirror/commands', '@codemirror/language',
      '@codemirror/lang-javascript', '@codemirror/lang-markdown', '@codemirror/lang-python', '@codemirror/lang-rust',
      '@lezer/highlight', '@lezer/lr',
    ],
  },
  plugins: [lezer(), demoSourceAssets(), {
    name: 'static-contributions',
    resolveId(id) {
      if (id === registryId) return '\0' + registryId
    },
    load(id) {
      if (id !== '\0' + registryId) return
      return `
        const modules = import.meta.glob(['/src/workspace/contributions.ts', '/src/plugins/*/contributions.ts'], { eager: true })
        export default Object.values(modules)
      `
    },
  }],
})
