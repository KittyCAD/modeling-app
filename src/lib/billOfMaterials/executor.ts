import type { ReadonlySignal } from '@preact/signals-core'
import {
  defineExecutorCapability,
  type ExecutorRunContext,
} from '@src/lib/executors/registry/contract'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'

export function createBillOfMaterialsCapability(
  wasm: ReadonlySignal<Promise<ModuleType> | undefined>
) {
  return defineExecutorCapability({
    id: 'kcl.bill-of-materials',
    matches: '.kcl',
    revision: wasm,
    async execute(contents: string, { signal }: ExecutorRunContext) {
      const promise = wasm.peek()
      if (!promise) return new Error('Waiting for the KCL parser…')
      const [parser, { parseBillOfMaterials }] = await Promise.all([
        promise,
        import('@src/lib/billOfMaterials/billOfMaterials'),
      ])
      signal.throwIfAborted()
      return parseBillOfMaterials(contents, parser)
    },
  })
}

export type BillOfMaterialsCapability = ReturnType<
  typeof createBillOfMaterialsCapability
>
