import step from '@src/lib/step/registry'
import viewer from '@src/lib/viewer/registry'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { createArrangement, type Layout } from '@src/lib/workspaces/layout'
import { editorSelectionLinksService } from '@src/lib/editors/selectionBridges/contract'
import { createActor } from 'xstate'
import { commandBarMachine } from '@src/machines/commandBarMachine'
import { MachineManager } from '@src/lib/MachineManager'
import { createContextualCommands } from '@src/lib/commands/contextual'
import {
  commandSystemService,
  commandsFacet,
  contextualCommandsService,
} from '@src/registry/contracts/commands'
import {
  createEmptyPersistedKeymap,
  createKeymapTree,
  keymapService,
} from '@src/registry/contracts/keymap'
import { userFeaturesExtension } from '@src/registry/extensions/userFeatures'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { computed, signal } from '@preact/signals-core'
import { contribute, factory, provide, Registry, slot } from 'plankton'
import editorsExtension from '@src/lib/editors/registry'
import {
  editorsService,
  editorTabIndicatorsFacet,
} from '@src/lib/editors/registry/contract'
import { EditorsPane } from '@src/lib/editors/EditorsPane'
import { LayoutType } from '@src/lib/layout/types'
import { KCL_RENDER_COMMAND } from '@src/lib/kcl/registry/renderCommands'
import { requireSuccess } from '@src/lib/editors/testViews'
import executorsExtension from '@src/lib/executors/registry'
import { executorsService } from '@src/lib/executors/registry/contract'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import kclExtension, { kclEditorsExtension } from '@src/lib/kcl/registry'
import {
  modelingBehaviorService,
  modelingViewContextsService,
} from '@src/lib/kcl/registry/contract'
import { kclExecutionSettingsExtension } from '@src/lib/kcl/scene/executionSettingsRegistry'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import { createTabActions } from '@src/lib/workspaces/tabActions'
import { WorkspaceHost } from '@src/lib/workspaces/WorkspaceHost'
import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { area } from '@src/lib/workspaces/presets'
import { KclScene } from '@src/lib/kcl/modeling/KclScene'
import { modelingTestContext } from '@src/lib/kcl/modeling/testContext'
import type { ModelingBehavior } from '@src/lib/kcl/modeling/behavior'
import { kclExecutionSettingsService } from '@src/lib/kcl/scene/executionSettingsContract'
import type { KclSceneResource } from '@src/lib/kcl/scene/open'
import { openKclScene } from '@src/lib/kcl/scene/open'
import { initialiseWasm } from '@src/lang/wasmUtils'
import {
  readKclFileExtensions,
  readKclVersion,
} from '@src/lib/kcl/execution/nativeInputs'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { settingsService } from '@src/registry/contracts/settings'
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import {
  createTestKclScene,
  createTestSettings,
} from '@src/lib/kcl/testFixtures'
import {
  type SceneSource,
  sceneSourcesFacet,
} from '@src/lib/viewer/registry/contract'

const testKeymap = factory({
  create: () => ({
    items: [
      provide(keymapService, {
        keymap: signal(createKeymapTree([])),
        persistedKeymap: signal(createEmptyPersistedKeymap()),
        partialMatch: signal(false),
        applyScope: () => {},
        removeScope: () => {},
        getCurrentScopes: () => [],
        savePersistedKeymap: async () => {},
        addUserBinding: async () => {},
        removeUserBinding: async () => {},
        unbind: async () => {},
        suspendListening: () => () => {},
        handleKeyDown: () => false,
        focusScope: () => ({ onFocus: () => {}, onBlur: () => {} }),
      }),
    ],
  }),
})

// Registry tests exercise source capture and scene ownership. Tool dispatch uses
// the real command extension in machine/host.spec.tsx, where native code is available.
const testCommands = factory({
  create: () => {
    const actor = createActor(commandBarMachine, {
      input: {
        commands: [],
        machineManager: new MachineManager(),
        wasmInstancePromise: new Promise<ModuleType>(() => {}),
      },
    })
    const contextual = createContextualCommands()
    return {
      items: [
        provide(commandSystemService, {
          actor,
          send: (event) => actor.send(event),
          useState: () => actor.getSnapshot(),
        }),
        provide(contextualCommandsService, contextual),
      ],
      dispose: () => {
        actor.stop()
        contextual.dispose()
      },
    }
  },
})

// This suite checks registry/executor ownership. The real machine/native boundary is exercised by machine/host.spec.tsx.
vi.mock('@src/lib/kcl/machine/host', () => ({
  createMachineModelingHost: () => ({
    owner: signal(undefined),
    error: signal(undefined),
    dispose: async () => {},
    closeDialog: () => {},
  }),
}))
vi.mock('@src/clientSideScene/localRenderer/LocalWebGPUSceneView', () => ({
  LocalWebGPUSceneView: () => null,
}))
// The lazy Code menu pulls in generated command bindings absent from unit CI.
vi.mock('@src/lib/editors/CodeHeaderMenu', () => ({
  CodeHeaderMenu: () => null,
}))
vi.mock('@src/lib/kcl/featureTree/FeatureTreeMenu', () => ({
  FeatureTreeMenu: () => null,
}))
vi.mock('@src/lib/kcl/featureTree/FeatureTreeRows', () => ({
  FeatureTreeRows: () => null,
}))
vi.mock('@src/lib/kcl/scene/open', () => ({ openKclScene: vi.fn() }))
vi.mock('@src/lib/kcl/execution/nativeInputs', () => ({
  readKclVersion: vi.fn(async () => '3.0'),
  readKclFileExtensions: vi.fn(async () => ['kcl']),
}))
vi.mock('@src/lang/wasmUtils', () => ({
  initialiseWasm: vi.fn(() => new Promise<ModuleType>(() => {})),
}))
beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})
afterEach(() => vi.restoreAllMocks())

async function modelingRegistry(
  settingsProvider: ReturnType<typeof createTestSettings>,
  wasm = new Promise<ModuleType>(() => {}),
  tabs?: ReturnType<typeof createWorkspaceTabs>
) {
  const registry = new Registry()
  await registry.configure([
    tabs
      ? provide(
          workspaceTabsService,
          Object.assign(
            tabs,
            createTabActions(
              tabs,
              () => undefined,
              () => undefined,
              () => undefined
            )
          )
        )
      : [],
    testCommands,
    testKeymap,
    userFeaturesExtension,
    editorsExtension,
    executorsExtension,
    kclExtension,
    provide(fileOperationsService, testFileOperations),
    [
      [provide(settingsService, settingsProvider)],
      [contribute(wasmPromiseFacet, () => wasm)],
    ],
  ])
  return registry
}

