import aircraftPlugin from '@src/lib/aircraft/registry'
import * as analysis from '@src/lib/aircraft/analysis'
import { templates } from '@src/lib/aircraft/design'
import { aircraftKcl } from '@src/lib/aircraft/kcl'
import { aircraftEdits, readAircraft } from '@src/lib/aircraft/document'
import { EditorArea } from '@src/lib/editors/EditorArea'
import editorsExtension from '@src/lib/editors/registry'
import {
  type EditorAreaGroup,
  editorsService,
  workspaceAreasFacet,
} from '@src/lib/editors/registry/contract'
import { workspaceDefinitionsFacet } from '@src/lib/workspaces/registry/contract'
import viewer from '@src/lib/viewer/registry'
import { settingsFacet } from '@src/registry/contracts/settings'
import {
  AreaPortal,
  AreaSlot,
  createAreaPlacement,
} from '@src/lib/workspaces/AreaPlacement'
import { AreaPresentationContext } from '@src/lib/workspaces/AreaPresentationContext'
import { presentation, requireSuccess } from '@src/lib/editors/testViews'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { plugins, provide, Registry } from 'plankton'
import { modelingTestContext } from '@src/lib/kcl/modeling/testContext'
import {
  modelingViewContextsService,
  type ModelingViewContext,
} from '@src/lib/kcl/registry/contract'
import { signal } from '@preact/signals-core'
import type { BufferGeometry } from 'three'
import { Suspense } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

const id = 'kcl.aircraft'
let registry: Registry
async function setup(code = '') {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  registry = new Registry()
  const views = signal<ReadonlyMap<EditorAreaGroup, ModelingViewContext>>(
    new Map()
  )
  await registry.configure([
    editorsExtension,
    aircraftPlugin,
    provide(modelingViewContextsService, views),
  ])
  const controller = registry.required(registry.get(plugins)[0].service)
  const available = () =>
    registry.get(workspaceAreasFacet).some((area) => area.id === id)
  expect(available()).toBe(false)
  await controller.enable()
  expect(available()).toBe(true)
  const editors = registry.required(editorsService)
  const editor = requireSuccess(editors.openEditor('/aircraft/main.kcl', code))
  const group = presentation(editors, editor)
  const pane = (
    <Suspense>
      <EditorArea instance={group} editors={editors} areaId={id} />
    </Suspense>
  )
  return { editor, editors, group, pane, controller, available, views }
}
afterEach(async () => {
  cleanup()
  vi.restoreAllMocks()
  await registry.dispose()
})

const button = (name: string) => screen.getByRole('button', { name })
const span = () => screen.getByRole('slider', { name: 'Wingspan' })

it('adds one opt-in Area without changing 3D Viewer or the workspace list', async () => {
  registry = new Registry()
  await registry.configure([viewer, aircraftPlugin])
  const setting = registry
    .get(settingsFacet)
    .plugins.aircraftDesigner.createSetting()
  expect(setting.default).toBe(false)
  const controller = registry.required(registry.get(plugins)[0].service)
  const areas = () => registry.get(workspaceAreasFacet)
  const original = areas()
  const workspaces = registry.get(workspaceDefinitionsFacet)
  expect(original.map((area) => area.id)).toEqual(['viewer'])
  await controller.enable()
  expect(
    areas()
      .map((area) => area.id)
      .sort()
  ).toEqual([id, 'viewer'])
  expect(areas().find((area) => area.id === 'viewer')).toBe(original[0])
  expect(registry.get(workspaceDefinitionsFacet)).toEqual(workspaces)
  await controller.disable()
  expect(areas()).toEqual(original)
})

it('matches only KCL files and restores the model on re-enable', async () => {
  const { editor, editors, group, pane, controller, available } = await setup()
  const text = requireSuccess(editors.openEditor('/aircraft/notes.md', ''))
  expect(
    editors
      .areaState(presentation(editors, text))
      .value.available.map((a) => a.id)
  ).not.toContain(id)
  expect(editors.areaState(group).value.selected?.id).toBe('editors.code')
  render(pane)
  const create = await screen.findByRole(
    'button',
    { name: 'Create aircraft' },
    { timeout: 8000 }
  )
  expect(editor.contents.value).toBe('')
  fireEvent.click(create)
  expect(readAircraft(editor.contents.value)?.design).toEqual(templates[0])
  fireEvent.click(button('Structure'))
  expect(editor.contents.value).toContain('starboardSpar')
  const structure = editor.contents.value
  await act(async () => controller.disable())
  expect(available()).toBe(false)
  expect(editor.contents.value).toBe(structure)
  await act(async () => controller.enable())
  expect(
    await screen.findByRole('button', { name: 'Structure', pressed: true })
  ).toBeTruthy()
  expect(editor.contents.value).toBe(structure)
}, 15000)

