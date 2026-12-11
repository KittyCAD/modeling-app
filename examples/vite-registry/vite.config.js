import { defineConfig } from 'vite'

const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

const registryId = 'virtual:static-contributions'

export default defineConfig({
  css: { postcss: {} },
  server: { headers: isolationHeaders },
  preview: { headers: isolationHeaders },
  optimizeDeps: { exclude: ['@rolldown/browser'] },
  plugins: [{
    name: 'static-contributions',
    resolveId(id) {
      if (id === registryId) return '\0' + registryId
    },
    load(id) {
      if (id !== '\0' + registryId) return
      return `
        const modules = import.meta.glob('/src/contributions/*.js', { eager: true })
        export default Object.values(modules)
      `
    },
  }],
})
