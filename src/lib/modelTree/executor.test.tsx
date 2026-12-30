import { signal } from '@preact/signals-core'
import { authService } from '@src/lib/auth/registry/contract'
import { runCommand } from '@src/lib/commands/operation'
import { createEditorCleanup } from '@src/lib/editors/lifecycle'
import editorsExtension from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { requireSuccess } from '@src/lib/editors/testViews'
import executorsExtension from '@src/lib/executors/registry'
import {
  executorCapabilityFacet,
  executorsService,
} from '@src/lib/executors/registry/contract'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import kclExtension from '@src/lib/kcl/registry'
import { editorGeometryService } from '@src/lib/kcl/registry/contract'
import { KCL_RENDER_COMMAND } from '@src/lib/kcl/registry/renderCommands'
import { openKclGeometryExecution, openKclScene } from '@src/lib/kcl/scene/open'
import {
  createTestAuth,
  createTestKclScene,
  createTestSettings,
} from '@src/lib/kcl/testFixtures'
import modelTreePlugin, { ifcFeature } from '@src/lib/modelTree/registry'
import { ifcPlugin, setFeatures } from '@src/lib/modelTree/testFeatures'
import { waitForProjectShellSettled } from '@src/lib/projectSession/next/feature'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { area } from '@src/lib/workspaces/presets'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { WorkspaceHost } from '@src/lib/workspaces/WorkspaceHost'
import { commandsFacet } from '@src/registry/contracts/commands'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { settingsService } from '@src/registry/contracts/settings'
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'
import userFeaturesExtension from '@src/registry/extensions/userFeatures'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { contribute, provide, Registry, slot } from 'plankton'
import { assert, beforeAll, expect, it, onTestFinished, vi } from 'vitest'

vi.mock('@src/lib/kcl/scene/open', () => ({
  openKclGeometryExecution: vi.fn(),
  openKclScene: vi.fn(),
}))
vi.mock('@src/lib/kcl/execution/nativeInputs', () => ({
  readKclVersion: vi.fn(async () => '3.0'),
  readKclFileExtensions: vi.fn(async () => ['kcl']),
}))
beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})

async function setup() {
  const resource = createTestKclScene()
  vi.mocked(openKclScene).mockClear()
  resource.runtime.state.value = {
    ...resource.runtime.state.peek(),
    variables: {
      ifcModel: {
        type: 'Object',
        constrainable: false,
        value: {
          id: { type: 'String', value: 'project' },
          kind: { type: 'String', value: 'Project' },
          name: { type: 'String', value: 'Demo' },
          tag: { type: 'String', value: 'D' },
        },
      },
    },
  }
  vi.mocked(resource.runtime.execute).mockImplementation(async () => {
    const next = { ...resource.runtime.state.peek() }
    resource.runtime.state.value = next
    return next
  })
  vi.mocked(openKclGeometryExecution).mockReset().mockResolvedValue({
    commands: resource.commands,
    send: vi.fn(),
    isConnected: resource.isConnected,
    runtime: resource.runtime,
    dispose: resource.dispose,
    presentation: 'geometry-only',
  })
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const token = signal('first')
  const wasm = signal(new Promise<ModuleType>(() => {}))
  const kcl = slot(kclExtension)
  await registry.configure([
    editorsExtension,
    executorsExtension,
    kcl,
    modelTreePlugin,
    userFeaturesExtension,
    provide(fileOperationsService, testFileOperations),
    provide(settingsService, createTestSettings()),
    provide(authService, createTestAuth(token)),
    contribute(wasmPromiseFacet, () => wasm.value),
  ])
  await setFeatures(registry, ifcFeature)
  const toggle = registry.required(ifcPlugin(registry).service)
  await toggle.enable()
  await waitForProjectShellSettled(registry)
  const editors = registry.required(editorsService)
  const editor = requireSuccess(editors.createEditor('answer = 42'))
  return { resource, registry, editors, editor, kcl, wasm, token }
}

it('shares live geometry across consumers until the final lease is released', async () => {
  const { registry, editors, editor, resource } = await setup()
  requireSuccess(editors.createAreaGroup(editor, 'editors.code'))
  const tree = requireSuccess(editors.createAreaGroup(editor, 'kcl.model-tree'))
  const cleanup = createEditorCleanup()
  const geometry = registry.required(editorGeometryService)
  const other = geometry.acquire(editor, cleanup.onDispose)
  expect(other).toBe(geometry.current(editor)?.view)
  await vi.waitFor(() =>
    expect(resource.runtime.execute).toHaveBeenCalledOnce()
  )
  editors.closeAreaGroup(tree.id)
  expect(resource.dispose).not.toHaveBeenCalled()
  cleanup.dispose()
  expect(geometry.current(editor)).toBeUndefined()
  expect(resource.dispose).toHaveBeenCalledOnce()
})

