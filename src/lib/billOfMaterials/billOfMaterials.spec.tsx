import '@src/lib/projectSession/next/testFeature'
import { readFileSync } from 'node:fs'
import { signal } from '@preact/signals-core'
import { assertParse } from '@src/lang/wasm'
import { initialiseWasmNode } from '@src/lang/wasmUtilsNode'
import { billOfMaterials } from '@src/lib/billOfMaterials/billOfMaterials'
import BillOfMaterialsView from '@src/lib/billOfMaterials/BillOfMaterialsView'
import editorsExtension from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { presentation, requireSuccess } from '@src/lib/editors/testViews'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { Registry } from 'plankton'
import { beforeAll, expect, it, vi } from 'vitest'

let wasm: ModuleType
beforeAll(async () => {
  wasm = await initialiseWasmNode()
})

function report(code: string) {
  const { parts, total } = billOfMaterials(assertParse(code, wasm))
  return {
    quantities: Object.fromEntries(
      parts.map(({ file, quantity }) => [file, quantity])
    ),
    total,
  }
}

const benchRoller = readFileSync(
  'public/kcl-samples/bench-roller/main.kcl',
  'utf8'
)
const carWheel = readFileSync(
  'public/kcl-samples/car-wheel-assembly/main.kcl',
  'utf8'
)

it('counts five Bench Roller parts and updates only the bracket when it is cloned', () => {
  const quantities = {
    'base-plate.kcl': 1,
    'support-bracket.kcl': 2,
    'idler-roller.kcl': 1,
    'axle-pin.kcl': 1,
    'spacer-collar.kcl': 1,
  }
  expect(report(benchRoller)).toEqual({ quantities, total: 6 })
  expect(report(benchRoller + '\nspare = clone(bracket)')).toEqual({
    quantities: { ...quantities, 'support-bracket.kcl': 3 },
    total: 7,
  })
})

it('groups aliases and both path separators under the parent name of main.kcl', () => {
  const code = String.raw`@settings(kclVersion = 3.0)
import "nested\bar\main.kcl"
import "./nested/bar/main.kcl" as spare
firstCopy = clone(bar)
secondCopy = clone(spare)`
  expect(billOfMaterials(assertParse(code, wasm))).toEqual({
    parts: [{ file: 'nested/bar/main.kcl', name: 'bar', quantity: 3 }],
    total: 3,
  })
})

it.each(['patternLinear3d', 'patternCircular3d'])(
  'includes the seed once in %s and follows aliases, transforms and indexed clones',
  (pattern) => {
    const options =
      pattern === 'patternLinear3d' ? 'distance = 10mm' : 'center = [0, 0, 0]'
    expect(
      report(
        `@settings(kclVersion = 3.0)
import "plate.kcl"
alias = plate
n = 4
row = alias |> ${pattern}(instances = n, axis = X, ${options})
extraRow = clone(row) |> translate(x = 5mm)
single = clone(extraRow[0])[0]`
      )
    ).toEqual({ quantities: { 'plate.kcl': 9 }, total: 9 })
  }
)

it('excludes a module used only for dimensions', () => {
  expect(
    report(
      `@settings(kclVersion = 3.0)
import "dimensions.kcl" as dims
import "plate.kcl"
plate |> translate(x = dims::width)`
    )
  ).toEqual({ quantities: { 'plate.kcl': 1 }, total: 1 })
})

it('never substitutes a local number for a qualified pattern count', () => {
  expect(
    report(
      `@settings(kclVersion = 3.0)
import "dimensions.kcl" as dims
import "plate.kcl"
n = 2
row = patternLinear3d(plate, instances = dims::n, distance = 10mm, axis = X)
extra = clone(plate)`
    )
  ).toEqual({ quantities: { 'plate.kcl': null }, total: null })
})

it.each([
  ['import "helpers.kcl" as helpers', 'helpers::clone(plate)'],
  ['import copy as clone from "helpers.kcl"', 'clone(plate)'],
  ['import * from "helpers.kcl"', 'clone(plate)'],
])('treats a clone supplied by %s as unresolved', (helper, expression) => {
  expect(
    report(`@settings(kclVersion = 3.0)
${helper}
import "plate.kcl"
extra = ${expression}`)
  ).toEqual({ quantities: { 'plate.kcl': null }, total: null })
})

it('marks a captured part unknown when a helper runs inside a transform argument', () => {
  expect(
    report(`@settings(kclVersion = 3.0)
import "plate.kcl"
import "pin.kcl"
fn offset() {
  spare = clone(pin)
  return 5mm
}
plate |> translate(x = offset())`)
  ).toEqual({ quantities: { 'plate.kcl': 1, 'pin.kcl': null }, total: null })
})

it('marks a BOM partial when a named part is used alongside a whole-file part', () => {
  expect(
    report(`@settings(kclVersion = 3.0)
import bolt from "fasteners.kcl"
import "plate.kcl"
bolt
plate`)
  ).toEqual({ quantities: { 'plate.kcl': 1 }, total: null })
})

it('shows the same unknown lug quantity and omits the total on screen and in print', async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const registry = new Registry()
  const print = vi.fn()
  vi.stubGlobal('print', print)
  try {
    await registry.configure([editorsExtension])
    const editors = registry.required(editorsService)
    const editor = requireSuccess(
      editors.openEditor('/assembly/main.kcl', benchRoller)
    )
    await act(async () => {
      render(
        <BillOfMaterialsView
          editor={editor}
          instance={presentation(editors, editor)}
          active
          context={signal(Promise.resolve(wasm))}
        />
      )
    })
    const view = screen.getByRole('region', { name: 'Bill of materials' })
    expect(within(view).getByText('5 parts · 6 pieces')).toBeTruthy()
    act(() => {
      editor.dispatch({
        changes: { from: 0, to: benchRoller.length, insert: carWheel },
      })
    })
    fireEvent.click(within(view).getByRole('button', { name: 'Print BOM' }))
    expect(print).toHaveBeenCalledOnce()
    for (const surface of [
      view,
      screen.getByRole('article', { hidden: true }),
    ]) {
      const sheet = within(surface)
      expect(sheet.getByText('Partial BOM.')).toBeTruthy()
      expect(sheet.getAllByRole('row', { hidden: true })).toHaveLength(5)
      const lug = sheet.getByText('lug-nut.kcl').closest('tr')!
      expect(within(lug).getByText('Unknown')).toBeTruthy()
      expect(sheet.getAllByText('1')).toHaveLength(3)
      expect(sheet.queryByText(/\bpieces?\b/i)).toBeNull()
    }
  } finally {
    cleanup()
    vi.unstubAllGlobals()
    await registry.dispose()
  }
})