it('resumes local tab A after B executes without running A again', async () => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(640)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(360)
  const scenes: KclSceneResource[] = []
  vi.mocked(openKclScene)
    .mockClear()
    .mockImplementation(async (options) => {
      const scene = createTestKclScene(options.presentation, {
        preferences: options.preferences,
      })
      scenes.push(scene)
      return scene
    })
  const settings = createTestSettings()
  settings.current.peek().modeling.useLocalRenderer.user = true
  const tabs = createWorkspaceTabs()
  const registry = await modelingRegistry(settings, undefined, tabs)
  const projects = createProjectSessionService(testFileOperations)
  const editors = registry.required(editorsService)
  function project(path: string, value: number) {
    const opening = projects.openProject({
      contents: { name: path, path, children: [] },
      metadata: { title: path, readWriteAccess: true },
    })
    const editor = requireSuccess(
      editors.createEditor(`@settings(kclVersion = 3.0)\nanswer = ${value}`)
    )
    requireSuccess(editors.setLanguage(editor.id, 'kcl'))
    const active = requireSuccess(
      editors.createAreaGroup(editor, 'kcl.modeling')
    )
    return () => {
      tabs.visitProject(
        {
          scope: 'project',
          project: { kind: 'local', path },
          file: 'main.kcl',
        },
        opening,
        projects.retain
      )
      const id = tabs.activeId.peek()
      if (!id) throw new Error('Missing project tab')
      tabs.bindPresentation(id, active, editors)
      return (
        <WorkspaceHost
          layout={area('model', 'file', 'kcl.modeling')}
          context={{
            scope: 'project',
            opening,
            editors,
            active,
            sceneLifetime: tabs.sceneLifetime,
          }}
          areas={registry.get(workspaceAreasFacet)}
          update={() => {}}
        />
      )
    }
  }
  const a = project('/A', 1)
  const mounted = render(a())
  const firstTab = tabs.activeId.peek()
  if (!firstTab) throw new Error('Missing first tab')
  try {
    await vi.waitFor(() =>
      expect(scenes[0]?.runtime.execute).toHaveBeenCalledOnce()
    )
    projects.suspend()
    const b = project('/B', 2)
    mounted.rerender(b())
    await vi.waitFor(() =>
      expect(scenes[1]?.runtime.execute).toHaveBeenCalledOnce()
    )
    expect(scenes[0].suspend).toHaveBeenCalledOnce()
    expect(scenes[0].dispose).not.toHaveBeenCalled()
    expect(scenes[0].element).not.toBeInTheDocument()
    mounted.rerender(a())
    await vi.waitFor(() => expect(scenes[0].element).toBeInTheDocument())
    for (const [options] of vi.mocked(openKclScene).mock.calls) {
      expect(options.presentation).toBe('local')
      expect(options.connectionPolicy).toBeUndefined()
    }
    expect(scenes[0].resume).toHaveBeenCalledTimes(2)
    expect(scenes).toHaveLength(2)
    expect(scenes[0].runtime.execute).toHaveBeenCalledOnce()
    mounted.rerender(b())
    tabs.close(firstTab)
    await vi.waitFor(() => expect(scenes[0].dispose).toHaveBeenCalledOnce())
    expect(scenes[1].dispose).not.toHaveBeenCalled()
  } finally {
    mounted.unmount()
    tabs.dispose()
    projects.closeProject()
    await registry.dispose()
  }
})

it.each([false, true])(
  'runs two visible Modeling Areas without competing for one connection (local rendering: %s)',
  async (local) => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(640)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(360)
    const shared: KclSceneResource[] = []
    const independent: KclSceneResource[] = []
    vi.mocked(openKclScene).mockImplementation(async (options) => {
      const scene = createTestKclScene(options.presentation, {
        preferences: options.preferences,
      })
      if (options.connectionPolicy) shared.push(scene)
      else independent.push(scene)
      return scene
    })
    const settings = createTestSettings()
    settings.current.peek().modeling.useLocalRenderer.user = local
    const registry = await modelingRegistry(settings)
    const projects = createProjectSessionService(testFileOperations)
    const opening = projects.openProject({
      contents: { name: 'Example', path: '/Example', children: [] },
      metadata: { title: 'Example', readWriteAccess: true },
    })
    try {
      const editors = registry.required(editorsService)
      const editor = requireSuccess(
        editors.createEditor('@settings(kclVersion = 3.0)\nanswer = 42')
      )
      requireSuccess(editors.setLanguage(editor.id, 'kcl'))
      const active = requireSuccess(
        editors.createAreaGroup(editor, 'kcl.modeling')
      )
      const tree = (
        collapsed: boolean,
        replaceOriginal = false,
        restoreCode = false
      ) => {
        const layout: Layout = {
          kind: 'split',
          id: 'root',
          direction: 'horizontal',
          sizes: [50, 50],
          children: [
            area(
              'left',
              'file',
              replaceOriginal ? 'editors.code' : 'kcl.modeling'
            ),
            area('right', 'file', 'kcl.modeling', collapsed),
          ],
        }
        return (
          <WorkspaceHost
            layout={
              restoreCode
                ? {
                    kind: 'split',
                    id: 'restored',
                    direction: 'horizontal',
                    sizes: [70, 30],
                    children: [
                      layout,
                      area('restored-code', 'file', 'editors.code'),
                    ],
                  }
                : layout
            }
            context={{
              scope: 'project',
              opening,
              editors,
              active,
            }}
            areas={registry.get(workspaceAreasFacet)}
            update={() => {}}
          />
        )
      }
      const mounted = render(tree(false))
      await vi.waitFor(() => {
        expect(shared).toHaveLength(1)
        expect(independent).toHaveLength(1)
        expect(shared[0].runtime.execute).toHaveBeenCalled()
        expect(independent[0].runtime.execute).toHaveBeenCalled()
      })
      const [primary] = shared
      const [additional] = independent
      expect(primary.runtime).not.toBe(additional.runtime)
      expect(primary.presentation).toBe(local ? 'local' : 'streamed')
      expect(additional.presentation).toBe(primary.presentation)
      expect(editors.areaGroups.peek().map((group) => group.editor)).toEqual([
        editor,
        editor,
      ])
      mounted.rerender(tree(true))
      await vi.waitFor(() => expect(additional.dispose).toHaveBeenCalledOnce())
      expect(primary.dispose).not.toHaveBeenCalled()
      expect(editors.areaGroups.peek()).toEqual([active])
      mounted.rerender(tree(false))
      await vi.waitFor(() => expect(independent).toHaveLength(2))
      const survivor = independent[1]
      // Revealing a missing Code placement wraps the previous root in a Split.
      mounted.rerender(tree(false, false, true))
      expect(survivor.dispose).not.toHaveBeenCalled()
      expect(primary.dispose).not.toHaveBeenCalled()
      mounted.rerender(tree(false, true))
      expect(survivor.dispose).not.toHaveBeenCalled()
      expect(editors.areaGroups.peek()).toHaveLength(2)
      mounted.unmount()
      await vi.waitFor(() => expect(survivor.dispose).toHaveBeenCalledOnce())
    } finally {
      projects.closeProject()
      await registry.dispose()
    }
  }
)