it('previews locally and writes the final slider position as one undo step', async () => {
  const { editor, pane } = await setup(aircraftKcl(templates[0]))
  render(pane)
  const slider = await screen.findByRole('slider', { name: 'Wingspan' })
  const chord = screen.getByRole('spinbutton', { name: 'Root chord' })
  chord.focus()
  fireEvent.change(chord, { target: { value: '245' } })
  fireEvent.pointerDown(slider, { button: 0, pointerId: 1 })
  expect(editor.contents.value).toContain('rootChord = 245mm')
  const before = editor.state.doc
  for (const n of [2660, 2700]) {
    fireEvent.change(slider, { target: { value: String(n) } })
    expect(editor.state.doc).toBe(before)
    expect(span()).toHaveProperty('value', String(n))
  }
  fireEvent.pointerUp(slider, { pointerId: 1 })
  expect(editor.contents.value).toContain('wingSpan = 2700mm')
  act(() => {
    editor.undo()
  })
  expect(span()).toHaveProperty('value', '2200')
  expect(editor.contents.value).toContain('rootChord = 245mm')
  act(() => {
    editor.undo()
  })
  expect(readAircraft(editor.contents.value)?.design).toEqual(templates[0])
  fireEvent.change(screen.getByRole('combobox', { name: 'Root airfoil' }), {
    target: { value: '4412' },
  })
  expect(readAircraft(editor.contents.value)?.design).toMatchObject({
    root: '4412',
    span: 2200,
  })
  act(() => {
    editor.undo()
  })
  expect(readAircraft(editor.contents.value)?.design).toEqual(templates[0])
  act(() => {
    editor.redo()
  })
  expect(readAircraft(editor.contents.value)?.design.root).toBe('4412')
})

it('updates both cameras during a drag and releases the meshes on cancellation or completion', async () => {
  const { editor, editors, group, pane, views } = await setup(
    aircraftKcl(templates[0])
  )
  const model = modelingTestContext('local')
  const other = modelingTestContext()
  const meshes = new Map<ModelingViewContext, BufferGeometry>()
  for (const { context, resource } of [model, other]) {
    resource.attachPreviewMesh = (geometry) => {
      meshes.set(context, geometry)
      return () => {
        meshes.delete(context)
      }
    }
  }
  const view = (context: ModelingViewContext) => ({
    ...context,
    executor: { ...context.executor, editor },
  })
  views.value = new Map([
    [group, view(model.context)],
    [requireSuccess(editors.createAreaGroup(editor)), view(other.context)],
  ])
  try {
    render(pane)
    const slider = await screen.findByRole('slider', { name: 'Wingspan' })
    const original = editor.state.doc
    fireEvent.pointerDown(slider, { button: 0, pointerId: 1 })
    for (const width of [2100, 1800, 2750]) {
      fireEvent.change(slider, { target: { value: String(width) } })
      const [mesh] = meshes.values()
      expect(meshes.size).toBe(2)
      expect(meshes.get(other.context)).toBe(mesh)
      mesh.computeBoundingBox()
      expect(mesh.boundingBox?.max.y).toBeCloseTo(width / 2)
      expect(editor.state.doc).toBe(original)
    }
    fireEvent.pointerCancel(slider, { pointerId: 1 })
    expect(meshes.size).toBe(0)
    expect(editor.state.doc).toBe(original)
    expect(span()).toHaveProperty('value', '2200')
    fireEvent.pointerDown(slider, { button: 0, pointerId: 2 })
    fireEvent.change(slider, { target: { value: '2300' } })
    act(() => {
      model.areaState.value = { running: true, stale: true }
      model.context.interactions.observe(undefined)
    })
    fireEvent.pointerUp(slider, { pointerId: 2 })
    expect(meshes.size).toBe(2)
    act(() => {
      model.areaState.value = { running: false, stale: false }
    })
    await screen.findByText('Live KCL')
    expect(meshes.size).toBe(0)
    expect(editor.contents.value).toContain('wingSpan = 2300mm')
  } finally {
    cleanup()
    model.dispose()
    other.dispose()
  }
})

it('drops the preview if the source changes before release', async () => {
  const { editor, pane } = await setup(aircraftKcl(templates[0]))
  render(pane)
  const slider = await screen.findByRole('slider', { name: 'Wingspan' })
  fireEvent.pointerDown(slider, { button: 0, pointerId: 1 })
  fireEvent.change(slider, { target: { value: '3040' } })
  act(() => {
    editor.dispatch({
      changes: {
        from: 0,
        to: editor.state.doc.length,
        insert: aircraftKcl(templates[2]),
      },
    })
  })
  fireEvent.pointerUp(slider, { pointerId: 1 })
  expect(readAircraft(editor.contents.value)?.design).toEqual(templates[2])
  expect(span()).toHaveProperty('value', String(templates[2].span))
})

