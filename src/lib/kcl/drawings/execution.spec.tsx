import { createEditorCleanup } from '@src/lib/editors/lifecycle'
import { editorGeometryService } from '@src/lib/kcl/registry/contract'
import type { Feature } from '@kittycad/lib'
import { encode } from '@msgpack/msgpack'
import { signal } from '@preact/signals-core'
import {
  cleanup,
  render,
  screen,
  act,
  fireEvent,
  within,
} from '@testing-library/react'
import { Registry, provide } from 'plankton'
import {
  afterEach,
  beforeAll,
  expect,
  it,
  vi,
  onTestFinished,
  assert,
} from 'vitest'
import editorsExtension from '@src/lib/editors/registry'
import {
  editorsService,
  workspaceAreasFacet,
} from '@src/lib/editors/registry/contract'
import executorsExtension from '@src/lib/executors/registry'
import {
  executorCapabilityFacet,
  executorsService,
} from '@src/lib/executors/registry/contract'
import { requireSuccess } from '@src/lib/editors/testViews'
import { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import kclExtension from '@src/lib/kcl/registry'
import * as sceneConnection from '@src/lib/kcl/scene/connection'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { defineBooleanExtensionSetting } from '@src/lib/settings/extensionSettings'
import { waitForProjectShellSettled } from '@src/lib/projectSession/next/feature'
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

async function setup() {
  const closeConnection = vi.fn()
  const connection = vi
    .spyOn(sceneConnection, 'connectScene')
    .mockImplementation(async ({ presentation }) => ({
      id: 'drawing-test-session',
      presentation,
      mediaStream: undefined,
      send: async () => null,
      resize: async () => {},
      attachVideo: () => new Error('No video stream'),
      dispose: closeConnection,
    }))
  vi.spyOn(ConnectionManager.prototype, 'isReady', 'get').mockReturnValue(true)
  vi.spyOn(ConnectionManager.prototype, 'geometryOnly', 'get').mockReturnValue(
    true
  )
  vi.spyOn(
    ConnectionManager.prototype,
    'fireModelingCommandFromWasm'
  ).mockImplementation(() => {})
  const startExecution = vi.spyOn(
    ConnectionManager.prototype,
    'startNewSession'
  )
  vi.spyOn(
    ConnectionManager.prototype,
    'sendModelingCommandFromWasm'
  ).mockImplementation(async (id, _range, command) => {
    const request = JSON.parse(command)
    const resp =
      request.type === 'modeling_cmd_batch_req'
        ? {
            type: 'modeling_batch',
            data: {
              responses: Object.fromEntries(
                request.requests.map(({ cmd_id }: { cmd_id: string }) => [
                  cmd_id,
                  { response: { type: 'empty' } },
                ])
              ),
            },
          }
        : { type: 'modeling', data: { modeling_response: { type: 'empty' } } }
    return encode({ success: true, request_id: id, resp })
  })
  const registry = new Registry()
  const flags = signal(new Set<Feature>(['drawings']))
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
  const drawingModeAvailable = () =>
    registry.get(workspaceAreasFacet).some(({ id }) => id === 'drawings.sheet')
  onTestFinished(() => registry.dispose())
  await registry.configure([
    editorsExtension,
    executorsExtension,
    kclExtension,
    provide(userFeaturesService, features as UserFeaturesRegistryService),
    provide(fileOperationsService, testFileOperations),
    provide(settingsService, settings),
    provideWasmPromise(() => Promise.resolve(wasm)),
  ])
  await waitForProjectShellSettled(registry, signalForSetup)
  expect(drawingModeAvailable()).toBe(true)

  flags.value = new Set()
  await waitForProjectShellSettled(registry, signalForSetup)
  const editors = registry.required(editorsService)
  expect(drawingModeAvailable()).toBe(false)
  const parameters = requireSuccess(
    editors.openEditor(
      '/parameters.kcl',
      '@settings(kclVersion = "4.0-preview")\nexport height = 2in'
    )
  )
  const editor = requireSuccess(
    editors.openEditor(
      '/main.kcl',
      `@settings(kclVersion = "4.0-preview", defaultLengthUnit = cm)
import height from "parameters.kcl"
sheet = drawing::standardSheet(size = drawing::SheetSize::AnsiA, orientation = drawing::SheetOrientation::Landscape)
mixed = drawing::customSheet(width = 8, height = height, orientation = drawing::SheetOrientation::Landscape, name = "Mixed units")`
    )
  )
  flags.value = new Set(['drawings'])
  await waitForProjectShellSettled(registry, signalForSetup)
  const setHeight = (height: string) => {
    act(() =>
      parameters.dispatch({
        changes: {
          from: parameters.state.doc.length - 3,
          to: parameters.state.doc.length,
          insert: height,
        },
      })
    )
  }
  const mount = () => {
    const view = requireSuccess(
      editors.createAreaGroup(editor, 'drawings.sheet')
    )
    const binding = editors.areaState(view).peek().binding
    assert(binding.type === 'ready')
    const { Component } = binding
    const mounted = render(<Component editor={editor} instance={view} active />)

    return {
      ui: within(mounted.container),
      close: () => {
        mounted.unmount()
        editors.closeAreaGroup(view.id)
      },
    }
  }
  return {
    registry,
    editor,
    mount,
    setHeight,
    automaticallyRender,
    connection,
    startExecution,
    closeConnection,
    flags,
    drawingModeAvailable,
    signalForSetup,
  }
}

it('updates working imports automatically or on Render and releases each temporary connection', async () => {
  const {
    registry,
    editor,
    mount,
    setHeight,
    automaticallyRender,
    connection,
    startExecution,
    closeConnection,
    flags,
    drawingModeAvailable,
    signalForSetup,
  } = await setup()
  mount()
  expect(await screen.findByRole('tab', { name: 'sheet' })).toHaveAttribute(
    'title',
    'ANSI A: 11 in x 8.5 in'
  )
  expect(screen.getByRole('tab', { name: 'mixed' })).toHaveAttribute(
    'title',
    'Mixed units: 8 cm x 2 in'
  )
  expect(connection).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      presentation: 'local',
      kclVersion: '4.0-preview',
    })
  )
  expect(startExecution).toHaveBeenCalled()

  setHeight('3in')
  await vi.waitFor(() =>
    expect(screen.getByRole('tab', { name: 'mixed' })).toHaveAttribute(
      'title',
      'Mixed units: 8 cm x 3 in'
    )
  )
  act(() => {
    automaticallyRender.user = false
  })
  setHeight('5in')
  expect(await screen.findByText(/Drawings are out of date/)).toBeVisible()
  expect(screen.getByRole('tab', { name: 'mixed' })).toHaveAttribute(
    'title',
    'Mixed units: 8 cm x 3 in'
  )
  const executor = registry
    .required(executorsService)
    .executors.peek()
    .find((executor) => executor.editor === editor)
  const capability = registry
    .get(executorCapabilityFacet)
    .find(({ id }) => id === 'kcl.execution')
  if (!executor || !capability) throw new Error('KCL execution is unavailable')
  await act(() => executor.run(capability))
  await vi.waitFor(() =>
    expect(screen.getByRole('tab', { name: 'mixed' })).toHaveAttribute(
      'title',
      'Mixed units: 5 in x 8 cm'
    )
  )
  expect(connection).toHaveBeenCalledTimes(3)
  await vi.waitFor(() => expect(closeConnection).toHaveBeenCalledTimes(3))

  await act(async () => {
    flags.value = new Set()
    await waitForProjectShellSettled(registry, signalForSetup)
  })
  expect(drawingModeAvailable()).toBe(false)
  await vi.waitFor(() => expect(closeConnection).toHaveBeenCalledTimes(3))
})