it('shows the selected file’s Feature Tree when the original Modeling Area is locked', async () => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(640)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(360)
  vi.mocked(openKclScene).mockImplementation(async ({ presentation }) =>
    createTestKclScene(presentation)
  )
  const registry = new Registry()
  const projects = createProjectSessionService(testFileOperations)
  const opening = projects.openProject({
    contents: {
      name: 'Example',
      path: '/Example',
      children: ['main.kcl', 'wheel.kcl'].map((name) => ({
        name,
        path: '/Example/' + name,
        children: null,
      })),
    },
    metadata: { title: 'Example', readWriteAccess: true },
  })
  await registry.configure([
    testCommands,
    testKeymap,
    editorsExtension,
    executorsExtension,
    kclExecutionSettingsExtension,
    kclEditorsExtension,
    provide(fileOperationsService, testFileOperations),
    provide(settingsService, createTestSettings()),
    contribute(wasmPromiseFacet, () => new Promise<ModuleType>(() => {})),
    provide(modelingBehaviorService, {
      create: async ({ editor, scene }) => ({
        presentation: computed(() =>
          scene.value
            ? {
                Component: () => <p>Model of {editor.src.peek()}</p>,
                FeatureTree: () => <p>Features of {editor.src.peek()}</p>,
                pickingEnabled: signal(true),
                attachCommands: () => () => {},
              }
            : undefined
        ),
        error: signal(undefined),
        closeDialog: () => {},
        dispose: async () => {},
      }),
    }),
  ])
  const editors = registry.required(editorsService)
  const open = (src: string) => {
    const editor = requireSuccess(editors.openEditor(src, '', opening))
    return requireSuccess(editors.createAreaGroup(editor, 'kcl.modeling'))
  }
  const main = open('/Example/main.kcl')
  const wheel = open('/Example/wheel.kcl')
  const left = area('left', 'file', 'kcl.modeling')
  const arrangement = createArrangement({
    id: 'user.split',
    label: 'Split',
    defaultScope: 'project',
    defaultVersion: 1,
    layout: {
      kind: 'split',
      id: 'root',
      direction: 'horizontal',
      sizes: [20, 40, 40],
      children: [
        area('tree', 'file', 'kcl.feature-tree'),
        left,
        area('right', 'file', 'kcl.modeling'),
      ],
    },
  })
  const workspace = (active: typeof main) => (
    <WorkspaceHost
      layout={arrangement.get()}
      arrangement={arrangement}
      context={{ scope: 'project', opening, editors, active }}
      areas={registry.get(workspaceAreasFacet)}
      update={arrangement.set}
    />
  )
  const mounted = render(workspace(main))
  try {
    expect(
      await screen.findByText('Features of /Example/main.kcl')
    ).toBeVisible()
    act(() => arrangement.fileLocks.lock(left, opening, main))
    mounted.rerender(workspace(wheel))
    expect(await screen.findByText('Model of /Example/wheel.kcl')).toBeVisible()
    expect(screen.getByText('Model of /Example/main.kcl')).toBeVisible()
    expect(
      await screen.findByText('Features of /Example/wheel.kcl')
    ).toBeVisible()
    expect(screen.queryByText('Open Modeling')).toBeNull()
    act(() => arrangement.fileLocks.unlock(left.id))
    await vi.waitFor(() =>
      expect(screen.getAllByText('Model of /Example/wheel.kcl')).toHaveLength(2)
    )
    expect(
      await screen.findByText('Features of /Example/wheel.kcl')
    ).toBeVisible()
    expect(editors.areaTarget(wheel.id, 'kcl.modeling')).toBe(wheel)
  } finally {
    mounted.unmount()
    projects.closeProject()
    await registry.dispose()
  }
})