it('cancels the pair search and drops uncommitted geometry when collapsed', async () => {
  const { editor, pane } = await setup(aircraftKcl(templates[0]))
  const search = vi.spyOn(analysis, 'searchPairs')
  const placement = createAreaPlacement()
  const surface = (visible: boolean) => (
    <>
      {visible && <AreaSlot placement={placement} id={id} />}
      <AreaPortal placement={placement} id={id} visible={visible}>
        {pane}
      </AreaPortal>
    </>
  )
  const { rerender } = render(surface(true))
  fireEvent.click(await screen.findByRole('button', { name: 'Rank airfoils' }))
  fireEvent.click(button('Search 1,024 pairs'))
  const first = search.mock.calls.at(-1)?.[1]
  expect(first?.aborted).toBe(false)
  rerender(surface(false))
  expect(first?.aborted).toBe(true)
  rerender(surface(true))
  expect(search.mock.calls.at(-1)?.[1].aborted).toBe(false)
  const slider = span()
  const before = editor.state.doc
  fireEvent.pointerDown(slider, { button: 0, pointerId: 1 })
  fireEvent.change(slider, { target: { value: '3040' } })
  expect(slider).toHaveProperty('value', '3040')
  rerender(surface(false))
  fireEvent.lostPointerCapture(slider, { pointerId: 1 })
  rerender(surface(true))
  expect(span()).toHaveProperty('value', '2200')
  expect(editor.state.doc).toBe(before)
})

it('keeps project read-only views from writing to the editor', async () => {
  const { editor, pane } = await setup(aircraftKcl(templates[0]))
  const before = editor.state.doc
  render(
    <AreaPresentationContext.Provider value={{ projectReadOnly: true }}>
      {pane}
    </AreaPresentationContext.Provider>
  )
  await screen.findByText('Read-only')
  expect(span().closest('fieldset')?.disabled).toBe(true)
  fireEvent.change(span(), { target: { value: '3040' } })
  fireEvent.click(button('Structure'))
  expect(editor.state.doc).toBe(before)
})

it('shares only applied changes across copies and applies a ranked pair to KCL', async () => {
  const { editor, pane } = await setup(aircraftKcl(templates[0]))
  render(
    <>
      {pane}
      {pane}
    </>
  )
  const pins = await screen.findAllByRole('button', { name: 'Pin design' })
  expect(pins).toHaveLength(2)
  const fields = screen.getAllByRole('spinbutton', { name: 'Wingspan' })
  fireEvent.change(fields[0], { target: { value: '1650' } })
  expect(fields[0]).toHaveProperty('value', '1650')
  expect(fields[1]).toHaveProperty('value', '2200')
  fireEvent.keyDown(fields[0], { key: 'Escape' })
  fireEvent.click(screen.getAllByRole('button', { name: 'Flight' })[0])
  expect(span()).toHaveProperty('value', '2200')
  fireEvent.click(screen.getAllByRole('button', { name: 'Wing' })[0])
  fireEvent.click(pins[0])
  expect(button('Restore pin')).toBeTruthy()
  expect(button('Pin design')).toBeTruthy()
  fireEvent.click(screen.getAllByRole('button', { name: 'Rank airfoils' })[0])
  fireEvent.click(button('Search 1,024 pairs'))
  fireEvent.click(
    await screen.findByRole(
      'button',
      { name: 'Use NACA 2409 and 2309' },
      { timeout: 8000 }
    )
  )
  expect(readAircraft(editor.contents.value)?.design).toMatchObject({
    root: '2409',
    tip: '2309',
  })
  for (const root of screen.getAllByRole('combobox', { name: 'Root airfoil' }))
    expect(root).toHaveProperty('value', '2409')
  fireEvent.click(button('Restore pin'))
  expect(readAircraft(editor.contents.value)?.design).toEqual(templates[0])
}, 15000)

it('hides sketches on the next edit of an existing aircraft and can undo the upgrade', async () => {
  const design = { ...templates[0], span: 2020, chord: 245 }
  const previous = aircraftKcl(design, false, 'v1')
  const { editor, pane } = await setup(previous)
  render(pane)
  const skin = await screen.findByRole('button', {
    name: 'Skin',
    pressed: true,
  })
  expect(editor.contents.value).toBe(previous)
  fireEvent.click(skin)
  expect(editor.contents.value).toBe(aircraftKcl(design))
  act(() => {
    editor.undo()
  })
  expect(editor.contents.value).toBe(previous)
  expect(span()).toHaveProperty('value', '2020')
})

it('invalidates pending numeric edits on Undo and preserves manual source edits', async () => {
  const { editor, pane } = await setup(
    aircraftKcl(templates[0], false, 'v1-header')
  )
  render(pane)
  fireEvent.click(await screen.findByRole('button', { name: 'Structure' }))
  const old = editor.state.doc
  const field = screen.getByRole('spinbutton', { name: 'Wingspan' })
  fireEvent.change(field, { target: { value: '3150' } })
  act(() => {
    editor.undo()
  })
  fireEvent.blur(field)
  expect(span()).toHaveProperty('value', '2200')
  expect(aircraftEdits(editor).write(old, templates[0], true)).toBe(false)
  act(() => {
    editor.dispatch({ changes: { from: 0, insert: '// handwritten\n' } })
  })
  const source = editor.contents.value
  expect(screen.getByText('Live editing paused')).toBeTruthy()
  expect(
    aircraftEdits(editor).write(editor.state.doc, templates[0], true)
  ).toBe(false)
  expect(editor.contents.value).toBe(source)
})
