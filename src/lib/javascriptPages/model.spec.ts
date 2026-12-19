import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { evaluateVariables } from '@src/lib/kcl/execution/runtime'
import { loadAndInitialiseWasmInstance } from '@src/lang/wasmUtilsNode'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createTestKclExecutionSettings } from '@src/lib/kcl/scene/executionSettingsTestUtils'
import { createTestSettings } from '@src/lib/kcl/testFixtures'

const fixture = resolve('e2e/fixtures/javascript-pages')

function projectFiles() {
  return new Map(
    readdirSync(fixture)
      .filter((name) => name.endsWith('.kcl'))
      .map((name) => [join(fixture, name), readFileSync(join(fixture, name))])
  )
}

it('evaluates the engine and its KCL part imports offline', async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const wasm = loadAndInitialiseWasmInstance(
    'rust/kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm'
  )
  const settings = createTestSettings()
  const configuration = createTestKclExecutionSettings(() =>
    settings.current.peek()
  ).configuration.peek()
  const model = await evaluateVariables(
    { src: join(fixture, 'engine.kcl'), files: projectFiles() },
    wasm,
    configuration,
    new AbortController().signal
  )
  if (model instanceof Error) {
    throw model
  }
  expect(model.variables.engine).toBeDefined()
})
