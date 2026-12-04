import type { Plugin } from 'vite'

const optionalImport = /^(?:@resvg\/resvg-js|clipper2-wasm|pdfkit)$/
const archLangPackage = /[\\/]node_modules[\\/]@chanmeng666[\\/]archlang[\\/]/
const unavailableModule = '\0archlang:unavailable-in-browser'

/** Keep Node exporters and the geometry test backend out of renderer bundles. */
export function archLangBrowser(): Plugin {
  return {
    name: 'archlang-browser',
    enforce: 'pre',
    // Process the compiler through this plugin in development as well as builds.
    config: () => ({ optimizeDeps: { exclude: ['@chanmeng666/archlang'] } }),
    resolveId(id, importer) {
      if (optionalImport.test(id) && archLangPackage.test(importer ?? '')) {
        return unavailableModule
      }
    },
    load(id) {
      if (id === unavailableModule) {
        return 'throw new Error("This ArchLang backend requires Node.js")'
      }
    },
  }
}
