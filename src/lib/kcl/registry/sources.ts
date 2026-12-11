import { factory } from 'plankton'
import type { KclSourceLoader } from '@src/lib/kcl/execution/executor'
import { readKclFileExtensions } from '@src/lib/kcl/execution/nativeInputs'
import projectSources from '@src/lib/projectSession/registry/sources'
import { observations as wasm } from '@src/registry/contracts/wasm'

export const kclSources = factory({
  dependencies: { sources: projectSources, wasmInput: wasm },
  create: ({ sources, wasmInput }) => {
    const getWasm = () =>
      wasmInput.wasmPromiseFacet.value ??
      Promise.reject(new Error('Missing WASM promise registry value.'))
    const captureSources: KclSourceLoader = (contents, context) => {
      const extensions = readKclFileExtensions(getWasm())
      const captured = sources.capture({
        document: { src: context.src || undefined, contents },
        unnamedPath: 'main.kcl',
        signal: context.signal,
        include: async (path) =>
          (await extensions).some((extension) =>
            path.toLowerCase().endsWith(extension)
          ),
      })
      return Promise.all([captured, extensions]).then(([snapshot]) => snapshot)
    }
    return { exports: { captureSources, getWasm, revision: sources.revision } }
  },
})