it.each([false, true])(
  'binds classified buffers to independent Modeling scenes (local rendering: %s)',
  async (local) => {
    vi.mocked(openKclScene).mockClear()
    vi.mocked(readKclFileExtensions).mockClear()
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(640)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(360)
    const resources: KclSceneResource[] = []
    vi.mocked(openKclScene).mockImplementation(
      async ({ preferences, presentation }) => {
        const resource = createTestKclScene(presentation, { preferences })

        resources.push(resource)
        return resource
      }
    )
    const settingsProvider = createTestSettings()
    const settings = settingsProvider.current.peek()
    settings.modeling.highlightEdges.user = false
    settings.modeling.useLocalRenderer.user = local
    const wasm = new Promise<ModuleType>(() => {})
    const registry = await modelingRegistry(settingsProvider, wasm)
    try {
      const editors = registry.required(editorsService)
      const editor = requireSuccess(
        editors.createEditor('@settings(kclVersion = 3.0)\nanswer = 42')
      )
      requireSuccess(editors.setLanguage(editor.id, 'kcl'))
      const first = requireSuccess(
        editors.createAreaGroup(editor, 'kcl.modeling')
      )
      const second = requireSuccess(
        editors.createAreaGroup(editor, 'kcl.modeling')
      )
      await vi.waitFor(() =>
        expect(editors.areaState(first).peek().binding.type).toBe('ready')
      )
      expect(registry.required(executorsService).executors.peek()).toHaveLength(
        1
      )
      const a = editors.areaState(first).peek().binding
      const b = editors.areaState(second).peek().binding
      if (a.type !== 'ready' || b.type !== 'ready')
        return expect.fail('Modeling did not bind')
      const mounted = render(
        <>
          <a.Component editor={editor} instance={first} active />
          <b.Component editor={editor} instance={second} active />
        </>
      )
      await vi.waitFor(() => expect(resources).toHaveLength(2))
      expect(
        await screen.findAllByRole('contentinfo', {
          name: 'Modeling view status',
        })
      ).toHaveLength(2)
      editors.bindArea?.(first, 'editors.code')
      const code = editors.observeBinding?.(first, 'editors.code')
      await vi.waitFor(() => expect(code?.peek()?.type).toBe('ready'))
      const binding = code?.peek()
      if (binding?.type !== 'ready') return expect.fail('Code did not bind')
      const dock = render(
        <binding.Component editor={editor} instance={first} active />
      )
      const links = registry.required(editorSelectionLinksService)
      await vi.waitFor(() =>
        expect(
          links.connections.peek().map((link) => link.target.viewId)
        ).toEqual(expect.arrayContaining([first.id, second.id]))
      )
      dock.unmount()
      expect(links.connections.peek()).toEqual([])
      const reopened = render(
        <binding.Component editor={editor} instance={first} active />
      )
      await vi.waitFor(() => expect(links.connections.peek()).toHaveLength(2))
      reopened.unmount()
      const nativeSettings = registry.required(kclExecutionSettingsService)
      for (const [options] of vi.mocked(openKclScene).mock.calls) {
        expect(options.wasm).toBe(wasm)
        expect(options.nativeSettings.executeRevision.peek()).toBe(
          nativeSettings.executeRevision.peek()
        )
        expect(options.nativeSettings.configuration.peek()).toEqual(
          nativeSettings.configuration.peek()
        )
      }
      await vi.waitFor(() =>
        expect(
          registry
            .required(executorsService)
            .executors.peek()
            .every((executor) => !executor.output.peek().running)
        ).toBe(true)
      )
      await vi.waitFor(() => {
        for (const resource of resources)
          expect(resource.runtime.execute).toHaveBeenCalledOnce()
      })
      const sharedExecutor = registry
        .required(executorsService)
        .executors.peek()[0]
      expect(resources[0].runtime).not.toBe(resources[1].runtime)
      expect(vi.mocked(resources[0].runtime.execute).mock.calls[0][0]).toBe(
        vi.mocked(resources[1].runtime.execute).mock.calls[0][0]
      )
      expect(readKclFileExtensions).toHaveBeenCalledOnce()
      expect(
        resources.every(
          (resource) => resource.presentation === (local ? 'local' : 'streamed')
        )
      ).toBe(true)
      expect(
        resources.every(
          (resource) =>
            vi.mocked(resource.runtime.execute).mock.calls[0][0].src ===
            'main.kcl'
        )
      ).toBe(true)
      await act(async () => {
        settings.modeling.highlightEdges.user = true
        settings.modeling.showScaleGrid.user = true
        settings.modeling.fixedSizeGrid.user = false
        settings.modeling.backfaceColor.user = '#123456'
      })
      for (const resource of resources)
        expect(resource.runtime.execute).toHaveBeenCalledOnce()
      await act(async () => {
        settings.modeling.defaultUnit.user = 'in'
      })
      const executions = 2
      await vi.waitFor(() => {
        for (const resource of resources)
          expect(resource.runtime.execute).toHaveBeenCalledTimes(executions)
      })
      for (const resource of resources) {
        const runs = vi.mocked(resource.runtime.execute).mock.calls
        expect(runs.at(-1)?.[0]).toEqual(runs[0][0])
      }
      await act(async () => {
        settings.modeling.useLocalRenderer.user = local
      })
      await vi.waitFor(() =>
        expect(
          registry
            .required(executorsService)
            .executors.peek()
            .every((executor) => !executor.output.peek().running)
        ).toBe(true)
      )
      for (const resource of resources)
        expect(resource.runtime.execute).toHaveBeenCalledTimes(executions)
      await act(async () => {
        settings.modeling.backfaceColor.user = '#abcdef'
      })
      await vi.waitFor(() => {
        for (const resource of resources)
          expect(resource.runtime.execute).toHaveBeenCalledTimes(executions)
      })
      const existing = [...resources]
      const third = requireSuccess(
        editors.createAreaGroup(editor, 'kcl.modeling')
      )
      await vi.waitFor(() =>
        expect(editors.areaState(third).peek().binding.type).toBe('ready')
      )
      const next = editors.areaState(third).peek().binding
      if (next.type !== 'ready')
        return expect.fail('New Modeling view did not bind')
      const thirdMounted = render(
        <next.Component
          editor={editor}
          instance={third}
          active
          presentationLifetime={new AbortController().signal}
        />
      )
      await vi.waitFor(() => expect(resources).toHaveLength(3))
      const fresh = resources[2]
      expect(fresh.presentation).toBe(local ? 'local' : 'streamed')
      expect(registry.required(executorsService).executors.peek()).toEqual([
        sharedExecutor,
      ])
      await vi.waitFor(() =>
        expect(fresh.runtime.execute).toHaveBeenCalledOnce()
      )
      await act(async () => {
        settings.modeling.backfaceColor.user = '#fedcba'
      })
      await vi.waitFor(() => {
        for (const resource of existing)
          expect(resource.runtime.execute).toHaveBeenCalledTimes(executions)
        expect(fresh.runtime.execute).toHaveBeenCalledOnce()
      })
      thirdMounted.unmount()
      await vi.waitFor(() =>
        expect(fresh.dispose).toHaveBeenCalledWith('handoff')
      )
      mounted.unmount()
      expect(resources[0].dispose).not.toHaveBeenCalled()
      await act(async () => {
        requireSuccess(editors.closeAreaGroup(first.id))
      })
      await vi.waitFor(() =>
        expect(resources[0].dispose).toHaveBeenCalledOnce()
      )
      expect(resources[1].dispose).not.toHaveBeenCalled()
      expect(registry.required(executorsService).executors.peek()).toEqual([
        sharedExecutor,
      ])
      expect(readKclFileExtensions).toHaveBeenCalledOnce()
      const remainingRuns = vi.mocked(resources[1].runtime.execute).mock.calls
        .length
      await act(async () => {
        editor.dispatch({
          changes: {
            from: editor.contents.peek().length,
            insert: '\nanswer2 = 7',
          },
        })
      })
      await vi.waitFor(() =>
        expect(resources[1].runtime.execute).toHaveBeenCalledTimes(
          remainingRuns + 1
        )
      )
      expect(resources[0].runtime.execute).toHaveBeenCalledTimes(executions)
      expect(readKclFileExtensions).toHaveBeenCalledTimes(2)
      await act(async () => {
        requireSuccess(editors.closeEditor(editor.id))
      })
      await vi.waitFor(() =>
        expect(resources[1].dispose).toHaveBeenCalledOnce()
      )
      expect(registry.required(executorsService).executors.peek()).toEqual([])
    } finally {
      await registry.dispose()
    }
  }
)

