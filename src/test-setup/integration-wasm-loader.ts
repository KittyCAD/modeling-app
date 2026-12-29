import { basename, resolve } from 'node:path'
import { vi } from 'vitest'

// eslint-disable-next-line no-restricted-syntax -- Vitest owns this Node Wasm fixture.
vi.mock(import('@src/lang/wasmUtilsNode'), async (importOriginal) => {
  const original = await importOriginal()
  // eslint-disable-next-line no-restricted-syntax -- Match the real loader's activation semantics.
  const { activateWasmModule } = await import('@src/lib/wasmRuntime')
  const filename = 'kcl_wasm_lib_bg.wasm'
  const wasm = resolve('.vite/kcl-wasm-integration', filename)
  return {
    wasmUrlNode: () => wasm,
    async initialiseWasmNode() {
      const module = await original.loadAndInitialiseWasmInstance(wasm)
      activateWasmModule(module)
      return module
    },
    loadAndInitialiseWasmInstance(path) {
      return original.loadAndInitialiseWasmInstance(
        basename(path) === filename ? wasm : path
      )
    },
  }
})
