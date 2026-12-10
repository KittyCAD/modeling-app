/// <reference types="react-scripts" />

declare module '@rust/kcl-wasm-lib/pkg/kcl_wasm_lib?wasm-factory' {
  import type * as NativeModule from '@rust/kcl-wasm-lib/pkg/kcl_wasm_lib'
  export default function createWasmBindings(): typeof NativeModule
}
