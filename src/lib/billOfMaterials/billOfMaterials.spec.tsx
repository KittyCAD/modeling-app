import { readFileSync } from 'node:fs'
import { assertParse } from '@src/lang/wasm'
import { initialiseWasmNode } from '@src/lang/wasmUtilsNode'
import { reportStatus } from '@src/lib/billOfMaterials/BillOfMaterialsView'
import { bomCsv } from '@src/lib/billOfMaterials/csv'
import { billOfMaterials } from '@src/lib/billOfMaterials/billOfMaterials'
import bomPlugin from '@src/lib/billOfMaterials/registry'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { area } from '@src/lib/workspaces/presets'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { WorkspaceHost } from '@src/lib/workspaces/WorkspaceHost'
import executorsExtension from '@src/lib/executors/registry'
import {
  defineExecutorCapability,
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
import {
  diagnosticSources,
  type Source,
} from '@src/lib/editorProblems/registry/contract'
import { signal } from '@preact/signals-core'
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
  expect(billOfMaterials(assertParse(code, wasm))).toMatchObject({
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

it.each([
  'assertIs(count([plate, hardware::bolt]) == 2)',
  'kit = [plate, hardware::bolt]\nassertIs(count(kit) == 2)',
])('keeps qualified items unresolved in %s', (check) => {
  const src =
    '@settings(kclVersion = 3.0)\nimport "plate.kcl"\nimport "hardware.kcl"\n'
  expect(report(src + check)).toEqual({
    quantities: { 'plate.kcl': 1 },
    total: null,
  })
})

it.each(['clone(cut)', 'mirror3d(cut, across = YZ)'])(
  'leaves qualified solid operations partial through %s',
  (copy) => {
    const src =
      '@settings(kclVersion = 3.0)\nimport "nut.kcl"\nimport "hardware.kcl"\ncut = hardware::plate - hardware::tool\ncopy = '
    expect(report(src + copy)).toEqual({
      quantities: { 'nut.kcl': 1 },
      total: null,
    })
  }
)

it.each([
  'extra = translate([plate], x = 10mm) |> clone(% |> translate(y = 3mm))',
  'placed = translate([plate], x = 10mm) as positioned\nextra = clone(positioned)',
])('preserves imported copies in %s', (operation) => {
  const src =
    '@settings(kclVersion = 3.0, experimentalFeatures = allow)\nimport plate from "plate.kcl"\n'
  expect(report(src + operation)).toEqual({
    quantities: { 'plate.kcl': 2 },
    total: 2,
  })
})

it.each([
  ['main.kcl', 'main'],
  ['sub/main.kcl', 'sub'],
])('uses the KCL module name for %s', (file, name) => {
  const src =
    '@settings(kclVersion = 3.0)\nimport "' +
    file +
    '"\nspare = clone([' +
    name +
    '])'
  expect(report(src)).toEqual({ quantities: { [file]: 2 }, total: 2 })
})

it('does not silently treat an unresolved slot as a local body', () => {
  const src =
    '@settings(kclVersion = 3.0, experimentalFeatures = allow)\nimport pin from "pin.kcl"\nplaced = translate([pin], x = 1mm)\nn = count([pin as seed])\nspare = clone([seed])'
  expect(report(src)).toEqual({ quantities: { 'pin.kcl': null }, total: null })
})

it.each(['axis', 'axis = axis', 'distance, axis', 'instances, distance, axis'])(
  'supports pattern keywords spelled %s',
  (args) => {
    const src =
      '@settings(kclVersion = 3.0)\nimport bolt from "hardware.kcl"\naxis = X\ninstances = 3\ndistance = 10mm\n'
    const options =
      (args.includes('instances') ? '' : 'instances = 3, ') +
      (args.includes('distance') ? '' : 'distance = 10mm, ') +
      args
    expect(
      report(src + 'row = patternLinear3d([bolt], ' + options + ')')
    ).toEqual({ quantities: { 'hardware.kcl': 3 }, total: 3 })
  }
)

it('keeps plain piped counts exact and flags nested copies and cuts', () => {
  const src =
    '@settings(kclVersion = 3.0)\nimport pin from "pin.kcl"\nplaced = translate([pin], x = 1mm)\n'
  expect(report(src + 'n = placed |> count()').total).toBe(1)
  for (const copy of ['clone(%)', 'mirror3d(%, across = YZ)']) {
    expect(report(src + 'n = placed |> count(' + copy + ')')).toEqual({
      quantities: { 'pin.kcl': null },
      total: null,
    })
  }
  expect(
    report(
      src +
        'import "plate.kcl"\npair = translate([plate,pin],x=1mm)\nn = pair |> count((%)[0] - (%)[1])'
    )
  ).toEqual({ quantities: { 'plate.kcl': null, 'pin.kcl': null }, total: null })
})

it.each([
  'spare = clone([hardware::bolt])',
  'profile = sketch(on = XY) {\n  spare = clone([hardware::bolt])\n}',
])('marks a qualified copy partial in %s', (operation) => {
  const src =
    '@settings(kclVersion = 3.0)\nimport "hardware.kcl"\nimport plate from "plate.kcl"\nplaced = translate([plate],x=1mm)\n'
  expect(report(src + operation)).toEqual({
    quantities: { 'plate.kcl': 1 },
    total: null,
  })
})

it.each(['*', '/'])(
  'keeps dimensions calculated with %s out of the part count',
  (operator) => {
    const src =
      '@settings(kclVersion = 3.0)\nimport bolt, pitch from "hardware.kcl"\ngap = pitch ' +
      operator +
      ' 2\nplaced = translate([bolt], x = gap)'
    expect(report(src)).toEqual({ quantities: { 'hardware.kcl': 1 }, total: 1 })
  }
)

it.each(['pitch + 1mm', 'pitch * 2 + 1mm'])(
  'recognizes a numeric offset %s stored in a variable',
  (offset) => {
    const src =
      '@settings(kclVersion = 3.0)\nimport bolt, pitch from "hardware.kcl"\ngap = ' +
      offset +
      '\nplaced = translate([bolt], x = gap)'
    expect(report(src)).toEqual({ quantities: { 'hardware.kcl': 1 }, total: 1 })
  }
)

it('allows arithmetic in a dimension argument', () => {
  const src =
    '@settings(kclVersion = 3.0)\nimport bolt, pitch from "hardware.kcl"\nplaced = translate([bolt], x = pitch + 1mm)'
  expect(report(src)).toEqual({ quantities: { 'hardware.kcl': 1 }, total: 1 })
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
  expect(billOfMaterials(assertParse(code, wasm))).toMatchObject({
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
  expect(billOfMaterials(assertParse(code, wasm))).toMatchObject({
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

it('does not silently drop a named solid used only in a checked array', () => {
  expect(
    report(
      '@settings(kclVersion = 3.0)\nimport sheet from "sheet.kcl"\nimport "pin.kcl"\nkit = [sheet, pin]\nassertIs(count(kit) == 2)'
    )
  ).toEqual({ quantities: { 'pin.kcl': 1 }, total: null })
})

it('excludes arrays that also contain a local tool from the fitting aliases', () => {
  const code =
    tenPieces.split('plate = subtract')[0] +
    'placed = translate([fitting], x = 1mm)\nkit = [tool[0], placed[0]]\nclone([placed[0]])'
  const result = billOfMaterials(assertParse(code, wasm))
  expect(result.parts[0].bindings.map((binding) => binding.name)).toEqual([
    'fitting',
    'placed',
  ])
})

it('does not assign a same-name local body to an imported module', () => {
  const src =
    tenPieces.split('plate = subtract')[0] +
    'import "tool.kcl" as tool\nspare = clone(tool)'
  expect(billOfMaterials(assertParse(src, wasm))).toMatchObject({
    parts: [{ file: 'tool.kcl', bindings: [], quantity: null }],
    total: null,
  })
})

it('does not count the module when a local body shadows it later', () => {
  const src =
    tenPieces
      .split('plate = subtract')[0]
      .replace(
        'profile = sketch',
        'import "tool.kcl" as tool\nprofile = sketch'
      ) + 'placed = translate(tool, x = tool::width)'
  expect(billOfMaterials(assertParse(src, wasm))).toMatchObject({
    parts: [{ file: 'tool.kcl', bindings: [], quantity: null }],
    total: null,
  })
})

it('checks foreign import paths without counting them as KCL parts', () => {
  const src =
    '@settings(kclVersion = 3.0)\nimport "nut.kcl"\nimport "fixture.step" as fixture'
  expect(billOfMaterials(assertParse(src, wasm))).toMatchObject({
    parts: [{ file: 'nut.kcl' }],
    files: ['nut.kcl', 'fixture.step'],
    total: null,
  })
})

it.each([
  'import "plate.kcl"\nimport * from "hardware.kcl"',
  'import * from "hardware.kcl"\nimport "plate.kcl"',
])('never assigns a wildcard value to a file module in %s', (imports) => {
  const src =
    '@settings(kclVersion = 3.0)\nimport pin from "pin.kcl"\nplaced = translate([pin], x = 1mm)\n' +
    imports +
    '\nkit = [pin, plate]'
  expect(billOfMaterials(assertParse(src, wasm))).toMatchObject({
    parts: [
      { file: 'pin.kcl', bindings: [{ name: 'pin' }, { name: 'placed' }] },
      { file: 'plate.kcl', bindings: [] },
    ],
    total: null,
  })
})

it('keeps output checks for a mixed cut separate from selection bindings', () => {
  const src =
    tenPieces.split('plate = subtract')[0] +
    'import "other.kcl"\nmirrored = subtract([sheet,other],tools = tool) |> mirror3d(across = YZ)'
  const { parts } = billOfMaterials(assertParse(src, wasm))
  expect(parts).toHaveLength(2)
  for (const part of parts) {
    expect(part.cutResults).toEqual([{ name: 'mirrored', count: 2 }])
    expect(part.bindings.some((binding) => binding.name === 'mirrored')).toBe(
      false
    )
  }
})

it('keeps unused function captures out of body matching', () => {
  const src =
    '@settings(kclVersion = 3.0)\nimport bolt from "bolt.kcl"\nrow = patternLinear3d([bolt], instances = 2, axis = X, distance = 10mm)\nfn allBolts() {\n  return row\n}'
  expect(
    billOfMaterials(assertParse(src, wasm)).parts[0].bindings.map(
      (binding) => binding.name
    )
  ).toEqual(['bolt', 'row'])
})

it('uses a current model to distinguish an untransformed sheet from a dimension', () => {
  const code =
    '@settings(kclVersion = 3.0)\nimport sheet, thickness from "sheet.kcl"\nkit = [sheet, thickness]\nassertIs(count(kit) == 2)'
  const source = billOfMaterials(assertParse(code, wasm))
  expect(source.total).toBeNull()
  expect(
    source.resolve?.((name) => (name === 'sheet' ? 'geometry' : 'scalar'))
  ).toMatchObject({
    parts: [
      { name: 'sheet', quantity: 1, bindings: [{ name: 'sheet', count: 1 }] },
    ],
    total: 1,
  })
  expect(source.resolve?.(() => undefined)?.total).toBeNull()
  expect(source.total).toBeNull()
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
  const failed = signal(false)
  const write = vi
    .fn<(blob: Blob) => Promise<void>>()
    .mockResolvedValue(undefined)
  vi.stubGlobal('showSaveFilePicker', async () => ({
    createWritable: async () => ({ write, close: async () => {} }),
  }))
  const print = vi.fn()
  vi.stubGlobal('print', print)
  try {
    const parser = Promise.resolve(wasm)
    const projects = createProjectSessionService({
      readFile: vi.fn(),
      writeFile: vi.fn(),
    })
    const mount = '/__zoo_cloud__/project-id'
    const children = [
      'main.kcl',
      'bracket.kcl',
      'fasteners.kcl',
      'sheet.kcl',
      'frame.kcl',
      'supports.kcl',
      'fitting.kcl',
      'parameters.kcl',
      'brake-rotor.kcl',
      'car-tire.kcl',
      'car-wheel.kcl',
      'lug-nut.kcl',
    ].map((name) => ({ name, path: mount + '/' + name, children: null }))
    const opening = projects.openProject({
      contents: { name: 'assembly', path: mount, children },
      metadata: { title: 'Roller assembly', readWriteAccess: false },
    })
    let finishRead: (value: Error | { sources: string }) => void
    const capture = defineExecutorCapability({
      id: 'kcl.execution',
      matches: '.kcl',
      execute: () =>
        new Promise<Error | { sources: string }>((resolve) => {
          finishRead = resolve
        }),
    })
    const brokenPart = signal(false)
    await registry.configure([
      contribute(executorCapabilityFacet, () => capture),
      provide(projectSessionService, projects),
      contribute(
        diagnosticSources,
        (): Source => ({
          kind: 'execution',
          read: () =>
            failed.value
              ? [
                  {
                    from: 0,
                    to: 1,
                    severity: 'error',
                    message: 'Execution failed',
                  },
                ]
              : [],
        })
      ),
      contribute(
        diagnosticSources,
        (): Source => ({
          kind: 'language',
          read: (group) =>
            brokenPart.value &&
            group.editor.src.value === mount + '/bracket.kcl'
              ? [{ from: 0, to: 1, severity: 'error', message: 'Invalid part' }]
              : [],
        })
      ),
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
    expect(execute).toHaveBeenCalledTimes(1)
    // A project tree change can precede diagnostics, especially without Modeling.
    const project = opening.project.peek()
    act(() => {
      projects.updateProject(opening, {
        ...project,
        contents: {
          ...project.contents,
          children: children.filter((file) => file.name !== 'bracket.kcl'),
        },
      })
    })
    expect(await screen.findAllByText(/Cannot find bracket.kcl/)).toHaveLength(
      2
    )
    for (const button of screen.getAllByRole('button', {
      name: /Print BOM|Export CSV/,
    }))
      expect(button).toBeDisabled()
    act(() => {
      projects.updateProject(opening, project)
    })
    expect(await screen.findAllByText('1 part · 1 piece')).toHaveLength(2)
    for (const button of screen.getAllByRole('button', {
      name: /Print BOM|Export CSV/,
    }))
      expect(button).toBeEnabled()
    act(() => {
      presentation(
        editors,
        requireSuccess(editors.openEditor(mount + '/bracket.kcl', 'part = ('))
      )
      brokenPart.value = true
    })
    expect(await screen.findAllByRole('alert')).toHaveLength(2)
    for (const button of screen.getAllByRole('button', {
      name: /Print BOM|Export CSV/,
    }))
      expect(button).toBeDisabled()
    act(() => {
      brokenPart.value = false
    })
    expect(await screen.findAllByText('1 part · 1 piece')).toHaveLength(2)
    const [executor] = registry.required(executorsService).executors.peek()
    let read: Promise<void>
    await act(async () => {
      read = executor.run(capture)
    })
    expect(await screen.findAllByText('Checking quantities…')).toHaveLength(2)
    await act(async () => {
      finishRead(new Error('Read failed'))
      await read
    })
    expect(await screen.findAllByRole('alert')).toHaveLength(2)
    for (const button of screen.getAllByRole('button', {
      name: /Print BOM|Export CSV/,
    }))
      expect(button).toBeDisabled()
    await act(async () => {
      read = executor.run(capture)
    })
    await act(async () => {
      finishRead({ sources: code })
      await read
    })
    expect(await screen.findAllByText('1 part · 1 piece')).toHaveLength(2)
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
    expect(screen.queryByRole('button', { name: 'Print BOM' })).toBeNull()
    replace(
      '@settings(kclVersion = 3.0)\nimport bolt from "fasteners.kcl"\nbolt'
    )
    expect(
      await screen.findAllByText(/couldn’t identify which imports are parts/)
    ).toHaveLength(2)
    expect(screen.getAllByText('Partial BOM.')).toHaveLength(2)
    replace('broken = (')
    expect(await screen.findAllByRole('alert')).toHaveLength(2)
    for (const button of screen.getAllByRole('button', { name: 'Print BOM' }))
      expect(button).toBeDisabled()
    replace(
      tenPieces +
        '\nextra = clone(fitting)\nbom = { fitting = { material = "Steel", partNumber = "FT-024" } }'
    )
    expect(await screen.findAllByText('5 parts · 11 pieces')).toHaveLength(2)
    act(() => {
      failed.value = true
    })
    expect(await screen.findAllByRole('alert')).toHaveLength(2)
    for (const button of screen.getAllByRole('button', {
      name: /Print BOM|Export CSV/,
    }))
      expect(button).toBeDisabled()
    act(() => {
      failed.value = false
    })
    const [exportButton] = await screen.findAllByRole('button', {
      name: 'Export CSV',
    })
    await act(async () => {
      fireEvent.click(exportButton)
    })
    expect(write).toHaveBeenCalledOnce()
    const csv = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = reject
      reader.readAsText(write.mock.calls[0][0])
    })
    expect(csv).toContain(
      '"fitting","fitting.kcl","FT-024","","Steel","","5","Direct imports"'
    )
    expect(csv).toContain('"Total pieces","","","","","","11","Direct imports"')
    fireEvent.click(screen.getAllByRole('button', { name: 'Print BOM' })[0])
    const printout = screen.getByRole('article', { hidden: true })
    expect(printout).toHaveTextContent('5 parts · 11 pieces')
    expect(printout).toHaveTextContent('FT-024')
    expect(printout).toHaveTextContent('Steel')
    fireEvent(window, new Event('afterprint'))
    print.mockClear()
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

const tenPieces = `@settings(kclVersion = 3.0)
import sheet from "sheet.kcl"
import frame from "frame.kcl"
import upper, lower from "supports.kcl"
import fitting from "fitting.kcl"

profile = sketch(on = XY) {
  rim = circle(center = [var 0mm, var 0mm], start = [var 2mm, var 0mm])
}
tool = extrude(region(segments = [profile.rim]), length = 2mm)
plate = subtract([sheet], tools = clone(tool))
tools = translate(tool, x = 1mm)
rim = subtract([frame], tools = [tools[0]])
top = translate([upper], x = 20mm)
bottom = rotate([lower], axis = Y, angle = 45deg) |> translate(x = 20mm)
leftTop = mirror3d(top, across = YZ)
leftBottom = mirror3d(bottom, across = YZ)
a = clone([fitting])
b = clone([fitting])
c = clone([fitting])
parts = [plate[0], rim[0], top[0], leftTop[0], bottom[0], leftBottom[0], fitting, a[0], b[0], c[0]]
assertIs(count(parts) == 10)`

it('counts two mirrored pairs and four fittings after machining and validation', () => {
  const report = billOfMaterials(assertParse(tenPieces, wasm))
  expect(report.parts.map(({ name, quantity }) => [name, quantity])).toEqual([
    ['sheet', 1],
    ['frame', 1],
    ['upper', 2],
    ['lower', 2],
    ['fitting', 4],
  ])
  expect(report.total).toBe(10)
  expect(
    billOfMaterials(assertParse(tenPieces + '\nextra = clone(fitting)', wasm))
      .total
  ).toBe(11)
})

it('keeps array indices when a local tool precedes the fitting', () => {
  const code =
    tenPieces.split('plate = subtract')[0] +
    'placed = translate([fitting], x = 1mm)\nkit = [tool[0], placed[0]]\nspare = clone(kit['
  const quantities = (index: number) =>
    billOfMaterials(assertParse(code + index + '])', wasm))
  expect(quantities(0).parts).toMatchObject([{ name: 'fitting', quantity: 1 }])
  expect(quantities(0).total).toBe(1)
  expect(quantities(1).parts).toMatchObject([{ name: 'fitting', quantity: 2 }])
})

it.each(['upper, lower', '[upper, lower]'])(
  'counts both solids passed to mirror3d as %s',
  (inputs) => {
    const code =
      '@settings(kclVersion = 3.0, experimentalFeatures = allow)\nimport upper, lower from "supports.kcl"\nmirror3d(' +
      inputs +
      ', across = YZ)'
    const { parts, total } = billOfMaterials(assertParse(code, wasm))
    expect(parts.map((part) => part.quantity)).toEqual([2, 2])
    expect(total).toBe(4)
  }
)

it('leaves copies through sketch properties unresolved', () => {
  const code =
    '@settings(kclVersion = 3.0)\nimport pin from "pin.kcl"\nplaced = translate([pin], x = 1mm)\nprofile = sketch(on = XY) {\n  seed = placed[0]\n}\nspare = clone([profile.seed])'
  expect(report(code)).toEqual({ quantities: { 'pin.kcl': null }, total: null })
})

it('tracks both local and imported seeds through a linear pattern', () => {
  const pattern =
    tenPieces.split('plate = subtract')[0] +
    'kit = [tool[0], fitting]\nrow = patternLinear3d(kit, instances = 2, distance = 10mm, axis = X)\n'
  expect(report(pattern + 'spare = clone(row[0])').total).toBe(2)
  expect(report(pattern + 'spare = clone(row[3])').total).toBe(3)
})

it.each(['tools', '%, tools = tools'])(
  'passes the outer pipe into clone(subtract(%s))',
  (args) => {
    const src =
      tenPieces.split('plate = subtract')[0] +
      'tools = tool\nplaced = translate([sheet], x = 1mm)\nspare = placed |> clone(subtract(' +
      args +
      '))'
    expect(report(src)).toEqual({ quantities: { 'sheet.kcl': 2 }, total: 2 })
  }
)

it('allows a KCL 3 part named after a removed keyword', () => {
  const src =
    tenPieces
      .split('plate = subtract')[0]
      .replace('import sheet from', 'import sheet as legacyMethod from') +
    'cut = subtract(legacyMethod, tools = tool)'
  expect(report(src)).toEqual({ quantities: { 'sheet.kcl': 1 }, total: 1 })
})

it('preserves the piped target for subtract(tools) shorthand', () => {
  const src =
    tenPieces.split('plate = subtract')[0] +
    'tools = tool\nother = [sheet] |> subtract(tools) |> mirror3d(across = YZ)'
  expect(report(src)).toEqual({ quantities: { 'sheet.kcl': 2 }, total: 2 })
})

it.each(['tools', 'tools = tools'])(
  'does not copy an imported cutter through subtract(%s)',
  (args) => {
    const src =
      tenPieces.split('plate = subtract')[0] +
      'tools = [fitting]\ncut = tool |> subtract(' +
      args +
      ')\nspare = clone(cut)'
    expect(report(src).total).toBeNull()
  }
)

it('keeps a pattern exact when only grouped into an outer array', () => {
  const src =
    '@settings(kclVersion = 3.0)\nimport pin from "pin.kcl"\nrow = patternLinear3d([pin], instances = 3, distance = 10mm, axis = X)\nsets = [row]'
  expect(report(src).total).toBe(3)
})

it('does not claim a precise count for unbound copies of a cut', () => {
  const src =
    tenPieces.split('plate = subtract')[0] +
    'subtract([sheet], tools = tool) |> mirror3d(across = YZ)'
  expect(report(src)).toEqual({
    quantities: { 'sheet.kcl': null },
    total: null,
  })
})

it('flattens patterned inputs at the transform boundary and detects grouped cutters', () => {
  const src =
    '@settings(kclVersion = 3.0)\nimport bolt from "bolt.kcl"\nimport nut from "nut.kcl"\nrow = patternLinear3d([bolt], instances = 2, distance = 10mm, axis = X)\n'
  expect(
    report(
      src + 'moved = translate([row,nut], y = 1mm)\nspare = clone([moved[1]])'
    )
  ).toEqual({ quantities: { 'bolt.kcl': 3, 'nut.kcl': 1 }, total: 4 })
  expect(report(src + 'cut = subtract([nut],tools = [row])')).toEqual({
    quantities: { 'bolt.kcl': null, 'nut.kcl': 1 },
    total: null,
  })
})

it.each(['jigs', 'sets[0]', '[sets][0][0]'])(
  'does not attribute an indexed local extrusion in %s to the next part',
  (input) => {
    const src =
      '@settings(kclVersion = 3.0)\nimport pin from "pin.kcl"\njigs = extrude([r1, r2], length = 5mm)\nsets = [jigs]\nmoved = translate([' +
      input +
      ', pin], x = 1mm)\nspare = clone([moved[1]])'
    expect(report(src)).toEqual({
      quantities: { 'pin.kcl': null },
      total: null,
    })
  }
)

it('does not assume a flattened imported group occupies a single slot', () => {
  const src =
    '@settings(kclVersion = 3.0)\nimport pins, nut from "hardware.kcl"\nmoved = translate([pins, nut], x = 1mm)\nspare = clone([moved[1]])'
  const { parts, total } = billOfMaterials(assertParse(src, wasm))
  expect(parts.map((part) => part.quantity)).toEqual([null, null])
  expect(total).toBeNull()
})

it('requires a full cut result before trusting an indexed mirror', () => {
  const src =
    tenPieces.split('plate = subtract')[0] +
    'half = subtract([sheet], tools = tool)[0]\nopposite = mirror3d([half], across = YZ)'
  expect(report(src)).toEqual({
    quantities: { 'sheet.kcl': null },
    total: null,
  })
})

it('keeps cuts inside grouped assertions partial', () => {
  const src =
    '@settings(kclVersion = 3.0)\nimport plate from "plate.kcl"\nimport cutter from "cutter.kcl"\npair = translate([plate, cutter], x = 1mm)\nsets = [pair]\nassertIs(count([sets[0][0] - sets[0][1]]) == 1)'
  expect(report(src)).toEqual({
    quantities: { 'plate.kcl': null, 'cutter.kcl': null },
    total: null,
  })
})

it('does not shift a later part into an unresolved nested group', () => {
  const src =
    '@settings(kclVersion = 3.0)\nimport "a.kcl"\nimport "b.kcl"\nimport "c.kcl"\ngroups = [[a,b],[c]]\nclone(groups[0])'
  expect(report(src)).toEqual({
    quantities: { 'a.kcl': null, 'b.kcl': null, 'c.kcl': 1 },
    total: null,
  })
})

it('does not trust solid arithmetic nested inside a count assertion', () => {
  const code =
    '@settings(kclVersion = 3.0)\nimport "plate.kcl"\nimport "cutter.kcl"\npair = translate([plate,cutter],x=1mm)\nassertIs(count([pair[0] - pair[1]]) == 1)'
  expect(report(code)).toEqual({
    quantities: { 'plate.kcl': null, 'cutter.kcl': null },
    total: null,
  })
})

it('checks nested extrusion limits, piped cutters and overloaded subtraction', () => {
  const src = '@settings(kclVersion = 3.0)\nimport "stop.kcl"\n'
  expect(report(src + 'extrude(profile, to = clone([stop])[0])').total).toBe(2)
  expect(
    report(src + 'import "plate.kcl"\n[stop] |> subtract([plate], tools = %)')
      .total
  ).toBeNull()
  expect(
    report(src + 'import sheet from "sheet.kcl"\ncut = sheet - stop').total
  ).toBeNull()
  expect(
    report(
      src +
        'import sheet, thickness from "sheet.kcl"\nkit = [sheet, thickness]\nassertIs(kit[1] > 0mm)'
    ).total
  ).toBeNull()
})

it('leaves a named extrusion limit unclassified without execution', () => {
  const code =
    '@settings(kclVersion = 3.0)\nimport backstop from "stop.kcl"\npart = extrude(profile, to = backstop)'
  expect(report(code).total).toBeNull()
})

it('explains a file that only forwards another assembly', () => {
  expect(
    report('@settings(kclVersion = 3.0)\nexport import group from "group.kcl"')
  ).toEqual({ quantities: {}, total: null })
})

it('does not trust arbitrary helpers, imported cutters, or out-of-range counts', () => {
  const src = '@settings(kclVersion = 3.0)\nimport "plate.kcl"\n'
  expect(
    report(src + 'assertIs(count(makeCopies(plate)) == 1)').total
  ).toBeNull()
  expect(
    report(src + 'import "tool.kcl"\ncut = subtract(plate, tools = [tool])')
      .total
  ).toBeNull()
  expect(
    report(
      src +
        'patternLinear3d(plate, instances = 4294967296, axis = X, distance = 1mm)'
    ).total
  ).toBeNull()
})

it('uses the source report without a viewport and blocks capture failures until recovery', () => {
  const pending = { running: true }
  expect(reportStatus(pending, false, false).running).toBe(false)
  expect(reportStatus(pending, true, false).running).toBe(true)
  expect(
    reportStatus(
      { running: false, error: new Error('Read failed') },
      false,
      false
    ).error
  ).toBeInstanceOf(Error)
  expect(reportStatus({ running: false }, true, false).error).toBeUndefined()
  const src =
    '@settings(kclVersion = 3.0)\nimport sheet from "sheet.kcl"\nkit = [sheet]'
  expect(billOfMaterials(assertParse(src, wasm)).files).toEqual(['sheet.kcl'])
})

it('keeps literal part details with the import across clones and CSV export', () => {
  const bom = billOfMaterials(
    assertParse(
      `@settings(kclVersion = 3.0)
import bolt as fastener from "hardware.kcl"
placed = translate(fastener, x = 1mm)
copy = clone(placed)
bom = { fastener = { partNumber = "001", description = "Bolt, M8", material = "Steel", supplier = "=A1" } }`,
      wasm
    )
  )
  expect(bom.total).toBe(2)
  expect(bom.parts[0].details?.get('partNumber')).toBe('001')
  expect(bomCsv(bom)).toContain(
    `"bolt","hardware.kcl","001","Bolt, M8","Steel","'=A1","2","Direct imports"`
  )
})

it('preserves unknown quantities, missing fields and escaped text in CSV', () => {
  const bom = billOfMaterials(
    assertParse(
      `@settings(kclVersion = 3.0)
import "bracket.kcl"
more = makeCopies(bracket)`,
      wasm
    )
  )
  expect(bomCsv(bom)).toContain(
    '"bracket","bracket.kcl","","","","","Unknown","Partial BOM"'
  )
  expect(bomCsv(bom)).not.toContain('Total pieces')
  expect(
    bomCsv({ ...bom, parts: [{ ...bom.parts[0], name: 'A"B' }] })
  ).toContain('"A""B"')
})

it('does not silently ignore operations inside a variable called bom', () => {
  expect(
    report(`@settings(kclVersion = 3.0)
import "bracket.kcl"
bom = { bracket = { description = clone(bracket) } }`).total
  ).toBeNull()
})
