import { readFile } from 'node:fs/promises'
import { beforeAll, expect, it } from 'vitest'
import { parse, resultIsOk } from '@src/lang/wasm'
import { loadAndInitialiseWasmInstance } from '@src/lang/wasmUtilsNode'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { evaluateVariables } from '@src/lib/kcl/execution/runtime'
import { createTestKclExecutionSettings } from '@src/lib/kcl/scene/executionSettingsTestUtils'
import { createSettings } from '@src/lib/settings/initialSettings'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { propertyChanges, readKclModel } from '@src/lib/ifcSpike/kcl'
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
  return readKclModel(state.variables)
}
it('reads a KCL-side variable rename and writes a tree reparent and tag edit back into executable skid source', async () => {
  const original = await readFile('spikes/ifc/utility-skid.kcl', 'utf8')
  const source = original
    .replace(/\brailA\b/g, (match, offset: number) =>
      original[offset - 1] === '"' ? match : 'leftRail'
    )
    .replace('Left skid rail', 'Léft frame rail')
  const items = await run(source)
  const beam = items.find((i) => i.id === 'railA')!
  expect(beam.name).toBe('Léft frame rail')
  expect(items).toHaveLength(26)
  expect(new Set(items.flatMap((i) => (i.body ? [i.body] : []))).size).toBe(12)
  expect(beam.body).toBeTruthy()
  expect(items.filter((i) => i.kind === 'Beam')).toHaveLength(4)
  const parsed = parse(source, wasm)
  if (parsed instanceof Error || !resultIsOk(parsed))
    throw new Error('Invalid test KCL')
  const edits = propertyChanges(source, parsed.program, items, {
    ...beam,
    parent: 'frame',
    tag: 'BM-TEST',
    properties: { Section: 'Test section' },
  })
  let updated = source
  for (const change of edits.toReversed())
    updated =
      updated.slice(0, change.from) + change.insert + updated.slice(change.to)
  expect(updated).toContain('body = leftRail')
  expect(updated.split('ifcPumpA = {')[0]).toBe(source.split('ifcPumpA = {')[0])
  expect(updated).toContain('children = [ifcRailA, ifcBeams]')
  expect(updated).toMatch(/children = \[\s*ifcRailB, ifcTieA, ifcTieB\]/)
  const rerun = await run(updated)
  expect(rerun.find((i) => i.id === beam.id)?.properties).toEqual({
    Section: 'Test section',
  })
  expect(
    ancestors(rerun.find((i) => i.id === 'railA')!, rerun).map((i) => i.tag)
  ).toEqual(['BW', 'UB-01', 'PKG-04', 'CW-40', 'ST-40', 'BM-TEST'])
})

it('reads computed KCL values and leaves their expressions under KCL editor control', async () => {
  const source = [
    'label = "Utility works"',
    'building = { id = "b", name = label, tag = "B", kind = "Building" }',
    'ifcModel = { id = "p", name = "Project", tag = "P", kind = "Project", children = [building] }',
  ].join('\n')
  const items = await run(source)
  const building = items[1]
  expect(building.name).toBe('Utility works')
  const parsed = parse(source, wasm)
  if (parsed instanceof Error || !resultIsOk(parsed))
    throw new Error('Invalid KCL')
  expect(() =>
    propertyChanges(source, parsed.program, items, {
      ...building,
      name: 'Replacement',
    })
  ).toThrow(/computed name/)
  const [edit] = propertyChanges(source, parsed.program, items, {
    ...building,
    properties: { System: 'Water' },
  })
  expect(
    (
      await run(
        source.slice(0, edit.from) + edit.insert + source.slice(edit.to)
      )
    )[1].properties
  ).toEqual({ System: 'Water' })
  await expect(
    run(source.replace('[building]', '[building, building]'))
  ).rejects.toThrow(/Duplicate IFC identity/)
  await expect(
    run(source.replace('name = label', 'body = label, name = label'))
  ).rejects.toThrow(/Expected a KCL solid/)
  await expect(
    run('// @ifc {}\nunused = { name = "Example" }')
  ).rejects.toThrow(/Define an ifcModel object/)
})