it.each([false, true])(
  'reports a missing WASM provider instead of initializing one (local rendering: %s)',
  async (local) => {
    vi.clearAllMocks()
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(640)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(360)
    vi.mocked(readKclFileExtensions).mockImplementationOnce(async (wasm) => {
      await wasm
      return ['kcl']
    })
    vi.mocked(readKclVersion).mockImplementationOnce(
      async (_contents, wasm) => {
        await wasm
        return '3.0'
      }
    )
    const settings = createTestSettings()
    settings.current.peek().modeling.useLocalRenderer.user = local
    const registry = new Registry()
    await registry.configure([
      testCommands,
      testKeymap,
      userFeaturesExtension,
      editorsExtension,
      executorsExtension,
      kclExtension,
      provide(fileOperationsService, testFileOperations),
      [[provide(settingsService, settings)]],
    ])
    try {
      const editors = registry.required(editorsService)
      const editor = requireSuccess(
        editors.createEditor('@settings(kclVersion = 3.0)\nanswer = 42')
      )
      requireSuccess(editors.setLanguage(editor.id, 'kcl'))
      const view = requireSuccess(
        editors.createAreaGroup(editor, 'kcl.modeling')
      )
      await vi.waitFor(() =>
        expect(editors.areaState(view).peek().binding.type).toBe('ready')
      )
      const binding = editors.areaState(view).peek().binding
      if (binding.type !== 'ready')
        throw new Error('Modeling view did not bind')
      const mounted = render(
        <binding.Component editor={editor} instance={view} active />
      )
      try {
        expect(
          await screen.findByRole('status', {
            name: 'Missing WASM promise registry value.',
          })
        ).toBeVisible()
        await vi.waitFor(() => {
          const executions = registry
            .required(executorsService)
            .executors.peek()
          expect(executions).toHaveLength(1)
          expect(executions[0].output.peek().errors['kcl.execution']).toEqual(
            new Error('Missing WASM promise registry value.')
          )
          expect(executions[0].output.peek().running).toBe(false)
        })
        expect(initialiseWasm).not.toHaveBeenCalled()
        expect(openKclScene).not.toHaveBeenCalled()
      } finally {
        mounted.unmount()
      }
    } finally {
      await registry.dispose()
    }
  }
)

it('reports execution failures in the status bar of a ready scene', async () => {
  const view = modelingTestContext()
  view.areaState.value = {
    ...view.areaState.peek(),
    error: new Error('Model failed to execute'),
  }
  const mounted = render(<KclScene context={view.context} />)
  try {
    expect(
      await screen.findByRole('status', { name: 'Model failed to execute' })
    ).toBeVisible()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  } finally {
    mounted.unmount()
    view.dispose()
  }
})

it('keeps a pending shared capture alive when one Modeling view closes', async () => {
  vi.clearAllMocks()
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(640)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(360)
  const pending = Promise.withResolvers<string[]>()
  vi.mocked(readKclFileExtensions).mockImplementationOnce(() => pending.promise)
  const resources: KclSceneResource[] = []
  vi.mocked(openKclScene).mockImplementation(
    async ({ preferences, presentation }) => {
      const resource = createTestKclScene(presentation, { preferences })
      resources.push(resource)
      return resource
    }
  )
  const registry = new Registry()
  await registry.configure([
    testCommands,
    testKeymap,
    userFeaturesExtension,
    editorsExtension,
    executorsExtension,
    kclExtension,
    provide(fileOperationsService, testFileOperations),
    [
      [provide(settingsService, createTestSettings())],
      [contribute(wasmPromiseFacet, () => new Promise<ModuleType>(() => {}))],
    ],
  ])
  try {
    const editors = registry.required(editorsService)
    const editor = requireSuccess(
      editors.createEditor('@settings(kclVersion = 3.0)\nanswer = 42')
    )
    requireSuccess(editors.setLanguage(editor.id, 'kcl'))
    const first = requireSuccess(
      editors.createAreaGroup(editor, 'kcl.modeling')
    )
    const second = requireSuccess(
      editors.createAreaGroup(editor, 'kcl.modeling')
    )
    const a = editors.areaState(first).peek().binding,
      b = editors.areaState(second).peek().binding
    if (a.type !== 'ready' || b.type !== 'ready')
      throw new Error('Modeling did not bind')
    const mounted = render(
      <>
        <a.Component editor={editor} instance={first} active />
        <b.Component editor={editor} instance={second} active />
      </>
    )
    try {
      await vi.waitFor(() => expect(resources).toHaveLength(2))
      expect(registry.required(executorsService).executors.peek()).toHaveLength(
        1
      )
      await act(async () => {
        requireSuccess(editors.closeAreaGroup(first.id))
      })
      await vi.waitFor(() =>
        expect(resources[0].dispose).toHaveBeenCalledOnce()
      )
      expect(resources[1].dispose).not.toHaveBeenCalled()
      pending.resolve(['kcl'])
      await vi.waitFor(() =>
        expect(resources[1].runtime.execute).toHaveBeenCalledOnce()
      )
      expect(resources[0].runtime.execute).not.toHaveBeenCalled()
      expect(readKclFileExtensions).toHaveBeenCalledOnce()
      await act(async () => {
        requireSuccess(editors.closeAreaGroup(second.id))
      })
      await vi.waitFor(() =>
        expect(resources[1].dispose).toHaveBeenCalledOnce()
      )
      expect(registry.required(executorsService).executors.peek()).toEqual([])
    } finally {
      mounted.unmount()
    }
  } finally {
    await registry.dispose()
  }
})