it('opens detached sheets offline after the original executor closes, then reconnects on a cache miss', async () => {
  const {
    registry,
    editor,
    mount,
    connection,
    closeConnection,
    startExecution,
    setHeight,
  } = await setup()
  const service = registry.required(executorsService)
  const executor = requireSuccess(service.createExecutor(editor))
  const { evaluation } = registry.required(editorGeometryService)
  await executor.run(evaluation)
  expect(
    executor.result(evaluation).peek().data?.model.variables
  ).toHaveProperty('mixed')
  service.closeExecutor(executor.id)
  await vi.waitFor(() => expect(closeConnection).toHaveBeenCalledOnce())
  connection.mockClear().mockResolvedValueOnce(new Error('Offline'))
  startExecution.mockClear()

  mount()
  const mixed = await screen.findByRole('tab', { name: 'mixed' })
  expect(mixed).toHaveAttribute('title', 'Mixed units: 8 cm x 2 in')
  fireEvent.click(mixed)
  expect(connection).not.toHaveBeenCalled()
  expect(startExecution).not.toHaveBeenCalled()

  setHeight('3in')
  const retry = await screen.findByRole('button', { name: /Reconnect$/ })
  expect(connection).toHaveBeenCalledOnce()
  expect(startExecution).not.toHaveBeenCalled()
  fireEvent.click(retry)
  expect(
    await screen.findByRole('tab', { name: 'mixed', selected: true })
  ).toHaveAttribute('title', 'Mixed units: 8 cm x 3 in')
  expect(connection).toHaveBeenCalledTimes(2)
  expect(startExecution).toHaveBeenCalled()
})

