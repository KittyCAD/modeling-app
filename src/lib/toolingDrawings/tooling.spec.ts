import { beforeAll, expect, it } from 'vitest'
import {
  layoutControlText,
  MBD_GLYPHS,
} from '@src/clientSideScene/localRenderer/mbd/layout'
import { evaluateVariables } from '@src/lib/kcl/execution/runtime'
import { sample } from '@src/lib/toolingDrawings/sample'
import {
  buildAssembly,
  projectedLabel,
} from '@src/lib/toolingDrawings/assembly'
import {
  editSheet,
  modelSnapshot,
  readSheet,
  evaluateSheet,
  type Sources,
} from '@src/lib/toolingDrawings/document'
import { project } from '@src/lib/kcl/drawings/mesh/project'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createTestKclExecutionSettings } from '@src/lib/kcl/scene/executionSettingsTestUtils'
import { createSettings } from '@src/lib/settings/initialSettings'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { loadWasm } from '@src/unitTestUtils'

let wasm: ModuleType
beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  wasm = await loadWasm()
}, 20000)
async function evaluate(files: Sources) {
  const settings = createTestKclExecutionSettings(() => createSettings())
  const output = await evaluateSheet(
    files,
    Promise.resolve(wasm),
    settings.configuration.peek(),
    new AbortController().signal
  )
  if (output instanceof Error) throw output
  return output
}
it('projects eight imported KCL assemblies as GLBs with closed cut loops and visible GD&T', async () => {
  const sheet = await evaluate(sample)
  expect(sheet.pairs.map((p) => p.letter).join('')).toEqual('ABCDEFGH')
  expect(sheet.width).toBeCloseTo(431.8)
  for (const pair of sheet.pairs) {
    expect(pair.labels.filter((l) => !l.flat)).toHaveLength(
      pair.profiles.length
    )
    expect(pair.labels.some((l) => l.flat)).toBe(
      ['C', 'G'].includes(pair.letter)
    )
    const built = await buildAssembly(pair.profiles)
    if (built instanceof Error) throw built
    const d = project(built.model, {
      direction: pair.direction,
      angle: 28,
      cut: 50,
      shade: false,
    })
    expect(d.caps.length, pair.name).toBe(pair.profiles.length)
    expect(d.visible.length).toBeGreaterThan(0)
    expect(
      projectedLabel(pair, pair.labels[0], d.depth, built.originZ)?.cx
    ).toBeCloseTo(-42)
  }
}, 20000)
it('round trips a move, depth and hatch through KCL and honors named view exceptions', async () => {
  const sheet = await evaluate(sample)
  const first = sheet.pairs[0]
  expect(first.file).toBe('hammer1.kcl')
  let files: Sources = {
    ...sample,
    'border.kcl': sample['border.kcl']
      .replace('TOOLING LAYOUT', 'SETUP REVIEW')
      .replace('REVISED GUIDE', 'NEW GUIDE'),
    'hammer1.kcl': sample['hammer1.kcl'].replace(
      'baseline = view::Visibility::Show, except = [faceCheck[0]]',
      'baseline = view::Visibility::Hide, except = [faceCheck[0]]'
    ),
  }
  for (const edit of [
    { field: 'depth', value: 42 },
    { field: 'hatch', value: false },
    { field: 'cutAt', at: [115, 41] },
  ] as const) {
    const next = editSheet(files, wasm, 0, first, edit)
    if (next instanceof Error) throw next
    files = next
  }
  const updated = await evaluate(files)
  expect(updated.titleBlock.rows[2].cells[2].value).toBe('SETUP REVIEW')
  expect(updated.revisions.entries[1][2]).toBe('NEW GUIDE')
  expect(updated.pairs[0]).toMatchObject({
    depth: 42,
    hatch: false,
    cutAt: [115, 41],
  })
  expect(updated.pairs[0].labels.some((l) => l.flat)).toBe(true)
  expect(updated.pairs[0].labels.map((l) => l.text)).not.toContain('H1-113-02')
  expect(updated.pairs[1]).toEqual(sheet.pairs[1])
  const calculated = {
    ...sample,
    'hammer1.kcl': sample['hammer1.kcl'].replace(
      'depth = 50',
      'depth = 25 * 2'
    ),
  }
  expect(
    editSheet(calculated, wasm, 0, first, { field: 'depth', value: 30 })
  ).toBeInstanceOf(Error)
}, 10000)

it('discovers and removes model annotations by face without a drawing label list', async () => {
  const station = sample['hammer1.kcl']
  const add = (text: string) =>
    station.replace(
      'faceCheck =',
      `
gdt::annotation(faces = [holder.body.sketch.tags.land], annotation = "${text}",
  framePlane = YZ, framePosition = [7, 9], fontSize = 3mm)
faceCheck =`
    )
  const withMark = await evaluate({ ...sample, 'hammer1.kcl': add('LAND-01') })
  const labels = withMark.pairs[0].labels
  expect(labels).toHaveLength(7)
  expect(labels.find((l) => l.text === 'LAND-01')).toMatchObject({
    radius: 9.4,
    z: -13.825,
    dy: 7,
    dz: 9,
  })
  expect(
    withMark.pairs.slice(1).flatMap((p) => p.labels.map((l) => l.text))
  ).not.toContain('LAND-01')
  const edited = await evaluate({ ...sample, 'hammer1.kcl': add('LAND-02') })
  expect(edited.pairs[0].labels.map((l) => l.text)).toContain('LAND-02')
  expect(edited.pairs[0].labels.map((l) => l.text)).not.toContain('LAND-01')
  const removed = await evaluate(sample)
  expect(removed.pairs[0].labels).toEqual(
    labels.filter((l) => l.text !== 'LAND-01')
  )
}, 15000)

it('projects all tool numbers from the same evaluated definitions used by Studio’s 3D MBD layout', async () => {
  const settings = createTestKclExecutionSettings(() => createSettings())
  const model = await evaluateVariables(
    modelSnapshot(sample),
    Promise.resolve(wasm),
    settings.configuration.peek(),
    new AbortController().signal
  )
  if (model instanceof Error) throw model
  const sheet = readSheet(model)
  if (sheet instanceof Error) throw sheet
  const modelLabels: string[] = []
  for (const item of model.artifactGraph.values()) {
    if (item.type !== 'gdtAnnotation' || item.consumed || !item.definition)
      continue
    const { kind } = item.definition
    if (kind.type !== 'featureControl' || kind.controlFrame) continue
    const label = layoutControlText(item.definition, kind)?.labels[0]
    if (label) modelLabels.push(label.text.replace(MBD_GLYPHS.quarterSpace, ''))
  }
  expect(modelLabels).toHaveLength(52)
  expect(
    sheet.pairs
      .flatMap((p) => p.labels.filter((l) => !l.flat).map((l) => l.text))
      .sort()
  ).toEqual(modelLabels.sort())
}, 10000)
