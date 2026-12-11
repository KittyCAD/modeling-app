import type { ExtensionModule } from './extension-api.ts'

// The prototype loads the trusted example that ships with the app. Rolldown
// resolves its dependency graph from source URLs after the user loads it.
export async function loadDemoExtension(): Promise<ExtensionModule> {
  if (!globalThis.crossOriginIsolated) {
    throw new Error('Serve this app with cross-origin isolation to load Rolldown WASM.')
  }
  const { rolldown } = await import('@rolldown/browser')
  const root = new URL(import.meta.env.BASE_URL + 'live-extension/', location.href)
  const entry = new URL('index.ts', root).href

  const bundle = await rolldown({
    input: entry,
    platform: 'browser',
    plugins: [{
      name: 'browser-extension-sources',
      resolveId(source, importer) {
        if (source === entry) return entry
        if (importer && source.startsWith('./')) {
          const url = new URL(source, importer).href
          if (url.startsWith(root.href)) return url
        }
        throw new Error(`Cannot resolve ${source} in the demo extension`)
      },
      async load(id) {
        const response = await fetch(id)
        if (!response.ok) throw new Error(`Could not load ${new URL(id).pathname}`)
        return response.text()
      },
    }],
  })
  try {
    const { output } = await bundle.generate({ format: 'esm', inlineDynamicImports: true })
    const chunk = output[0]
    if (chunk?.type !== 'chunk') throw new Error('The demo extension has no JavaScript entry')
    const url = URL.createObjectURL(new Blob([chunk.code], { type: 'text/javascript' }))
    try {
      const extension: Partial<ExtensionModule> = await import(/* @vite-ignore */ url)
      if (typeof extension.activate !== 'function') {
        throw new Error('The demo extension must export an activate function')
      }
      return { activate: extension.activate }
    } finally {
      URL.revokeObjectURL(url)
    }
  } finally {
    await bundle.close()
  }
}
