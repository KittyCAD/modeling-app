import { signal } from '@preact/signals-core'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { exportSave } from '@src/lib/exportSave'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import {
  type ModelingViewContext,
  modelingViewContextsService,
} from '@src/lib/kcl/registry/contract'
import studio from '@src/lib/studio/registry'
import { Studio } from '@src/lib/studio/studio'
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
import { provide, Registry } from 'plankton'
import toast from 'react-hot-toast'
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
  await registry.configure([
    studio,
    commandsExtension,
    provideWasmPromise(() => new Promise(() => {})),
    provide(fileOperationsService, testFileOperations),
    provide(modelingViewContextsService, models),
    provide(projectSession, {
      project: signal({ executingEditor: signal({ sceneInfra: legacy }) }),
    } as unknown as ProjectSessionService),
  ])
  const [preview, save] = registry.get(commandsFacet)
  return { registry, preview, save, legacy, models, toggle, capture, dispose }
}

it('targets the live editor and drops pending output when Studio is removed', async () => {
  const { preview, save, legacy, registry, toggle, capture, dispose } =
    await setup()
  const dismiss = vi.spyOn(toast, 'dismiss')
  expect(preview.displayName).toBe('Toggle Studio Mode')
  expect(save.displayName).toBe('Save Studio Render')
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
    { name: 'studio-render.png', contents: new TextEncoder().encode('png') },
  ])
  models.value = new Map()
  palette.send({ type: 'Open' })
  palette.send({ type: 'Select command', data: { command: preview } })
  expect(toggle).not.toHaveBeenCalled()
  expect(toast.error).toHaveBeenCalledOnce()
})
