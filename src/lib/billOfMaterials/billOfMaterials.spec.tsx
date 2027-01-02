import { readFileSync } from 'node:fs'
import { signal } from '@preact/signals-core'
import { assertParse } from '@src/lang/wasm'
import { initialiseWasmNode } from '@src/lang/wasmUtilsNode'
import { billOfMaterials } from '@src/lib/billOfMaterials/billOfMaterials'
import bomPlugin from '@src/lib/billOfMaterials/registry'
import {
  diagnosticSources,
  type FileDiagnostic,
} from '@src/lib/editorProblems/registry/contract'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { area } from '@src/lib/workspaces/presets'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { WorkspaceHost } from '@src/lib/workspaces/WorkspaceHost'
import executorsExtension from '@src/lib/executors/registry'
import {
  executorCapabilityFacet,
  executorsService,
} from '@src/lib/executors/registry/contract'
import { provideWasmPromise } from '@src/registry/contracts/wasm'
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
import { contribute, plugins, provide, Registry } from 'plankton'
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

const carWheel = readFileSync(
  'public/kcl-samples/car-wheel-assembly/main.kcl',
  'utf8'
)

it('counts five imported parts and updates only the cloned bracket', () => {
  const assembly = `@settings(kclVersion = 3.0)
import "base-plate.kcl" as basePlate
import "support-bracket.kcl" as bracket
import "idler-roller.kcl" as roller
import "axle-pin.kcl" as axle
import "spacer-collar.kcl" as spacer
rightBracket = clone(bracket) |> translate(x = 27mm)`
  const quantities = {
    'base-plate.kcl': 1,
    'support-bracket.kcl': 2,
    'idler-roller.kcl': 1,
    'axle-pin.kcl': 1,
    'spacer-collar.kcl': 1,
  }
  expect(report(assembly)).toEqual({ quantities, total: 6 })
  expect(report(assembly + '\nspare = clone(bracket)')).toEqual({
    quantities: { ...quantities, 'support-bracket.kcl': 3 },
    total: 7,
  })
})