it.each([false, true])(
  'replays both views after renderer changes and Wasm recovery (initial local: %s)',
  async (local) => {
    vi.mocked(openKclScene).mockClear()
    vi.mocked(readKclFileExtensions).mockClear()
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(640)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(360)
    const resources: KclSceneResource[] = []
    vi.mocked(openKclScene).mockImplementation(async (options) => {
      const resource = createTestKclScene(options.presentation)
      resources.push(resource)
      return resource
    })
    const settings = createTestSettings()
    settings.current.peek().modeling.useLocalRenderer.user = local
    // The mocked scenes only compare module identity. CI runs unit tests before building Wasm.
    const wasm = {} as ModuleType
    const activeWasm = signal<Promise<ModuleType>>(Promise.resolve(wasm))
    const registry = new Registry()
    await registry.configure([
      testCommands,
      testKeymap,
      userFeaturesExtension,
      editorsExtension,
      executorsExtension,
      kclExtension,
      provide(fileOperationsService, testFileOperations),
      [
        [provide(settingsService, settings)],
        [contribute(wasmPromiseFacet, () => activeWasm.value)],
      ],
    ])
    try {
      const editors = registry.required(editorsService)
      const editor = requireSuccess(
        editors.createEditor('@settings(kclVersion = 3.0)\nanswer = 42')
      )
      requireSuccess(editors.setLanguage(editor.id, 'kcl'))
      const first = requireSuccess(
        editors.createAreaGroup(editor, 'kcl.modeling')
      )
      const second = requireSuccess(
        editors.createAreaGroup(editor, 'kcl.modeling')
      )
      const a = editors.areaState(first).peek().binding
      const b = editors.areaState(second).peek().binding
      if (a.type !== 'ready' || b.type !== 'ready')
        return expect.fail('Modeling did not bind')
      render(
        <>
          <a.Component editor={editor} instance={first} active />
          <b.Component editor={editor} instance={second} active />
        </>
      )
      await vi.waitFor(() => {
        expect(resources).toHaveLength(2)
        for (const resource of resources)
          expect(resource.runtime.execute).toHaveBeenCalledOnce()
      })
      const shared = registry.required(executorsService).executors.peek()[0]
      const poses = resources.map((resource, index) => ({
        ...resource.snapshotCamera(),
        eye_offset: 100 + index * 50,
        is_ortho: index === 1,
      }))
      resources.forEach((resource, index) =>
        vi.mocked(resource.snapshotCamera).mockReturnValue(poses[index])
      )
      for (const desired of [!local, local]) {
        const retired = resources.slice(-2)
        const count = resources.length
        await act(async () => {
          settings.current.peek().modeling.useLocalRenderer.user = desired
        })
        await vi.waitFor(() => {
          expect(resources).toHaveLength(count + 2)
          const next = resources.slice(-2)
          for (const resource of next) {
            expect(resource.presentation).toBe(desired ? 'local' : 'streamed')
            expect(resource.runtime.execute).toHaveBeenCalledOnce()
            expect(resource.restoreCamera).toHaveBeenCalledOnce()
            expect(resource.frameModel).not.toHaveBeenCalled()
          }
          expect(
            next.flatMap((resource) =>
              vi.mocked(resource.restoreCamera).mock.calls.map(([pose]) => pose)
            )
          ).toEqual(expect.arrayContaining(poses))
        })
        for (const resource of retired)
          expect(resource.dispose).toHaveBeenCalledOnce()
        expect(registry.required(executorsService).executors.peek()).toEqual([
          shared,
        ])
        expect(readKclFileExtensions).toHaveBeenCalledOnce()
        resources
          .slice(-2)
          .forEach((resource, index) =>
            vi.mocked(resource.snapshotCamera).mockReturnValue(poses[index])
          )
      }
      await act(async () => {
        settings.current.peek().modeling.useLocalRenderer.user = local
        activeWasm.value = Promise.resolve(wasm)
      })
      expect(resources).toHaveLength(6)
      // Each view has its own native context. Both must replay the shared
      // document when crash recovery publishes a fresh Wasm module.
      await act(async () => {
        activeWasm.value = Promise.resolve({ ...wasm })
      })
      await vi.waitFor(() => {
        expect(resources).toHaveLength(8)
        for (const resource of resources.slice(-2)) {
          expect(resource.runtime.execute).toHaveBeenCalledOnce()
        }
        for (const [options] of vi.mocked(openKclScene).mock.calls.slice(-2)) {
          expect(options.wasm).toBe(activeWasm.peek())
        }
      })
      requireSuccess(editors.closeEditor(editor.id))
    } finally {
      await registry.dispose()
    }
  }
)

it('shows stale tabs with Automatically Render Off and refreshes through the Render command', async () => {
  const { createSettings } = await import('@src/lib/settings/initialSettings')
  const { defineBooleanExtensionSetting } = await import(
    '@src/lib/settings/extensionSettings'
  )
  const settingsProvider = createTestSettings()
  const automatic = defineBooleanExtensionSetting({
    defaultValue: false,
    description: 'Automatically render changes',
  }).createSetting()
  const settings = {
    ...createSettings(),
    textEditor: {
      ...settingsProvider.current.peek().textEditor,
      automaticallyRender: automatic,
    },
  }
  settingsProvider.current.value = settings
  const resource = createTestKclScene('streamed')
  const initialExecution =
    Promise.withResolvers<ReturnType<typeof resource.runtime.state.peek>>()
  vi.mocked(resource.runtime.execute).mockImplementationOnce(
    () => initialExecution.promise
  )
  vi.mocked(openKclScene).mockResolvedValue(resource)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(640)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(360)
  const registry = new Registry()
  await registry.configure([
    testCommands,
    testKeymap,
    userFeaturesExtension,
    editorsExtension,
    executorsExtension,
    kclExtension,
    provide(fileOperationsService, testFileOperations),
    provide(settingsService, settingsProvider),
    contribute(wasmPromiseFacet, () => new Promise<ModuleType>(() => {})),
  ])
  let mounted: ReturnType<typeof render> | undefined
  try {
    const editors = registry.required(editorsService)
    const editor = requireSuccess(
      editors.createEditor('@settings(kclVersion = 3.0)\nanswer = 42')
    )
    requireSuccess(editors.setLanguage(editor.id, 'kcl'))
    const instance = requireSuccess(
      editors.createAreaGroup(editor, 'kcl.modeling')
    )
    await vi.waitFor(() =>
      expect(editors.areaState(instance).peek().binding.type).toBe('ready')
    )
    const binding = editors.areaState(instance).peek().binding
    if (binding.type !== 'ready') return expect.fail('Modeling did not bind')
    mounted = render(
      <EditorsPane
        editors={editors}
        indicators={registry.observe(editorTabIndicatorsFacet)}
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
    expect(screen.getByRole('tab')).not.toHaveTextContent('Stale')
    await act(async () => {
      initialExecution.resolve(resource.runtime.state.peek())
    })
    expect(screen.getByRole('tab')).not.toHaveTextContent('Stale')
    await act(async () => {
      editor.dispatch({
        changes: {
          from: 0,
          to: editor.state.doc.length,
          insert: '@settings(kclVersion = 3.0)\nanswer = 84',
        },
      })
      settings.modeling.defaultUnit.user = 'in'
    })
    expect(resource.runtime.execute).toHaveBeenCalledOnce()
    expect(screen.getByRole('tab')).toHaveTextContent('Stale')
    expect(screen.queryByLabelText('Model freshness')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /^Render$/ })
    ).not.toBeInTheDocument()
    act(() => instance.element.peek()?.focus())
    const renderCommand = registry
      .get(commandsFacet)
      .find(({ id }) => id === KCL_RENDER_COMMAND)
    if (!renderCommand) return expect.fail('Render command was not registered')
    await act(async () => {
      await renderCommand.onSubmit()
    })
    await vi.waitFor(() => {
      expect(resource.runtime.execute).toHaveBeenCalledTimes(2)
      expect(screen.getByRole('tab')).not.toHaveTextContent('Stale')
    })
    const [snapshot, configuration] = vi.mocked(resource.runtime.execute).mock
      .calls[1]
    expect(new TextDecoder().decode(snapshot.files.get('main.kcl'))).toContain(
      'answer = 84'
    )
    expect(configuration).toEqual(
      registry.required(kclExecutionSettingsService).configuration.peek()
    )
    await act(async () => {
      editor.dispatch({
        changes: {
          from: 0,
          to: editor.state.doc.length,
          insert: '@settings(kclVersion = 3.0)\nanswer = 126',
        },
      })
      automatic.user = true
    })
    await vi.waitFor(() =>
      expect(resource.runtime.execute).toHaveBeenCalledTimes(3)
    )
    await act(async () => {
      automatic.user = false
      editor.dispatch({
        changes: {
          from: 0,
          to: editor.state.doc.length,
          insert: '@settings(kclVersion = 3.0)\nanswer = 168',
        },
      })
    })
    expect(resource.runtime.execute).toHaveBeenCalledTimes(3)
    expect(screen.getByRole('tab')).toHaveTextContent('Stale')
  } finally {
    initialExecution.resolve(resource.runtime.state.peek())
    mounted?.unmount()
    await registry.dispose()
  }
})

