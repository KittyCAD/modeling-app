import { beforeAll, expect, it } from 'vitest'
import { signal } from '@preact/signals-core'
import { createEditorDocument } from '@src/lib/editors/document'
import { sheetLayout, writeLayout } from '@src/lib/kcl/drawings/placement'
import { newView } from '@src/lib/kcl/drawings/mesh/views'
import { parse } from '@src/lang/wasm'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { evaluateVariables } from '@src/lib/kcl/execution/runtime'
import { createTestKclExecutionSettings } from '@src/lib/kcl/scene/executionSettingsTestUtils'
import { createSettings } from '@src/lib/settings/initialSettings'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { loadWasm } from '@src/unitTestUtils'

let wasm: ModuleType
beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  wasm = await loadWasm()
})

const source = `@settings(kclVersion = "4.0-preview", defaultLengthUnit = cm)
// Flange Ø106
sheet = drawing::standardSheet(size = drawing::SheetSize::IsoA3, orientation = drawing::SheetOrientation::Landscape)
assemblyLayout = drawing::sheetLayout(sheet, views = [
  drawing::place(view::Orientation::Front, at = [110mm, /* vertical */ 7cm], scale = 0.75),
  drawing::place(view::Orientation::Right, at = [8.5in, 5in], section = 50),
])`

async function evaluate(code: string) {
  const src = '/main.kcl'
  const settings = createTestKclExecutionSettings(() => createSettings())
  const output = await evaluateVariables(
    { src, files: new Map([[src, new TextEncoder().encode(code)]]) },
    Promise.resolve(wasm),
    settings.configuration.peek(),
    new AbortController().signal
  )
  if (output instanceof Error) throw output
  const parsed = parse(code, wasm)
  if (parsed instanceof Error || !parsed.program)
    throw new Error('Failed to parse placement')
  return { source: code, variables: output.variables, program: parsed.program }
}

const paper = { width: 420, height: 297, name: 'ISO A3', page: '1 / 1' }

async function bind(code: string, sheet = 'sheet') {
  const layout = sheetLayout(await evaluate(code), sheet, paper)
  if (layout instanceof Error) throw layout
  const views = layout.entries.map((entry) => entry.view)
  const { document } = createEditorDocument(code)
  const editor = {
    ...document,
    get state() {
      return document.state
    },
    readOnly: signal(false),
  }
  return { editor, layout, views }
}

it('round trips a move through the real KCL evaluator and editor as one history entry', async () => {
  const { editor, layout, views } = await bind(source)
  expect(views[0]).toMatchObject({ direction: 'Front', scale: 0.75, cut: null })
  expect(views[0].x * paper.width).toBeCloseTo(110)
  expect(views[0].y * paper.height).toBeCloseTo(70)
  expect(views[1].x * paper.width).toBeCloseTo(215.9)
  expect(views[1]).toMatchObject({ direction: 'Right', cut: 50, scale: null })
  const moved = { ...views[0], x: 123.45 / paper.width, y: 82 / paper.height }
  expect(writeLayout(editor, layout, [moved, views[1]])).toBeUndefined()
  const after = source.replace('110mm', '123.45mm').replace('7cm', '8.2cm')
  expect(editor.contents.peek()).toEqual(after)
  const next = await bind(after)
  expect(next.views[0].x * paper.width).toBeCloseTo(123.45)
  expect(next.views[0].y * paper.height).toBeCloseTo(82)
  expect(editor.undo()).toBe(true)
  expect(editor.contents.peek()).toEqual(source)
  expect(editor.undo()).toBe(false)
  expect(editor.redo()).toBe(true)
  expect(editor.contents.peek()).toEqual(after)
})

it('renders parameterized KCL but never writes over a formula or stale text', async () => {
  const code = source.replace('110mm', '55mm * 2')
  const { editor, layout, views } = await bind(code)
  expect(views[0].x * paper.width).toBeCloseTo(110)
  expect(
    writeLayout(editor, layout, [{ ...views[0], x: 0.4 }, views[1]])
  ).toBeInstanceOf(Error)
  expect(editor.contents.peek()).toBe(code)
  editor.dispatch({ changes: { from: 0, insert: '// another edit\n' } })
  expect(
    writeLayout(editor, layout, [views[0], { ...views[1], y: 0.5 }])
  ).toBeInstanceOf(Error)
  expect(editor.contents.peek()).toBe('// another edit\n' + code)
})

it('creates a layout only on first edit and isolates same-sized sheets by name', async () => {
  const code =
    source +
    '\n' +
    source.split('\n')[2].replace('sheet = ', 'detail = ') +
    '\ndetailLayout = 1'
  const { editor, layout } = await bind(code, 'detail')
  expect(layout.found).toBe(false)
  const iso = newView(0, 'Isometric')
  editor.readOnly.value = true
  expect(writeLayout(editor, layout, [iso])).toBeInstanceOf(Error)
  expect(editor.contents.peek()).toBe(code)
  editor.readOnly.value = false
  expect(writeLayout(editor, layout, [iso])).toBeUndefined()
  expect(editor.contents.peek()).toContain(
    'detailLayout2 = drawing::sheetLayout(detail'
  )
  const detail = await bind(editor.contents.peek(), 'detail')
  expect(detail.views).toEqual([iso])
  const primary = await bind(editor.contents.peek())
  expect(primary.views).toHaveLength(2)
})

it('updates scale, orientation, section, and view membership in the shared list', async () => {
  const { editor, layout, views } = await bind(source)
  const front = { ...views[0], scale: null, cut: 35 }
  const top = { ...views[1], direction: 'Top' as const, cut: null, scale: 2 }
  const iso = newView(2, 'Isometric')
  expect(writeLayout(editor, layout, [front, top, iso])).toBeUndefined()
  const next = await bind(editor.contents.peek())
  expect(next.views).toEqual([front, top, iso])
  expect(writeLayout(next.editor, next.layout, [front, iso])).toBeUndefined()
  const last = await bind(next.editor.contents.peek())
  expect(last.views.map((v) => v.direction)).toEqual(['Front', 'Isometric'])
})

it('accepts consecutive drops before execution finishes without merging undo steps', async () => {
  const { editor, layout, views } = await bind(source)
  const first = { ...views[0], x: 112.25 / paper.width }
  const second = { ...views[1], y: (6.25 * 25.4) / paper.height }
  expect(writeLayout(editor, layout, [first, views[1]])).toBeUndefined()
  expect(writeLayout(editor, layout, [first, second])).toBeUndefined()
  const after = source.replace('110mm', '112.25mm')
  expect(editor.contents.peek()).toBe(after.replace('5in]', '6.25in]'))
  expect(editor.undo()).toBe(true)
  expect(editor.contents.peek()).toBe(after)
  expect(editor.undo()).toBe(true)
  expect(editor.contents.peek()).toBe(source)
})