it('shows an empty BOM for a modeled part with no imports', () => {
  const part = readFileSync('public/kcl-samples/bracket/main.kcl', 'utf8')
  expect(report(part)).toEqual({ quantities: {}, total: 0 })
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

it.each([
  ['patternLinear3d', 'distance = 10mm'],
  ['patternCircular3d', 'center = [0, 0, 0]'],
])(
  'limits %s instances to a u32 but allows a larger BOM total',
  (pattern, options) => {
    const assembly = (instances: number) =>
      report(`@settings(kclVersion = 3.0)
import "plate.kcl"
import "tab.kcl"
row = ${pattern}(plate, instances = ${instances}, axis = X, ${options})`)

    expect(assembly(4_294_967_295)).toEqual({
      quantities: { 'plate.kcl': 4_294_967_295, 'tab.kcl': 1 },
      total: 4_294_967_296,
    })
    expect(assembly(4_294_967_296)).toEqual({
      quantities: { 'plate.kcl': null, 'tab.kcl': 1 },
      total: null,
    })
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

it('counts named parts and their clones without counting imported dimensions', () => {
  expect(
    report(`@settings(kclVersion = 3.0)
import plate, plateThickness from "plate.kcl"
import holeOffsetX, holeOffsetY from "plateInterface.kcl"
import bolt from "bolt.kcl"

mountingPlate = appearance(plate, color = "#c6c9cd")
polishedBolt = appearance(bolt, color = "#c6c9cd")
first = translate(polishedBolt, x = -holeOffsetX, y = -holeOffsetY, z = plateThickness)
second = clone(first) |> translate(x = 2 * holeOffsetX)
third = clone(first) |> translate(y = 2 * holeOffsetY)
fourth = clone(first) |> translate(x = 2 * holeOffsetX, y = 2 * holeOffsetY)

import bracket from "bracket.kcl"
polishedBracket = appearance(bracket, color = "#c6c9cd")
farBracket = clone(polishedBracket)
  |> rotate(axis = Z, angle = 180deg)
  |> translate(y = holeOffsetY)
nearBracket = translate(polishedBracket, y = -holeOffsetY)`)
  ).toEqual({
    quantities: { 'plate.kcl': 1, 'bolt.kcl': 4, 'bracket.kcl': 2 },
    total: 7,
  })
})

it('groups aliases of the same export and separates parts from the same file', () => {
  const code = `@settings(kclVersion = 3.0)
import bolt as fastener, nut, pitch, unused from "hardware.kcl"
import bolt as spare from "hardware.kcl"
spacing = pitch
fastener |> translate(x = spacing)
copy = clone(spare)
nut |> patternLinear3d(instances = 3, distance = spacing, axis = X)`
  expect(billOfMaterials(assertParse(code, wasm))).toEqual({
    parts: [
      { file: 'hardware.kcl', name: 'bolt', quantity: 2 },
      { file: 'hardware.kcl', name: 'nut', quantity: 3 },
    ],
    total: 5,
  })
})

it('avoids counting the same geometry twice across whole-file and named imports', () => {
  const code = `@settings(kclVersion = 3.0)
import "bolt.kcl" as original
import bolt from "bolt.kcl"
extra = clone(bolt)`
  expect(billOfMaterials(assertParse(code, wasm))).toEqual({
    parts: [{ file: 'bolt.kcl', name: 'bolt', quantity: null }],
    total: null,
  })
})

it('keeps a named part with an unresolved pattern count in a partial BOM', () => {
  expect(
    report(`@settings(kclVersion = 3.0)
import bolt, boltCount from "hardware.kcl"
bolt |> patternLinear3d(instances = boltCount, distance = 10mm, axis = X)`)
  ).toEqual({ quantities: { 'hardware.kcl': null }, total: null })
})

it('marks a BOM partial when a named value has no identifiable geometry use', () => {
  expect(
    report(`@settings(kclVersion = 3.0)
import bolt from "fasteners.kcl"
import "plate.kcl"
bolt
plate`)
  ).toEqual({ quantities: { 'plate.kcl': 1 }, total: null })
})

it('shares a calculation across visible BOM Areas, catches up after hidden edits, and prints the current report', async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const registry = new Registry()
  const print = vi.fn()
  vi.stubGlobal('print', print)
  try {
    const parser = Promise.resolve(wasm)
    const projects = createProjectSessionService({
      readFile: vi.fn(),
      writeFile: vi.fn(),
    })
    const mount = '/__zoo_cloud__/project-id'
    const opening = projects.openProject({
      contents: { name: 'assembly', path: mount, children: [] },
      metadata: { title: 'Roller assembly', readWriteAccess: false },
    })
    const diagnostics = signal<readonly FileDiagnostic[]>([])
    await registry.configure([
      contribute(diagnosticSources, () => ({
        kind: 'execution' as const,
        read: () => diagnostics.value,
      })),
      provide(projectSessionService, projects),
      editorsExtension,
      executorsExtension,
      provideWasmPromise(() => parser),
      bomPlugin,
    ])
    const plugin = registry.required(registry.get(plugins)[0].service)
    await plugin.enable()
    const areaId = 'kcl.bill-of-materials'
    const capability = registry
      .get(executorCapabilityFacet)
      .find((c) => c.id === areaId)!
    const execute = vi.spyOn(capability, 'execute')
    const editors = registry.required(editorsService)
    const code = '@settings(kclVersion = 3.0)\nimport "bracket.kcl"'
    const editor = requireSuccess(editors.openEditor(`${mount}/main.kcl`, code))
    const active = presentation(editors, editor)
    const surfaces = (visible: boolean) => (
      <WorkspaceHost
        context={{ scope: 'project', opening, editors, active }}
        areas={registry.get(workspaceAreasFacet)}
        update={vi.fn()}
        layout={{
          kind: 'split',
          id: 'root',
          direction: 'horizontal',
          sizes: [25, 75],
          children: [
            area('first', 'file', areaId, !visible),
            area('second', 'file', areaId, !visible),
          ],
        }}
      />
    )
    const { rerender } = render(surfaces(true))
    expect(await screen.findAllByText('1 part · 1 piece')).toHaveLength(2)
    const problem = { from: 0, to: 1, message: 'Expected a length' }
    await act(async () => {
      diagnostics.value = [{ ...problem, severity: 'error' }]
    })
    const buttons = screen.getAllByRole('button', { name: 'Print BOM' })
    expect(buttons).toHaveLength(2)
    for (const button of buttons) expect(button).toBeDisabled()
    expect(screen.queryAllByText('1 part · 1 piece')).toHaveLength(0)
    expect(screen.getAllByRole('alert')).toHaveLength(2)

    await act(async () => {
      diagnostics.value = [{ ...problem, severity: 'warning' }]
    })
    expect(screen.getAllByText('1 part · 1 piece')).toHaveLength(2)
    for (const button of buttons) expect(button).toBeEnabled()
    await act(async () => {
      diagnostics.value = []
    })

    expect(execute).toHaveBeenCalledTimes(1)
    rerender(surfaces(false))
    await act(async () => {
      editor.dispatch({
        changes: {
          from: code.length,
          insert: '\nspare = clone(bracket)',
        },
      })
    })
    expect(execute).toHaveBeenCalledTimes(1)
    rerender(surfaces(true))
    expect(await screen.findAllByText('1 part · 2 pieces')).toHaveLength(2)
    expect(execute).toHaveBeenCalledTimes(2)
    const replace = (code: string) =>
      act(() => {
        editor.dispatch({
          changes: { from: 0, to: editor.contents.peek().length, insert: code },
        })
      })
    replace('')
    expect(
      await screen.findAllByRole('heading', { name: 'No imported parts' })
    ).toHaveLength(2)
    expect(screen.getAllByRole('note')).toHaveLength(2)
    expect(screen.queryByRole('button', { name: 'Print BOM' })).toBeNull()
    replace(
      '@settings(kclVersion = 3.0)\nimport bolt from "fasteners.kcl"\nbolt'
    )
    expect(
      await screen.findAllByText('No parts could be identified.')
    ).toHaveLength(2)
    expect(screen.getAllByText('Partial BOM.')).toHaveLength(2)
    replace('broken = (')
    expect(await screen.findAllByRole('alert')).toHaveLength(2)
    for (const button of screen.getAllByRole('button', { name: 'Print BOM' }))
      expect(button).toBeDisabled()
    replace(carWheel)
    await screen.findAllByText('Partial BOM.')
    const reports = screen.getAllByRole('region', {
      name: 'Bill of Materials (BOM)',
    })
    expect(reports).toHaveLength(2)
    for (const report of reports) {
      const header = within(report)
        .getByRole('combobox', { name: 'Area type' })
        .closest('header')
      const button = within(report).getByRole('button', { name: 'Print BOM' })
      expect(header).toContainElement(button)
      expect(button.tabIndex).toBe(0)
    }
    const [view] = reports
    expect(view).not.toHaveTextContent(mount)
    fireEvent.click(within(view).getByRole('button', { name: 'Print BOM' }))
    expect(print).toHaveBeenCalledOnce()
    const printed = screen.getByRole('article', { hidden: true })
    expect(
      within(printed).getByText('Bill of Materials', { selector: 'h1' })
    ).toBeTruthy()
    expect(within(printed).getByText('Roller assembly / main.kcl')).toBeTruthy()
    expect(printed).not.toHaveTextContent(mount)
    expect(view).toHaveTextContent('Experimental.')
    expect(printed).not.toHaveTextContent('Experimental.')
    for (const surface of [view, printed]) {
      const sheet = within(surface)
      expect(sheet.getByText('Partial BOM.')).toBeTruthy()
      expect(sheet.getAllByRole('row', { hidden: true })).toHaveLength(5)
      const lug = sheet.getByText('lug-nut.kcl').closest('tr')!
      expect(within(lug).getByText('Unknown')).toBeTruthy()
      expect(sheet.getAllByText('1')).toHaveLength(3)
      expect(sheet.queryByText(/\bpieces?\b/i)).toBeNull()
    }
    await act(async () => {
      await plugin.disable()
    })
    expect(screen.queryByRole('button', { name: 'Print BOM' })).toBeNull()
    expect(screen.queryByRole('table', { name: 'Imported parts' })).toBeNull()
    expect(editor.contents.value).toBe(carWheel)
    expect(registry.required(executorsService).executors.peek()).toHaveLength(0)
  } finally {
    cleanup()
    vi.unstubAllGlobals()
    await registry.dispose()
  }
})