it('keeps a view’s chosen behavior while new views use the newly contributed implementation', async () => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(640)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(360)
  const scene = createTestKclScene()
  vi.mocked(openKclScene).mockResolvedValue(scene)
  const clicked = vi.fn()
  const backend: ModelingBehavior = {
    presentation: signal({
      Component: () => (
        <button onClick={clicked}>Independent sketch controls</button>
      ),
      pickingEnabled: signal(true),
      attachCommands: () => () => {},
    }),
    error: signal(undefined),
    closeDialog: vi.fn(),
    dispose: vi.fn(async () => {}),
  }
  const provider = { create: vi.fn(async () => backend) }
  const behaviorContribution = slot([
    provide(modelingBehaviorService, provider),
  ])
  const registry = new Registry()
  await registry.configure([
    testCommands,
    testKeymap,
    editorsExtension,
    executorsExtension,
    kclExecutionSettingsExtension,
    kclEditorsExtension,
    behaviorContribution,
    provide(fileOperationsService, testFileOperations),
    provide(settingsService, createTestSettings()),
    contribute(wasmPromiseFacet, () => new Promise<ModuleType>(() => {})),
  ])
  try {
    const editors = registry.required(editorsService)
    const editor = requireSuccess(
      editors.createEditor('@settings(kclVersion = 3.0)\nanswer = 42')
    )
    requireSuccess(editors.setLanguage(editor.id, 'kcl'))
    const instance = requireSuccess(
      editors.createAreaGroup(editor, 'kcl.modeling')
    )
    await vi.waitFor(() =>
      expect(editors.areaState(instance).peek().binding.type).toBe('ready')
    )
    const binding = editors.areaState(instance).peek().binding
    if (binding.type !== 'ready') throw new Error('Modeling did not bind')
    render(<binding.Component editor={editor} instance={instance} active />)
    const controls = await screen.findByRole('button', {
      name: 'Independent sketch controls',
    })
    fireEvent.click(controls)
    expect(clicked).toHaveBeenCalledOnce()
    expect(provider.create).toHaveBeenCalledOnce()
    await act(async () => {
      await registry.replace(behaviorContribution, [])
    })
    expect(backend.dispose).not.toHaveBeenCalled()
    expect(
      screen.getByRole('button', { name: 'Independent sketch controls' })
    ).toBeVisible()
    fireEvent.click(controls)
    expect(clicked).toHaveBeenCalledTimes(2)
    const missingProviderView = requireSuccess(
      editors.createAreaGroup(editor, 'kcl.modeling')
    )
    await vi.waitFor(() =>
      expect(editors.areaState(missingProviderView).peek().binding.type).toBe(
        'error'
      )
    )
    const failedBinding = editors.areaState(missingProviderView).peek().binding
    if (failedBinding.type !== 'error')
      throw new Error('Expected a missing-provider error')
    expect(failedBinding.error.message).toContain('modeling-view.behavior')
    const replacement: ModelingBehavior = {
      ...backend,
      presentation: signal({
        Component: () => <button>Replacement modeling controls</button>,
        pickingEnabled: signal(true),
        attachCommands: () => () => {},
      }),
      dispose: vi.fn(async () => {}),
    }
    const replacementProvider = { create: vi.fn(async () => replacement) }
    await registry.replace(behaviorContribution, [
      provide(modelingBehaviorService, replacementProvider),
    ])
    const secondScene = createTestKclScene()
    vi.mocked(openKclScene).mockResolvedValueOnce(secondScene)
    const secondInstance = requireSuccess(
      editors.createAreaGroup(editor, 'kcl.modeling')
    )
    await vi.waitFor(() =>
      expect(editors.areaState(secondInstance).peek().binding.type).toBe(
        'ready'
      )
    )
    const secondBinding = editors.areaState(secondInstance).peek().binding
    if (secondBinding.type !== 'ready')
      throw new Error('Second Modeling view did not bind')
    render(
      <secondBinding.Component
        editor={editor}
        instance={secondInstance}
        active
      />
    )
    expect(
      await screen.findByRole('button', {
        name: 'Replacement modeling controls',
      })
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Independent sketch controls' })
    ).toBeVisible()
    expect(provider.create).toHaveBeenCalledOnce()
    expect(replacementProvider.create).toHaveBeenCalledOnce()
    expect(backend.dispose).not.toHaveBeenCalled()
    expect(scene.dispose).not.toHaveBeenCalled()
    await act(async () => {
      requireSuccess(editors.closeEditor(editor.id))
    })
    await vi.waitFor(() => {
      expect(backend.dispose).toHaveBeenCalledOnce()
      expect(replacement.dispose).toHaveBeenCalledOnce()
    })
  } finally {
    await registry.dispose()
  }
})

