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
import { KCL_RENDER_COMMAND } from '@src/lib/kcl/registry/renderCommands'
import { openKclGeometryExecution, openKclScene } from '@src/lib/kcl/scene/open'
import {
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
import { act, render, screen } from '@testing-library/react'
import { contribute, provide, Registry, slot } from 'plankton'
import { assert, beforeAll, expect, it, vi } from 'vitest'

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

it('offers Model Tree for KCL files and shares one geometry session across Areas', async () => {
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
  vi.mocked(openKclGeometryExecution).mockResolvedValue({
    send: vi.fn(),
    isConnected: resource.isConnected,
    runtime: resource.runtime,
    dispose: resource.dispose,
    presentation: 'geometry-only',
  })
  const registry = new Registry()
  const kcl = slot(kclExtension)
  await registry.configure([
    editorsExtension,
    executorsExtension,
    kcl,
    modelTreePlugin,
    userFeaturesExtension,
    provide(fileOperationsService, testFileOperations),
    provide(settingsService, createTestSettings()),
    contribute(wasmPromiseFacet, () => new Promise<ModuleType>(() => {})),
  ])
  let mounted: ReturnType<typeof render> | undefined
  try {
    await setFeatures(registry, ifcFeature)
    const toggle = registry.required(ifcPlugin(registry).service)
    await toggle.enable()
    await waitForProjectShellSettled(registry)
    const editors = registry.required(editorsService)
    const editor = requireSuccess(editors.createEditor('answer = 42'))
    requireSuccess(editors.setLanguage(editor.id, 'kcl'))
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
      await renderCode.onSubmit()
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
    act(() => {
      editors.closeAreaGroup(sibling.id)
    })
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
    await act(async () => {
      await registry.replace(kcl, [])
    })
    await vi.waitFor(() => expect(resource.dispose).toHaveBeenCalledOnce())
    expect(registry.get(executorCapabilityFacet)).not.toContain(capability)
    await act(async () => {
      await registry.replace(kcl, kclExtension)
    })
    await vi.waitFor(() =>
      expect(openKclGeometryExecution).toHaveBeenCalledTimes(2)
    )
    expect(
      await screen.findByRole('button', { name: 'Write IFC' })
    ).toBeEnabled()
    await act(async () => {
      await setFeatures(registry)
    })
    await vi.waitFor(() => expect(resource.dispose).toHaveBeenCalledTimes(2))
    expect(
      editors
        .areaState(tree)
        .peek()
        .available.some((view) => view.id === 'kcl.model-tree')
    ).toBe(false)
    expect(editor.contents.peek()).toBe('answer = 43')
  } finally {
    mounted?.unmount()
    await registry.dispose()
  }
})
