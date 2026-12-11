import '@src/lib/projectSession/next/testFeature'
import { act, render, screen } from '@testing-library/react'
import { contribute, plugins, provide, Registry } from 'plankton'
import { beforeAll, expect, it, vi } from 'vitest'
import { EditorsPane } from '@src/lib/editors/EditorsPane'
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
  createTestSettings,
  createTestKclScene,
} from '@src/lib/kcl/testFixtures'
import { LayoutType } from '@src/lib/layout/types'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { commandsFacet } from '@src/registry/contracts/commands'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { settingsService } from '@src/registry/contracts/settings'
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'
import modelTreePlugin from './index'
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

it('opens Model Tree as a full editor and executes KCL without a viewport', async () => {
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
  vi.mocked(resource.runtime.execute).mockResolvedValue(
    resource.runtime.state.peek()
  )
  vi.mocked(openKclGeometryExecution).mockResolvedValue({
    ...resource,
    presentation: 'geometry-only',
  })
  const registry = new Registry()
  await registry.configure([
    editorsExtension,
    executorsExtension,
    kclExtension,
    modelTreePlugin,
    provide(fileOperationsService, testFileOperations),
    provide(settingsService, createTestSettings()),
    contribute(wasmPromiseFacet, () => new Promise<ModuleType>(() => {})),
  ])
  let mounted: ReturnType<typeof render> | undefined
  try {
    const toggle = registry.required(
      registry.get(plugins).find((plugin) => plugin.id === 'ifc-model-tree')!
        .service
    )
    await toggle.enable()
    const editors = registry.required(editorsService)
    const editor = requireSuccess(editors.createEditor('answer = 42'))
    requireSuccess(editors.setLanguage(editor.id, 'kcl'))
    const tree = requireSuccess(editors.createView(editor, 'kcl.model-tree'))
    mounted = render(
      <EditorsPane
        editors={editors}
        layout={{
          id: 'editors',
          label: 'Editors',
          type: LayoutType.Simple,
          areaType: 'editors',
        }}
      />
    )
    await vi.waitFor(() =>
      expect(resource.runtime.execute).toHaveBeenCalledOnce()
    )
    const executor = registry.required(executorsService).executors.peek()[0]
    const capabilities = registry.get(executorCapabilityFacet)
    const capability = capabilities.find((c) => c.id === 'kcl.model-tree')!
    const sourceCapture = capabilities.find((c) => c.id === 'kcl.execution')!
    expect(
      await screen.findByRole('heading', { name: 'Model Tree' })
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
      .find((c) => c.id === KCL_RENDER_COMMAND)!
    await act(async () => {
      await renderCode.onSubmit()
    })
    await vi.waitFor(() =>
      expect(resource.runtime.execute).toHaveBeenCalledTimes(2)
    )
    const sibling = requireSuccess(editors.createView(editor, 'kcl.model-tree'))
    await act(async () => {
      await executor.run(sourceCapture)
    })
    await vi.waitFor(() =>
      expect(resource.runtime.execute).toHaveBeenCalledTimes(3)
    )
    expect(openKclGeometryExecution).toHaveBeenCalledOnce()
    act(() => {
      editors.closeView(sibling.id)
    })
    expect(resource.dispose).not.toHaveBeenCalled()
    expect(openKclScene).not.toHaveBeenCalled()
    expect(executor.result(capability).peek().error).toBeUndefined()
    await act(async () => {
      await toggle.disable()
    })
    await vi.waitFor(() => expect(resource.dispose).toHaveBeenCalledOnce())
    expect(
      editors
        .viewState(tree)
        .peek()
        .available.some((view) => view.id === 'kcl.model-tree')
    ).toBe(false)
    expect(editor.contents.peek()).toBe('answer = 42')
  } finally {
    mounted?.unmount()
    await registry.dispose()
  }
})
