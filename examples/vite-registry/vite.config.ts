import { defineConfig } from 'vite'
import { demoSourceAssets } from './src/plugins/demo/source-assets.ts'

const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

const registryId = 'virtual:static-contributions'

export default defineConfig({
  css: { postcss: {} },
  server: { host: 'localhost', port: 3000, strictPort: true, headers: isolationHeaders },
  preview: { host: 'localhost', port: 3000, strictPort: true, headers: isolationHeaders },
  optimizeDeps: { exclude: ['@rolldown/browser'] },
  plugins: [demoSourceAssets(), {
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
