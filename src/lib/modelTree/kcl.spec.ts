import { createEditorDocument } from '@src/lib/editors/document'
import { EditorState } from '@codemirror/state'
import { parse, resultIsOk } from '@src/lang/wasm'
import { loadAndInitialiseWasmInstance } from '@src/lang/wasmUtilsNode'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { evaluateVariables } from '@src/lib/kcl/execution/runtime'
import { createTestKclExecutionSettings } from '@src/lib/kcl/scene/executionSettingsTestUtils'
import fixture from '@src/lib/modelTree/fixtures/two-beams.kcl?raw'
import {
  propertyChanges,
  readKclModel,
  type SourceChange,
} from '@src/lib/modelTree/kcl'
import { indexModel } from '@src/lib/modelTree/model'
import starter from '@src/lib/modelTree/starter.kcl?raw'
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
function applyChanges(source: string, edits: SourceChange[]) {
  const editor = EditorState.create({ doc: source })
  const changes = editor.changes(edits)
  const updated = changes.apply(editor.doc)
  expect(changes.invert(editor.doc).apply(updated).toString()).toBe(source)
  return updated.toString()
}

async function editBeam(source: string) {
  const items = await run(source)
  // The KCL runtime parses decoded bytes, while the editor keeps the BOM.
  const parsed = parse(
    new TextDecoder().decode(new TextEncoder().encode(source)),
    wasm
  )
  assert(!(parsed instanceof Error) && resultIsOk(parsed))
  const beam = items.find((i) => i.id === 'left')
  assert.isDefined(beam)
  return (fields: Partial<typeof beam>, keys?: Map<string, string>) =>
    applyChanges(
      source,
      propertyChanges(
        source,
        parsed.program,
        items,
        { ...beam, ...fields },
        keys
      )
    )
}

it('keeps edits on the right literal after a byte order mark and Unicode text', async () => {
  const source = `\uFEFF${fixture.replace('Left rail', 'Räl 🛠')}`
  const edit = await editBeam(source)
  const updated = edit({ tag: 'B3' })
  expect(updated).toBe(source.replace('"B1"', '"B3"'))
  expect((await run(updated)).find((i) => i.id === 'left')?.tag).toBe('B3')
})

it('preserves extra KCL fields and comments when editing a property', async () => {
  const linked = fixture.replace(
    'value = "Round"',
    'value = "Round", /* linked */ unit = "mm"'
  )
  const source = `${linked}\nunit = leftRail.properties[0].unit\n`
  const edit = await editBeam(source)
  const updated = edit({ properties: { Section: 'Square' } })
  expect(updated).toBe(source.replace('"Round"', '"Square"'))
  expect((await run(updated)).find((i) => i.id === 'left')?.properties).toEqual(
    { Section: 'Square' }
  )
})

it('tracks retained KCL fields through a simultaneous removal, rename and addition', async () => {
  const source = fixture.replace(
    'value = "Round" }',
    'value = "Round", unit = "mm" }, /* , */ {key = "Finish", value = "Raw"}'
  )
  const edit = await editBeam(source)
  const properties = { Profile: 'Square', Colour: 'Red' }
  const updated = edit({ properties }, new Map([['Section', 'Profile']]))
  expect(updated).toContain('unit = "mm"')
  expect(updated).toContain('/* , */')
  expect((await run(updated)).find((i) => i.id === 'left')?.properties).toEqual(
    properties
  )
  const cases: Record<string, string>[] = [{}, { Length: '8' }]
  for (const replacements of cases) {
    const replaced = edit({ properties: replacements }, new Map())
    expect(
      (await run(replaced)).find((i) => i.id === 'left')?.properties
    ).toEqual(replacements)
  }
})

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
  expect(indexModel(items).partsUnder([assembly])).toEqual(beams)

  const parsed = parse(source, wasm)
  if (parsed instanceof Error || !resultIsOk(parsed)) {
    throw new Error('Invalid test KCL')
  }
  expect(() =>
    propertyChanges(source.replace('"B1"', '"Z9"'), parsed.program, items, {
      ...beam,
      tag: 'X',
    })
  ).toThrow('The tree has changed')
  const edits = propertyChanges(source, parsed.program, items, {
    ...beam,
    parent: 'frame',
    tag: 'BM-TEST',
    properties: { Section: 'Test section' },
  })
  const updated = applyChanges(source, edits)
  expect(updated.split('leftRail = {')[0]).toBe(source.split('leftRail = {')[0])
  const editor = createEditorDocument(source)
  try {
    editor.document.dispatch({ changes: edits })
    expect(editor.document.contents.peek()).toBe(updated)
    expect(editor.document.undo()).toBe(true)
    expect(editor.document.contents.peek()).toBe(source)
  } finally {
    editor.dispose()
  }
  expect(updated).toContain('body = renamedBody')
  expect(updated).toContain('children = [leftRail, members]')

  const rerun = await run(updated)
  const moved = rerun.find((i) => i.id === 'left')
  assert.isDefined(moved)
  expect(moved.properties).toEqual({ Section: 'Test section' })
  expect(
    indexModel(rerun)
      .ancestors(moved)
      .map((i) => i.tag)
  ).toEqual(['P', 'H', 'F', 'BM-TEST'])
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

