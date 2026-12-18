import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { evaluateVariables } from '@src/lib/kcl/execution/runtime'
import { loadAndInitialiseWasmInstance } from '@src/lang/wasmUtilsNode'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createTestKclExecutionSettings } from '@src/lib/kcl/scene/executionSettingsTestUtils'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { parseGuide } from '@src/lib/assemblyInstructions/guide'

const fixture = resolve('e2e/fixtures/assembly-instructions')
const guideDir = join(fixture, 'instructions/engine')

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

it('references existing KCL parts in every authored placement', () => {
  const files = projectFiles()
  const guide = parseGuide(
    new Map(
      readdirSync(guideDir).map((name) => [
        name,
        readFileSync(join(guideDir, name), 'utf8'),
      ])
    )
  )
  if (guide instanceof Error) {
    throw guide
  }
  expect(guide.steps).toHaveLength(5)
  expect(files.has(resolve(guideDir, guide.assembly))).toBe(true)
  expect(readdirSync(guideDir).sort()).toEqual(
    ['guide.json', ...guide.steps.map((step) => step.file)].sort()
  )
  expect(
    guide.steps
      .flatMap((step) => step.blocks)
      .filter((block) => 'scene' in block)
  ).toHaveLength(7)
  const parts = new Set<string>()
  for (const step of guide.steps) {
    for (const block of step.blocks) {
      if ('scene' in block) {
        for (const { part } of block.scene.parts) {
          expect(files.has(join(fixture, part))).toBe(true)
          parts.add(part)
        }
      }
    }
  }
  expect(parts.size).toBe(7)
})
