import { createNativeContext } from '@src/lib/wasmRuntime'
import { assertParse, execStateFromRust } from '@src/lang/wasm'
import { createCamExecutor } from '@src/lib/cam/executor'
import example from '@src/lib/cam/facing.kcl?raw'
import cam from '@src/lib/cam/registry'
const received = vi.hoisted(() => vi.fn())
vi.mock('@src/lib/cam/step.worker?worker', () => ({
  default: class {
    postMessage = received
    terminate() {}
  },
}))
import type { Feature } from '@kittycad/lib'
import type ModelingAppFile from '@src/lib/modelingAppFile'
import { signal } from '@preact/signals-core'
import { cleanup, render, act } from '@testing-library/react'
import { Registry, provide } from 'plankton'
import {
  assert,
  afterEach,
  beforeAll,
  expect,
  it,
  vi,
  onTestFinished,
} from 'vitest'
import editorsExtension from '@src/lib/editors/registry'
import {
  editorsService,
  workspaceAreasFacet,
} from '@src/lib/editors/registry/contract'
import executorsExtension from '@src/lib/executors/registry'
import { requireSuccess } from '@src/lib/editors/testViews'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import kclExtension from '@src/lib/kcl/registry'
import * as scene from '@src/lib/kcl/scene/open'
import {
  createTestKclRuntime,
  createTestSettings,
} from '@src/lib/kcl/testFixtures'
import { defineBooleanExtensionSetting } from '@src/lib/settings/extensionSettings'
import {
  PROJECT_SHELL_FEATURE,
  waitForProjectShellSettled,
} from '@src/lib/projectSession/next/feature'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { settingsService } from '@src/registry/contracts/settings'
import {
  type UserFeaturesRegistryService,
  userFeaturesService,
} from '@src/registry/contracts/userFeatures'
import { provideWasmPromise } from '@src/registry/contracts/wasm'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { loadWasm } from '@src/unitTestUtils'

let wasm: ModuleType
beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  wasm = await loadWasm()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

async function setupCam() {
  const registry = new Registry()
  const flags = signal(new Set<Feature>())
  const features = {
    has: (flag: Feature, fallback: boolean) =>
      flags.value.has(flag) || fallback,
  } satisfies Pick<UserFeaturesRegistryService, 'has'>
  const settings = createTestSettings()
  const automaticallyRender = defineBooleanExtensionSetting({
    defaultValue: true,
    description: 'Automatically render changes',
  }).createSetting()
  const settingsWithAutomaticRendering = {
    ...settings.current.peek(),
    textEditor: { ...settings.current.peek().textEditor, automaticallyRender },
  }
  settings.current.value = settingsWithAutomaticRendering
  const signalForSetup = new AbortController().signal
  const camAvailable = () =>
    registry.get(workspaceAreasFacet).some(({ id }) => id === 'cam.step')
  onTestFinished(() => registry.dispose())
  await registry.configure([
    editorsExtension,
    executorsExtension,
    kclExtension,
    cam,
    provide(userFeaturesService, features as UserFeaturesRegistryService),
    provide(fileOperationsService, testFileOperations),
    provide(settingsService, settings),
    provideWasmPromise(() => Promise.resolve(wasm)),
  ])
  await waitForProjectShellSettled(registry, signalForSetup)
  expect(camAvailable()).toBe(false)

  flags.value = new Set([PROJECT_SHELL_FEATURE])
  await waitForProjectShellSettled(registry, signalForSetup)
  const editors = registry.required(editorsService)
  expect(camAvailable()).toBe(true)
  const bind = (path: string, contents: string) => {
    const editor = requireSuccess(editors.openEditor(path, contents))
    const instance = requireSuccess(editors.createAreaGroup(editor, 'cam.step'))
    const { binding, selected } = editors.areaState(instance).peek()
    expect(selected?.id).toBe('cam.step')
    if (binding.type !== 'ready') return assert.fail('CAM failed to bind')
    const { Component } = binding
    const view = render(
      <Component editor={editor} instance={instance} active />
    )
    return { editor, view }
  }
  return { bind, editors, flags, registry, signalForSetup, camAvailable }
}

it('reads STEP buffers locally and withdraws CAM with the project shell', async () => {
  const open = vi.spyOn(scene, 'openKclGeometryExecution')
  const { bind, editors, flags, registry, signalForSetup, camAvailable } =
    await setupCam()
  for (const path of ['/part.STEP', '/part.stp']) {
    const { view } = bind(path, 'ISO-10303-21;')
    await vi.waitFor(() =>
      expect(received).toHaveBeenCalledWith(
        new TextEncoder().encode('ISO-10303-21;')
      )
    )
    view.unmount()
    received.mockClear()
  }
  expect(open).not.toHaveBeenCalled()
  const text = requireSuccess(editors.openEditor('/readme.md', ''))
  const group = requireSuccess(editors.createAreaGroup(text))
  expect(
    editors
      .areaState(group)
      .peek()
      .available.some((area) => area.id === 'cam.step')
  ).toBe(false)
  flags.value = new Set()
  await waitForProjectShellSettled(registry, signalForSetup)
  expect(camAvailable()).toBe(false)
  flags.value = new Set([PROJECT_SHELL_FEATURE])
  await waitForProjectShellSettled(registry, signalForSetup)
  expect(camAvailable()).toBe(true)
})

it('ignores a KCL export overtaken by an edit and releases the geometry session on close', async () => {
  const runtime = createTestKclRuntime()
  const first = Promise.withResolvers<ModelingAppFile[]>()
  const latest = new Uint8Array([3, 4])
  runtime.exportModel
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce([{ name: 'part.step', contents: latest }])
  const dispose = vi.fn(async () => {})
  vi.spyOn(scene, 'openKclGeometryExecution').mockResolvedValue({
    presentation: 'geometry-only',
    runtime,
    isConnected: () => true,
    dispose,
  })
  const { bind } = await setupCam()
  const { editor, view } = bind(
    '/part.kcl',
    '@settings(kclVersion = 3.0)\nheight = 2mm'
  )
  await vi.waitFor(() =>
    expect(runtime.exportModel).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'step' })
    )
  )
  act(() =>
    editor.dispatch({
      changes: { from: editor.state.doc.length - 3, insert: '1' },
    })
  )
  await vi.waitFor(() => expect(received).toHaveBeenCalledWith(latest))
  await act(async () =>
    first.resolve([{ name: 'old.step', contents: new Uint8Array([1]) }])
  )
  expect(received).toHaveBeenCalledTimes(1)
  view.unmount()
  await vi.waitFor(() => expect(dispose).toHaveBeenCalledTimes(1))
})

it('passes a tagged KCL face through WASM to the CAM executor without invoking a planner', async () => {
  const ast = assertParse(example, wasm)
  const context = createNativeContext(
    wasm,
    {},
    {
      async readFile() {
        return new Uint8Array()
      },
      async exists() {
        return false
      },
      async getAllFiles() {
        return '[]'
      },
    }
  )
  try {
    const output = execStateFromRust(
      await context.executeMock(JSON.stringify(ast), '/stock.kcl', '{}', false)
    )
    const value = output.variables.finish
    if (value?.type !== 'CamFacing')
      return assert.fail('Expected an opaque facing operation')
    expect(value.value.motion).toBe('SCurve')
    expect(createCamExecutor().requests(output)).toEqual([value.value.faceId])
  } finally {
    context.free()
  }
})
