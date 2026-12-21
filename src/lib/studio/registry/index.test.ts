import { signal } from '@preact/signals-core'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { exportSave } from '@src/lib/exportSave'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { modelingTestContext } from '@src/lib/kcl/modeling/testContext'
import {
  modelingInteractionViewsFacet,
  type ModelingViewContext,
  modelingViewContextsService,
} from '@src/lib/kcl/registry/contract'
import studio from '@src/lib/studio/registry'
import { Studio, type StudioRenderer } from '@src/lib/studio/studio'
import { createArrangement } from '@src/lib/workspaces/layout'
import { workspaceChoices } from '@src/lib/workspaces/matching'
import {
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import type { ActiveWorkspace } from '@src/lib/workspaces/tabs'
import {
  commandsFacet,
  commandSystemService,
  contextualCommandsService,
  MODE_MODELING_COMMAND_SCOPE,
} from '@src/registry/contracts/commands'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import {
  projectSession,
  type ProjectSessionService,
} from '@src/registry/contracts/projectSession'
import { provideWasmPromise } from '@src/registry/contracts/wasm'
import { commandsExtension } from '@src/registry/extensions/commands'
import { type CapabilityOf, provide, Registry } from 'plankton'
import { createElement } from 'react'
import toast from 'react-hot-toast'
import { Color, Mesh } from 'three'
import { MeshStandardNodeMaterial } from 'three/webgpu'
import { expect, it, onTestFinished, vi } from 'vitest'

vi.mock('@src/lib/exportSave', () => ({ exportSave: vi.fn() }))
vi.mock('react-hot-toast', () => ({
  default: {
    loading: vi.fn(() => 'progress'),
    dismiss: vi.fn(),
    error: vi.fn(),
  },
}))

async function setup() {
  vi.clearAllMocks()
  onTestFinished(() => {
    vi.restoreAllMocks()
  })
  const toggle = vi.spyOn(Studio.prototype, 'toggle').mockReturnValue(undefined)
  const capture = vi
    .spyOn(Studio.prototype, 'capture')
    .mockResolvedValue(new Blob(['png']))
  const dispose = vi.spyOn(Studio.prototype, 'dispose')
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const legacy = { localRenderer: {} }
  const models = signal(new Map<EditorAreaGroup, ModelingViewContext>())
  const selection = signal<ActiveWorkspace>()
  await registry.configure([
    studio,
    commandsExtension,
    provideWasmPromise(() => new Promise(() => {})),
    provide(fileOperationsService, testFileOperations),
    provide(modelingViewContextsService, models),
    provide(workspaceTabsService, { selection } as CapabilityOf<
      typeof workspaceTabsService
    >),
    provide(projectSession, {
      project: signal({ executingEditor: signal({ sceneInfra: legacy }) }),
    } as unknown as ProjectSessionService),
  ])
  const [preview, save] = registry.get(commandsFacet)
  return {
    registry,
    preview,
    save,
    legacy,
    models,
    toggle,
    capture,
    dispose,
    selection,
  }
}

it('offers Rendering alongside Modeling and saves from the displayed viewport', async () => {
  const { registry, selection, preview, capture } = await setup()
  const [candidate] = registry.get(workspaceDefinitionsFacet)
  const workspace = candidate.workspace
  const modeling = { ...workspace, id: 'modeling', label: 'Modeling' }
  const { options, workspace: initial } = workspaceChoices(
    [candidate, { workspace: modeling }],
    {
      tab: {
        scope: 'file',
        file: { path: 'main.kcl', project: { kind: 'local', path: '/model' } },
      },
      available: [{ id: 'kcl.modeling' }],
    }
  )
  expect(initial).toBe(modeling)
  expect(options).toContain(workspace)
  const select = vi.fn()
  const active = {
    options,
    workspace: modeling,
    tabId: 'current',
    arrangement: createArrangement(modeling),
    select,
  }
  selection.value = active
  const model = modelingTestContext('local')
  onTestFinished(model.dispose)
  const face = new Mesh(
    undefined,
    new MeshStandardNodeMaterial({
      color: new Color(0.9, 0.9, 0.9),
      metalness: 1,
      roughness: 0.7,
    })
  )
  const localRenderer = {
    getStudioView: () => ({
      device: {},
      width: 1280,
      height: 720,
      faces: [face] as readonly Mesh[],
    }),
  } as StudioRenderer
  const [controls] = registry.get(modelingInteractionViewsFacet)
  const view = controls.create(
    { ...model.context, localRenderer },
    { id: 'kcl.modeling' }
  )
  if (view instanceof Error) throw view
  const release = vi.fn()
  const watch = vi
    .spyOn(Studio.prototype, 'watch')
    .mockImplementation((_, __, ready) => {
      ready(true)
      return release
    })
  const { unmount } = render(createElement(view.Component))
  fireEvent.click(screen.getByRole('button', { name: 'Rendering' }))
  expect(select).toHaveBeenCalledWith('rendering')
  expect(screen.queryByRole('button', { name: 'Save Render' })).toBeNull()
  act(() => {
    selection.value = { ...active, workspace }
  })
  const save = screen.getByRole('button', { name: 'Save Render' })
  const lights = screen.getByRole('combobox', { name: 'Lighting' })
  const tracing = screen.getByRole('checkbox', { name: 'Path tracing' })
  expect(lights).toHaveValue('Directional')
  expect(tracing).toBeChecked()
  fireEvent.change(lights, { target: { value: 'Side Light' } })
  await waitFor(() =>
    expect(watch).toHaveBeenLastCalledWith(
      localRenderer,
      expect.objectContaining({ lighting: 'Side Light' }),
      expect.any(Function)
    )
  )
  const settings = screen.getByRole('button', { name: 'Render settings' })
  fireEvent.click(settings)
  const background = screen.getByRole('combobox', { name: 'Background' })
  const material = screen.getByRole('combobox', { name: 'Material' })
  fireEvent.change(background, { target: { value: 'Transparent' } })
  fireEvent.change(material, { target: { value: 'Copper' } })
  await waitFor(() =>
    expect(watch).toHaveBeenLastCalledWith(
      localRenderer,
      { lighting: 'Side Light', background: 'Transparent', material: 'Copper' },
      expect.any(Function)
    )
  )
  const width = screen.getByRole('spinbutton', { name: 'Width' })
  const height = screen.getByRole('spinbutton', { name: 'Height' })
  expect(width).toHaveValue(5120)
  expect(height).toHaveValue(2880)
  fireEvent.change(width, { target: { value: '' } })
  expect(save).toBeDisabled()
  expect(screen.getByRole('alert')).toHaveTextContent('whole numbers')
  fireEvent.click(screen.getByRole('button', { name: 'Reset to 5K' }))
  expect(width).toHaveValue(5120)
  fireEvent.change(width, { target: { value: '1200' } })
  fireEvent.change(height, { target: { value: '800' } })
  expect(save).toBeEnabled()
  fireEvent.click(settings)
  face.material.metalness = 0
  fireEvent.click(settings)
  expect(screen.getByRole('combobox', { name: 'Material' })).toBeDisabled()
  fireEvent.click(settings)
  fireEvent.click(tracing)
  await waitFor(() => expect(tracing).not.toBeChecked())
  fireEvent.click(save)
  await waitFor(() => expect(exportSave).toHaveBeenCalledOnce())
  expect(capture.mock.calls[0][0]).toBe(localRenderer)
  fireEvent.click(screen.getByRole('button', { name: 'Back to Modeling' }))
  expect(select).toHaveBeenCalledWith('modeling')
  await preview.onSubmit()
  expect(select).toHaveBeenCalledTimes(3)
  unmount()
  expect(release).toHaveBeenCalledTimes(watch.mock.calls.length)
})

it('targets the live editor and drops pending output when Studio is removed', async () => {
  const { preview, save, legacy, registry, toggle, capture, dispose } =
    await setup()
  const dismiss = vi.spyOn(toast, 'dismiss')
  expect(preview.displayName).toBe('Toggle Rendering Mode')
  expect(save.displayName).toBe('Save Render')
  expect(preview.scopes).toEqual([MODE_MODELING_COMMAND_SCOPE])
  await preview.onSubmit()
  expect(toggle.mock.calls[0][0]).toBe(legacy.localRenderer)
  const pending = Promise.withResolvers<Blob>()
  capture.mockReturnValueOnce(pending.promise)
  legacy.localRenderer = {}
  const saving = save.onSubmit()
  expect(capture.mock.calls[0][0]).toBe(legacy.localRenderer)
  const progress = capture.mock.calls[0][1]
  progress?.(25)
  expect(toast.loading).toHaveBeenLastCalledWith(
    expect.stringContaining('25%'),
    { id: 'progress' }
  )
  await save.onSubmit()
  expect(capture).toHaveBeenCalledOnce()
  await registry.configure([])
  expect(dismiss).toHaveBeenCalledWith('progress')
  progress?.(50)
  expect(toast.loading).toHaveBeenCalledTimes(2)
  pending.resolve(new Blob(['png']))
  await saving
  expect(dispose).toHaveBeenCalledOnce()
  expect(exportSave).not.toHaveBeenCalled()
})

it('keeps the palette view during encoding and never substitutes another model', async () => {
  const { registry, models, preview, save, capture, toggle } = await setup()
  const palette = registry.required(commandSystemService)
  const view = {} as EditorAreaGroup
  const localRenderer = {}
  models.value.set(view, { localRenderer } as ModelingViewContext)
  registry
    .required(contextualCommandsService)
    .register({
      view,
      commands: signal([]),
      scopes: signal([MODE_MODELING_COMMAND_SCOPE]),
    })
    .offerInPalette()
  palette.send({ type: 'Open' })
  palette.send({ type: 'Select command', data: { command: save } })
  expect(capture.mock.calls[0][0]).toBe(localRenderer)
  expect(palette.actor.getSnapshot().matches('Closed')).toBe(true)
  await vi.waitFor(() => expect(exportSave).toHaveBeenCalledOnce())
  expect(vi.mocked(exportSave).mock.calls[0][0].files).toEqual([
    { name: 'render.png', contents: new TextEncoder().encode('png') },
  ])
  models.value = new Map()
  palette.send({ type: 'Open' })
  palette.send({ type: 'Select command', data: { command: preview } })
  expect(toggle).not.toHaveBeenCalled()
  expect(toast.error).toHaveBeenCalledOnce()
})
