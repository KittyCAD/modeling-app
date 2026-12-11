import type { Factory } from './architecture.ts'

export interface ExtensionModule<Api> {
  activate: (api: Api) => Factory
}

/** Plugin IDs belong to the host. Replacing one ID preserves other plugins. */
export function createPluginRuntime<Api>(
  api: Api,
  replaceLive: (id: string, factory?: Factory) => void,
) {
  const pending = new Map<string, symbol>()
  return {
    async load(id: string, entry: URL) {
      const attempt = Symbol()
      pending.set(id, attempt)
      try {
        const extension = await loadExtension<Api>(entry)
        if (pending.get(id) === attempt) replaceLive(id, extension.activate(api))
      } finally {
        if (pending.get(id) === attempt) pending.delete(id)
      }
    },
    cancelPending() {
      pending.clear()
    },
    unload(id: string) {
      pending.delete(id)
      replaceLive(id)
    },
  }
}

async function loadExtension<Api>(sourceUrl: URL): Promise<ExtensionModule<Api>> {
  if (!globalThis.crossOriginIsolated) {
    throw new Error('Serve this app with cross-origin isolation to load Rolldown WASM.')
  }
  if (sourceUrl.origin !== location.origin) {
    throw new Error('A plugin entry must be on the same origin as the app.')
  }
  const { rolldown } = await import('@rolldown/browser')
  const root = new URL('.', sourceUrl)
  const entry = sourceUrl.href

  const bundle = await rolldown({
    input: entry,
    platform: 'browser',
    plugins: [{
      name: 'browser-extension-sources',
      resolveId(source, importer) {
        if (source === entry) return entry
        if (importer && (source.startsWith('./') || source.startsWith('../'))) {
          const url = new URL(source, importer).href
          if (url.startsWith(root.href)) return url
        }
        throw new Error(`Cannot resolve ${source} in the plugin source directory`)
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
    if (chunk?.type !== 'chunk') throw new Error('The plugin has no JavaScript entry')
    const url = URL.createObjectURL(new Blob([chunk.code], { type: 'text/javascript' }))
    try {
      const extension: Partial<ExtensionModule<Api>> = await import(/* @vite-ignore */ url)
      if (typeof extension.activate !== 'function') {
        throw new Error('The plugin must export an activate function')
      }
      return { activate: extension.activate }
    } finally {
      URL.revokeObjectURL(url)
    }
  } finally {
    await bundle.close()
  }
}
