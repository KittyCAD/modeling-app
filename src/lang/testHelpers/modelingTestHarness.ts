import { App } from '@src/lib/app'
import { signal } from '@preact/signals-core'
import {
  createTestInteraction,
  createTestWasmRegistryItem,
} from '@src/unitTestUtils'

const testWasmRegistryItem = createTestWasmRegistryItem()

export function createModelingTestHarness(initialCode = ''): {
  app: App
  kclManager: ReturnType<typeof createTestInteraction>
} {
  const app = App.fromProvided({
    registryOverrides: [testWasmRegistryItem],
  })
  const kclManager = createTestInteraction(
    {
      fileOperations: app.fileOperations,
      wasmInstancePromise: app.wasmPromise,
      commandBar: app.commands.actor,
      engineCommandManager: app.engineCommandManager,
      rustContext: app.rustContext,
      project: signal(undefined),
    },
    initialCode
  )
  return { app, kclManager }
}