it('invalidates the shared tree when a runtime refresh fails with unchanged KCL', async () => {
  const { registry, editors, editor, resource } = await setup()
  requireSuccess(editors.createAreaGroup(editor, 'kcl.model-tree'))
  const executor = registry.required(executorsService).executors.peek()[0]
  const capability = registry
    .get(executorCapabilityFacet)
    .find((c) => c.id === 'kcl.model-tree')
  assert.isDefined(capability)
  const result = executor.result(capability)
  await vi.waitFor(() => expect(result.peek().stale).toBe(false))
  const previous = result.peek().data
  expect(previous).toBeDefined()
  vi.mocked(resource.runtime.execute).mockRejectedValueOnce(
    new Error('Failed to execute KCL')
  )
  resource.runtime.executionRevision.value++
  await vi.waitFor(() =>
    expect(resource.runtime.execute).toHaveBeenCalledTimes(2)
  )
  expect(result.peek().stale).toBe(true)
  expect(result.peek().running).toBe(false)
  const capture = registry
    .get(executorCapabilityFacet)
    .find((c) => c.id === 'kcl.execution')
  assert.isDefined(capture)
  await executor.run(capture)
  await vi.waitFor(() => expect(result.peek().stale).toBe(false))
  expect(result.peek().data).not.toBe(previous)
})

it('stops live geometry before registry teardown removes its inputs', async () => {
  const { registry, editors, editor, resource } = await setup()
  requireSuccess(editors.createAreaGroup(editor, 'kcl.model-tree'))
  await vi.waitFor(() =>
    expect(resource.runtime.execute).toHaveBeenCalledOnce()
  )
  await registry.dispose()
  expect(resource.runtime.execute).toHaveBeenCalledOnce()
  expect(resource.dispose).toHaveBeenCalledOnce()
})

it('settles an explicit request when the last tree closes but its executor survives', async () => {
  const { resource, registry, editors, editor } = await setup()
  requireSuccess(editors.setLanguage(editor.id, 'kcl'))
  const lease = requireSuccess(
    registry.required(executorsService).acquireExecutor(editor)
  )
  onTestFinished(lease.release)
  requireSuccess(editors.createAreaGroup(editor, 'editors.code'))
  const pending =
    Promise.withResolvers<ReturnType<typeof resource.runtime.state.peek>>()
  vi.mocked(resource.runtime.execute).mockReturnValueOnce(pending.promise)
  const tree = requireSuccess(editors.createAreaGroup(editor, 'kcl.model-tree'))
  const capability = registry
    .get(executorCapabilityFacet)
    .find((c) => c.id === 'kcl.model-tree')
  assert.isDefined(capability)
  await vi.waitFor(() =>
    expect(resource.runtime.execute).toHaveBeenCalledOnce()
  )
  const request = lease.executor.run(capability)
  expect(lease.executor.result(capability).peek().running).toBe(true)
  editors.closeAreaGroup(tree.id)
  expect(editor.signal.aborted).toBe(false)
  await vi.waitFor(() =>
    expect(lease.executor.result(capability).peek().running).toBe(false)
  )
  await request
  expect(lease.executor.result(capability).peek().data).toBeUndefined()
  pending.resolve(resource.runtime.state.peek())
})

