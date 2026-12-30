import { build } from 'esbuild'
import { resolve } from 'node:path'

// The guest runs inside QuickJS. Both bundles are strings, never imports into
// the Studio window. Only trusted runtime sources enter the build graph.
export async function bundlePreviewWorker(watch = () => {}) {
  async function bundle(entry, options) {
    const result = await build({
      entryPoints: [resolve('src/lib/personalPlugins/preview', entry)],
      bundle: true,
      write: false,
      metafile: true,
      minify: true,
      target: 'es2022',
      external: ['fs'],
      ...options,
    })
    for (const path of Object.keys(result.metafile.inputs)) watch(resolve(path))
    return result.outputFiles[0].text
  }
  const guest = await bundle('guest.js', { globalName: 'guest' })
  return bundle('desktop-worker.js', {
    define: { GUEST: JSON.stringify(guest) },
  })
}

export function pluginPreview() {
  const id = 'virtual:zds-preview-worker'
  let enabled = false
  return {
    name: 'zds-preview-worker',
    configResolved(config) {
      enabled = config.env.VITE_PLUGIN_PACKAGES === '1'
    },
    resolveId(source) {
      if (source === id) return '\0' + id
    },
    async load(source) {
      if (source !== '\0' + id) return
      const code = enabled
        ? await bundlePreviewWorker((path) => this.addWatchFile(path))
        : ''
      return 'export default ' + JSON.stringify(code)
    },
  }
}