it.each(['0.0000001', '-0.00000012345678901234566', '1000000000000000000000'])(
  'writes %s as a plain decimal that round-trips through KCL',
  async (decimal) => {
    const source = fixture.replace('value = "Round"', 'value = 1.25')
    const edit = await editBeam(source)
    const value = Number(decimal)
    const updated = edit({ properties: { Section: value } })
    expect(updated).toBe(source.replace('1.25', decimal))
    const beam = (await run(updated)).find((item) => item.id === 'left')
    expect(beam?.properties?.Section).toBe(value)
  }
)

it('refuses ambiguous children instead of editing the wrong beam', async () => {
  const edit = await editBeam(
    fixture.replace(
      'children = [leftRail, rightRail]',
      'children = [rightRail, leftRail], children = [leftRail, rightRail]'
    )
  )
  expect(() => edit({ tag: 'B3' })).toThrow(/duplicate children/)
})

it('leaves wrapped source ranges to the KCL editor', async () => {
  const number = await editBeam(fixture.replace('"Round"', '-(1.25)'))
  expect(() => number({ properties: { Section: 0.0000001 } })).toThrow(
    /KCL editor/
  )
  const pair = '{ key = "Section", value = "Round" }'
  const wrapped = await editBeam(fixture.replace(pair, `(${pair})`))
  expect(() => wrapped({ properties: {} })).toThrow(/KCL editor/)
  expect(() =>
    wrapped({ properties: { Section: 'Round', Grade: 'A' } })
  ).toThrow(/KCL editor/)
  const child = await editBeam(fixture.replace('[leftRail,', '[(leftRail),'))
  expect(() => child({ parent: 'frame' })).toThrow(/KCL editor/)
})

it('keeps explicit count units across positive and negative edits', async () => {
  const source = fixture.replace('"Round"', '1.25_')
  const edit = await editBeam(source)
  const updated = edit({ properties: { Section: -2.5 } })
  expect(updated).toBe(source.replace('1.25_', '-2.5_'))
  const again = await editBeam(updated)
  expect(again({ properties: { Section: 1.25 } })).toBe(source)
})

it('keeps number and boolean properties typed when editing KCL', async () => {
  const source = fixture.replace(
    'value = "Round" }',
    'value = 1.25 }, { key = "Standby", value = true }'
  )
  const edit = await editBeam(source)
  const updated = edit({ properties: { Section: -2.5, Standby: false } })
  const beam = (await run(updated)).find((i) => i.id === 'left')
  expect(beam?.properties).toEqual({ Section: -2.5, Standby: false })
  const changed = await editBeam(updated)
  expect(changed({ properties: { Section: 1.25, Standby: true } })).toBe(source)
  await expect(run(source.replace('1.25', '1.25mm'))).rejects.toThrow(
    'unitless'
  )
})

it('executes the in-app starter as an editable project with a single pump', async () => {
  const items = await run(starter)
  expect(items.map((i) => i.kind)).toEqual(['Project', 'Building', 'Pump'])
  expect(items[2].properties).toEqual({ Standby: false })
  expect(items[2].body).toBeTruthy()
})