it.each([false, true])(
  'previews a retained STEP opening in Modeling without editing behavior (local rendering: %s)',
  async (local) => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(640)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(360)
    const settings = createTestSettings()
    settings.current.peek().modeling.useLocalRenderer.user = local
    const scene = createTestKclScene(local ? 'local' : 'streamed')
    vi.mocked(openKclScene).mockImplementation(async () => scene)
    const projects = createProjectSessionService(testFileOperations)
    const registry = new Registry()
    const name = local ? 'bracket.STP' : 'bracket.step'
    const opening = projects.openProject({
      contents: {
        name: 'A',
        path: '/A',
        children: [{ name, path: '/A/' + name, children: null }],
      },
      metadata: { title: 'A', readWriteAccess: true },
    })
    const bytes = new Uint8Array([0, 255, 55])
    const read = vi.spyOn(opening.files, 'readBytes').mockResolvedValue(bytes)
    const release = requireSuccess(projects.retain(opening))
    try {
      await registry.configure([
        testCommands,
        testKeymap,
        userFeaturesExtension,
        editorsExtension,
        executorsExtension,
        kclEditorsExtension,
        viewer,
        step,
        provide(projectSessionService, projects),
        provide(fileOperationsService, testFileOperations),
        provide(settingsService, settings),
        contribute(wasmPromiseFacet, () => new Promise<ModuleType>(() => {})),
      ])
      const editors = registry.required(editorsService)
      const editor = requireSuccess(
        editors.openEditor('/A/' + name, 'ISO-10303-21;')
      )
      expect(editor.readOnly.value).toBe(true)
      projects.openProject({
        contents: { name: 'B', path: '/B', children: [] },
        metadata: { title: 'B', readWriteAccess: true },
      })
      const active = requireSuccess(
        editors.createAreaGroup(editor, 'kcl.modeling')
      )
      expect(
        registry
          .get(workspaceDefinitionsFacet)
          .some(({ workspace }) => workspace.id === 'step.preview')
      ).toBe(false)
      const arrangement = createArrangement({
        id: 'modeling',
        label: 'Design',
        defaultScope: 'project',
        defaultVersion: 2,
        layout: {
          kind: 'split',
          id: 'preview',
          direction: 'horizontal',
          sizes: [70, 30],
          children: [
            area('modeling-scene', 'file', 'kcl.modeling'),
            area('code', 'file', 'editors.code'),
          ],
        },
      })
      const mounted = render(
        <WorkspaceHost
          arrangement={arrangement}
          layout={arrangement.get()}
          context={{ scope: 'project', opening, editors, active }}
          areas={registry.get(workspaceAreasFacet)}
          update={() => {}}
        />
      )
      try {
        await vi.waitFor(() =>
          expect(scene.runtime.execute).toHaveBeenCalledOnce()
        )
        expect(await screen.findByRole('textbox')).toHaveTextContent(
          'ISO-10303-21;'
        )
        expect(read).toHaveBeenCalledWith(name)
        expect(openKclScene).toHaveBeenCalledWith(
          expect.objectContaining({
            presentation: scene.presentation,
            kclVersion: '3.0',
          })
        )
        const { src, files } = vi.mocked(scene.runtime.execute).mock.calls[0][0]
        expect(new TextDecoder().decode(files.get(src))).toContain(
          '@(targetRepresentation = mesh)\nimport "part.step" as previewModel'
        )
        expect(files.get('/preview/part.step')).toEqual(bytes)
        expect(files.size).toBe(2)
      } finally {
        mounted.unmount()
      }
    } finally {
      release()
      await registry.dispose()
      projects.closeProject()
    }
  }
)

it('keeps the chosen Area when a rename or source replacement changes its tools', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const previews = slot([])
  await registry.configure([
    testCommands,
    testKeymap,
    userFeaturesExtension,
    editorsExtension,
    executorsExtension,
    kclExtension,
    viewer,
    previews,
    provide(fileOperationsService, testFileOperations),
    provide(settingsService, createTestSettings()),
    contribute(wasmPromiseFacet, () => new Promise<ModuleType>(() => {})),
  ])
  const editors = registry.required(editorsService)
  const editor = requireSuccess(editors.openEditor('/part.kcl', ''))
  const group = requireSuccess(editors.createAreaGroup(editor, 'kcl.modeling'))
  const contexts = registry.required(modelingViewContextsService)
  const original = contexts.peek().get(group)
  expect(original).toBeDefined()
  const released = vi.fn()
  const preview = () => {
    const source: SceneSource = {
      id: 'preview',
      matches: ({ src }) => src.endsWith('.step'),
      open: ({ onDispose }) => {
        const view = modelingTestContext()
        onDispose(view.dispose)
        onDispose(released)
        return view.context
      },
    }
    return contribute(sceneSourcesFacet, () => source)
  }
  await registry.replace(previews, [preview()])
  expect(contexts.peek().get(group)).toBe(original)
  const state = editors.areaState(group)
  editors.setSource(editor.id, '/part.step')
  expect(state.value.selected?.id).toBe('kcl.modeling')
  expect(state.value.binding.type).toBe('ready')
  expect(contexts.peek().has(group)).toBe(false)
  editors.setSource(editor.id, '/other.step')
  expect(released).not.toHaveBeenCalled()
  await registry.replace(previews, [preview()])
  expect(released).toHaveBeenCalledTimes(1)
  await registry.replace(previews, [])
  expect(released).toHaveBeenCalledTimes(2)
  expect(state.value.available.map((area) => area.id)).not.toContain(
    'kcl.modeling'
  )
  await registry.replace(previews, [preview()])
  expect(state.value.selected?.id).toBe('kcl.modeling')
  editors.setSource(editor.id, '/part.kcl')
  expect(released).toHaveBeenCalledTimes(3)
  expect(contexts.peek().has(group)).toBe(true)
  editors.selectArea(group.id, 'viewer')
  editors.setSource(editor.id, '/part.step')
  editors.setSource(editor.id, '/part.kcl')
  expect(state.value.selected?.id).toBe('viewer')
  expect(state.value.binding.type).toBe('ready')
})
