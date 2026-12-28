import { parse, resultIsOk } from '@src/lang/wasm'
import { loadAndInitialiseWasmInstance } from '@src/lang/wasmUtilsNode'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { evaluateVariables } from '@src/lib/kcl/execution/runtime'
import { createTestKclExecutionSettings } from '@src/lib/kcl/scene/executionSettingsTestUtils'
import fixture from '@src/lib/modelTree/fixtures/two-beams.kcl?raw'
import { propertyChanges, readKclModel } from '@src/lib/modelTree/kcl'
import { ancestors, partsUnder } from '@src/lib/modelTree/model'
import { createSettings } from '@src/lib/settings/initialSettings'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { assert, beforeAll, expect, it } from 'vitest'

let wasm: ModuleType
beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  wasm = await loadAndInitialiseWasmInstance(
    'rust/kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm'
  )
})
async function run(source: string) {
  const src = '/model/main.kcl'
  const state = await evaluateVariables(
    { src, files: new Map([[src, new TextEncoder().encode(source)]]) },
    Promise.resolve(wasm),
    createTestKclExecutionSettings(() => createSettings()).configuration.peek(),
    new AbortController().signal
  )
  if (state instanceof Error) {
    throw state
  }
  return readKclModel(state.variables)
}
it('reads KCL edits and writes tag, property and parent changes back to the source', async () => {
  const source = fixture
    .replaceAll('leftBody', 'renamedBody')
    .replace('Left rail', 'Léft rail')
  const items = await run(source)
  const beam = items.find((i) => i.id === 'left')
  assert.isDefined(beam)
  const assembly = items.find((i) => i.id === 'members')
  assert.isDefined(assembly)
  const beams = items.filter((i) => i.kind === 'Beam')
  expect(beam.name).toBe('Léft rail')
  expect(beams).toHaveLength(2)
  expect(new Set(beams.map((i) => i.body)).size).toBe(2)
  expect(partsUnder([assembly], items)).toEqual(beams)

  const parsed = parse(source, wasm)
  if (parsed instanceof Error || !resultIsOk(parsed)) {
    throw new Error('Invalid test KCL')
  }
  const edits = propertyChanges(source, parsed.program, items, {
    ...beam,
    parent: 'frame',
    tag: 'BM-TEST',
    properties: { Section: 'Test section' },
  })
  let updated = source
  for (const change of edits.toReversed()) {
    updated =
      updated.slice(0, change.from) + change.insert + updated.slice(change.to)
  }
  expect(updated.split('leftRail = {')[0]).toBe(source.split('leftRail = {')[0])
  expect(updated).toContain('body = renamedBody')
  expect(updated).toContain('children = [leftRail, members]')

  const rerun = await run(updated)
  const moved = rerun.find((i) => i.id === 'left')
  assert.isDefined(moved)
  expect(moved.properties).toEqual({ Section: 'Test section' })
  expect(ancestors(moved, rerun).map((i) => i.tag)).toEqual([
    'P',
    'H',
    'F',
    'BM-TEST',
  ])
  expect(rerun.find((i) => i.id === 'right')?.parent).toBe('members')
})

it('checks trimmed property names when reading a hand-edited KCL array', async () => {
  const pair = '{ key = "Section", value = "Round" }'
  await expect(
    run(
      fixture.replace(pair, `${pair}, { key = " Section ", value = "Square" }`)
    )
  ).rejects.toThrow('Duplicate property Section')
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
  if (parsed instanceof Error || !resultIsOk(parsed)) {
    throw new Error('Invalid KCL')
  }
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
