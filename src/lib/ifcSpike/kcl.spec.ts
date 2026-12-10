import { readFile } from 'node:fs/promises'
import { beforeAll, expect, it } from 'vitest'
import { loadAndInitialiseWasmInstance } from '@src/lang/wasmUtilsNode'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { evaluateVariables } from '@src/lib/kcl/execution/runtime'
import { createTestKclExecutionSettings } from '@src/lib/kcl/scene/executionSettingsTestUtils'
import { createSettings } from '@src/lib/settings/initialSettings'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { readKclModel } from '@src/lib/ifcSpike/kcl'
import { ancestors } from '@src/lib/ifcSpike/model'

let wasm: ModuleType
beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  wasm = await loadAndInitialiseWasmInstance(
    'rust/kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm'
  )
})
async function run(source: string) {
  const src = '/model/skid.kcl'
  const state = await evaluateVariables(
    { src, files: new Map([[src, new TextEncoder().encode(source)]]) },
    Promise.resolve(wasm),
    createTestKclExecutionSettings(() => createSettings()).configuration.peek(),
    new AbortController().signal
  )
  if (state instanceof Error) throw state
  return readKclModel(source, state.variables)
}

it('binds comment annotations to executed solids and rewrites only the edited comment', async () => {
  const sample = await readFile('spikes/ifc/utility-skid.kcl', 'utf8')
  const source = sample
    .replace('railA = beam(', 'leftRail = beam(')
    .replace('"body":"railA"', '"body":"leftRail"')
    .replace('Left skid rail', 'Léft frame rail')
    .replaceAll('\n', '\r\n')
  const tree = await run(source)
  expect(tree.items).toHaveLength(26)
  const beams = tree.items.filter((i) => i.kind === 'Beam')
  expect(new Set(beams.map((i) => i.body)).size).toBe(4)
  const beam = tree.items.find((i) => i.id === 'railA')!
  expect(beam.body).toBeTruthy()
  expect(beam.name).toBe('Léft frame rail')
  expect(tree.edit(beam)).toBeUndefined()
  const change = tree.edit({
    ...beam,
    parent: 'frame',
    tag: 'BM-TEST',
    properties: { Section: 'Demo' },
  })!
  expect(JSON.parse(change.insert)).toMatchObject({
    id: 'railA',
    body: 'leftRail',
    tag: 'BM-TEST',
    parent: 'frame',
  })
  const updated =
    source.slice(0, change.from) + change.insert + source.slice(change.to)
  const changedLines = updated
    .split('\r\n')
    .filter((line, index) => line !== source.split('\r\n')[index])
  expect(changedLines).toEqual(['// @ifc ' + change.insert])
  const rerun = await run(updated)
  const edited = rerun.items.find((i) => i.id === 'railA')!
  expect(edited.properties).toEqual({ Section: 'Demo' })
  expect(ancestors(edited, rerun.items).map((i) => i.tag)).toEqual([
    'BW',
    'UB-01',
    'PKG-04',
    'CW-40',
    'ST-40',
    'BM-TEST',
  ])
})

it('reads only line comments and reports malformed tags or missing solids', () => {
  const root = '// @ifc {"kind":"Project","id":"p","tag":"P","name":"Project"}'
  const source = [root, '/*', root, '*/', 'text = "// @ifc {}"'].join('\n')
  expect(readKclModel(source, {}).items).toHaveLength(1)
  expect(() => readKclModel(root + '\n// @ifc {', {})).toThrow(/line 2/)
  const missing =
    '// @ifc {"id":"rail","parent":"p","kind":"Beam","name":"Rail","tag":"B","body":"rail"}'
  expect(() => readKclModel(root + '\n' + missing, {})).toThrow(
    /solid named rail/
  )
})