it('shares the live model and keeps independent sheet panes after the solids reader closes', async () => {
  const {
    registry,
    editor,
    mount,
    connection,
    closeConnection,
    startExecution,
    setHeight,
    automaticallyRender,
  } = await setup()
  const cleanup = createEditorCleanup()
  onTestFinished(cleanup.dispose)
  const geometry = registry.required(editorGeometryService)
  const live = requireSuccess(geometry.acquire(editor, cleanup.onDispose))
  await vi.waitFor(() => expect(live.currentResult.peek()).toBeDefined())
  startExecution.mockClear()
  const left = mount()
  const right = mount()
  fireEvent.click(await left.ui.findByRole('tab', { name: 'mixed' }))
  expect(
    await right.ui.findByRole('tab', { name: 'sheet', selected: true })
  ).toBeVisible()
  expect(
    left.ui.getByRole('tab', { name: 'mixed', selected: true })
  ).toBeVisible()
  const transform = (pane: ReturnType<typeof mount>) =>
    pane.ui.getByRole('img', { name: /drawing sheet$/ }).parentElement?.style
      .transform
  const original = transform(left)
  const other = transform(right)
  fireEvent.click(left.ui.getByRole('button', { name: 'Zoom in' }))
  await vi.waitFor(() => expect(transform(left)).not.toBe(original))
  expect(transform(right)).toBe(other)
  expect(startExecution).not.toHaveBeenCalled()
  setHeight('4in')
  await vi.waitFor(() => {
    for (const pane of [left, right])
      expect(pane.ui.getByRole('tab', { name: 'mixed' })).toHaveAttribute(
        'title',
        'Mixed units: 4 in x 8 cm'
      )
  })
  expect(startExecution).toHaveBeenCalled()
  startExecution.mockClear()
  act(() => cleanup.dispose())
  await vi.waitFor(() => expect(closeConnection).toHaveBeenCalledOnce())
  expect(live.executor.currentResource(geometry.evaluation)).toBeUndefined()
  expect(connection).toHaveBeenCalledOnce()
  expect(startExecution).not.toHaveBeenCalled()
  act(() => {
    automaticallyRender.user = false
  })
  setHeight('3in')
  expect(screen.getAllByText(/Drawings are out of date/)).toHaveLength(2)
  expect(startExecution).not.toHaveBeenCalled()
  const source = registry
    .get(executorCapabilityFacet)
    .find((c) => c.id === 'kcl.execution')
  assert.isDefined(source)
  await act(() => live.executor.run(source))
  await vi.waitFor(() => {
    for (const pane of [left, right])
      expect(pane.ui.getByRole('tab', { name: 'mixed' })).toHaveAttribute(
        'title',
        'Mixed units: 8 cm x 3 in'
      )
  })
  left.close()
  fireEvent.click(right.ui.getByRole('tab', { name: 'mixed' }))
  expect(
    right.ui.getByRole('tab', { name: 'mixed', selected: true })
  ).toBeVisible()
  expect(connection).toHaveBeenCalledTimes(2)
})
