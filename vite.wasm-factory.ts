import ts from 'typescript-eslint-typescript'
import type { Plugin } from 'vite'

/** Keep wasm-bindgen's module globals private to each native runtime. */
export function wasmFactory(): Plugin {
  return {
    name: 'wasm-bindgen-factory',
    enforce: 'pre',
    transform(source, id) {
      if (!id.endsWith('?wasm-factory')) return
      const { outputText } = ts.transpileModule(source, {
        fileName: id,
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ESNext,
        },
      })
      return {
        code: `export default function createWasmBindings() {
const exports = {};
${outputText}
return exports;
}`,
        map: null,
      }
    },
  }
}