it('offers Model Tree for KCL and untitled files and shares one session across Areas', async () => {
  const { resource, registry, editors, editor, kcl, wasm, token } =
    await setup()
  let mounted: ReturnType<typeof render> | undefined
  try {
    expect(editor.classification.peek()).toBeUndefined()
    const tree = requireSuccess(
      editors.createAreaGroup(editor, 'kcl.model-tree')
    )
    const text = requireSuccess(editors.openEditor('notes.txt', 'notes'))
    const notes = requireSuccess(editors.createAreaGroup(text))
    expect(
      editors
        .areaState(notes)
        .peek()
        .available.some((a) => a.id === 'kcl.model-tree')
    ).toBe(false)
    editors.closeAreaGroup(notes.id)
    const projects = createProjectSessionService(testFileOperations)
    const opening = projects.openProject({
      contents: { name: 'Demo', path: '/Demo', children: [] },
      metadata: { title: 'Demo', readWriteAccess: true },
    })
    mounted = render(
      <WorkspaceHost
        context={{
          scope: 'project',
          opening,
          editors,
          active: tree,
        }}
        areas={registry.get(workspaceAreasFacet)}
        layout={area('tree', 'file', 'kcl.model-tree')}
        update={vi.fn()}
      />
    )
    await screen.findByRole('button', { name: 'Write IFC' })
    expect(resource.runtime.execute).toHaveBeenCalledOnce()
    const executor = registry.required(executorsService).executors.peek()[0]
    const capabilities = registry.get(executorCapabilityFacet)
    const capability = capabilities.find((c) => c.id === 'kcl.model-tree')
    assert.isDefined(capability)
    const sourceCapture = capabilities.find((c) => c.id === 'kcl.execution')
    assert.isDefined(sourceCapture)
    expect(
      (await screen.findByRole('button', { name: 'Write IFC' })).closest(
        'header'
      )
    ).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Hide model tree pane' })
    ).not.toBeInTheDocument()
    expect(openKclGeometryExecution).toHaveBeenCalledOnce()
    expect(openKclScene).not.toHaveBeenCalled()
    expect(
      screen.queryByRole('region', { name: '3D scene' })
    ).not.toBeInTheDocument()
    const snapshot = vi.mocked(resource.runtime.execute).mock.calls[0][0]
    expect(executor.output.peek().get(capability)?.sources).toBe(snapshot)
    expect(executor.result(sourceCapture).peek().data?.sources).toBe(snapshot)
    act(() => tree.element.peek()?.focus())
    const renderCode = registry
      .get(commandsFacet)
      .find((c) => c.id === KCL_RENDER_COMMAND)
    assert.isDefined(renderCode)
    const firstCapture = executor.result(sourceCapture).peek().completed
    await act(async () => {
      await runCommand(renderCode)
    })
    expect(executor.result(sourceCapture).peek().completed).not.toBe(
      firstCapture
    )
    expect(resource.runtime.execute).toHaveBeenCalledOnce()
    const sibling = requireSuccess(
      editors.createAreaGroup(editor, 'kcl.model-tree')
    )
    await act(async () => {
      editor.dispatch({
        changes: {
          from: 0,
          to: editor.contents.peek().length,
          insert: 'answer = 43',
        },
      })
      await executor.run(sourceCapture)
    })
    await vi.waitFor(() =>
      expect(resource.runtime.execute).toHaveBeenCalledTimes(2)
    )
    expect(openKclGeometryExecution).toHaveBeenCalledOnce()
    expect(resource.dispose).not.toHaveBeenCalled()
    // The scene can move on independently of the editor's last source capture.
    await act(async () => {
      resource.runtime.executionRevision.value++
    })
    await vi.waitFor(() =>
      expect(resource.runtime.execute).toHaveBeenCalledTimes(3)
    )
    expect(screen.getByRole('button', { name: 'Write IFC' })).toBeEnabled()
    expect(openKclGeometryExecution).toHaveBeenCalledOnce()
    expect(openKclScene).not.toHaveBeenCalled()
    expect(executor.result(capability).peek().error).toBeUndefined()
    const pending =
      Promise.withResolvers<
        Awaited<ReturnType<typeof resource.runtime.exportModel>>
      >()
    vi.mocked(resource.runtime.exportModel).mockReturnValueOnce(pending.promise)
    fireEvent.click(screen.getByRole('button', { name: 'Write IFC' }))
    expect(resource.runtime.exportModel).toHaveBeenCalledOnce()
    await act(async () => {
      wasm.value = new Promise<ModuleType>(() => {})
    })
    await vi.waitFor(() =>
      expect(resource.runtime.execute).toHaveBeenCalledTimes(4)
    )
    expect(resource.dispose).toHaveBeenCalledOnce()
    await act(async () =>
      pending.resolve([{ name: 'retired.glb', contents: new Uint8Array() }])
    )
    expect(
      await screen.findByText('The current scene could not be exported.')
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Write IFC' })).toBeEnabled()
    await act(async () => {
      token.value = 'second'
    })
    await vi.waitFor(() =>
      expect(resource.runtime.execute).toHaveBeenCalledTimes(5)
    )
    expect(vi.mocked(openKclGeometryExecution).mock.lastCall?.[0].token).toBe(
      'second'
    )
    expect(screen.getByRole('button', { name: 'Write IFC' })).toBeEnabled()
    act(() => {
      editors.closeAreaGroup(sibling.id)
    })
    expect(resource.dispose).toHaveBeenCalledTimes(2)
    await act(async () => {
      await registry.replace(kcl, [])
    })
    await vi.waitFor(() => expect(resource.dispose).toHaveBeenCalledTimes(3))
    expect(registry.get(executorCapabilityFacet)).not.toContain(capability)
    await act(async () => {
      await registry.replace(kcl, kclExtension)
    })
    await vi.waitFor(() =>
      expect(openKclGeometryExecution).toHaveBeenCalledTimes(4)
    )
    expect(
      await screen.findByRole('button', { name: 'Write IFC' })
    ).toBeEnabled()
    await act(async () => {
      await setFeatures(registry)
    })
    await vi.waitFor(() => expect(resource.dispose).toHaveBeenCalledTimes(4))
    expect(
      editors
        .areaState(tree)
        .peek()
        .available.some((view) => view.id === 'kcl.model-tree')
    ).toBe(false)
    expect(editor.contents.peek()).toBe('answer = 43')
  } finally {
    mounted?.unmount()
  }
})
