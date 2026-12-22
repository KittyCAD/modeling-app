import { projectSettingsService } from '@src/lib/settings/registry/contract'
import { executorsService } from '@src/lib/executors/registry/contract'
import type { Feature } from '@kittycad/lib'
import { signal } from '@preact/signals-core'
import { createEmptyAst } from '@src/editor/plugins/ast'
import type { KclManager } from '@src/lang/KclManager'
import { App } from '@src/lib/app'
import {
  modelingViewContextsService,
  modelingInteractionViewsFacet,
} from '@src/lib/kcl/registry/contract'
import {
  activateZoodleRuntimeExtension,
  deactivateZoodleRuntimeExtension,
} from '@src/registry/extensions/engineScene/zoodleRuntimeExtension'
import { createTestKclScene } from '@src/lib/kcl/testFixtures'
import { viewportScreenshotService } from '@src/registry/contracts/viewportScreenshot'
import * as cloudPolling from '@src/lib/cloudProjects/polling'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { editorsService } from '@src/lib/editors/registry/contract'
import { codeSurface, requireSuccess } from '@src/lib/editors/testViews'
import { FileNotFound } from '@src/lib/fileSystem/fileOperations'
import fsZds, { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import type { Project } from '@src/lib/project'
import { File } from '@src/lib/projectSession'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { createProjectForTest } from '@src/lib/projectTestUtils'
import { loadHomeProjects } from '@src/lib/routeLoaderUtils'
import { rustContextService } from '@src/lib/rustContext/registry/contract'
import { getChangedSettingsAtLevel } from '@src/lib/settings/settingsUtils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { notifyActiveWasmInstance } from '@src/lib/wasmLifecycle'
import { zookeeperEditPatchHistoryEvent } from '@src/lib/zookeeper/editorPlugin'
import type { UserFeaturesContext } from '@src/machines/userFeaturesMachine'
import { UserFeaturesState } from '@src/machines/userFeaturesMachine'
import {
  appHeaderEndItemsFacet,
  appHeaderStartItemsFacet,
} from '@src/lib/appHeader/registry/contract'
import { billingService } from '@src/registry/contracts/billing'
import { commandsFacet } from '@src/registry/contracts/commands'
import { engineConnectionService } from '@src/registry/contracts/engineConnection'
import { machineManagerService } from '@src/registry/contracts/machineManager'
import { projectSession } from '@src/registry/contracts/projectSession'
import { userFeaturesService } from '@src/registry/contracts/userFeatures'
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'
import { createTestWasmRegistryItem, loadWasm } from '@src/unitTestUtils'
import { plugins } from 'plankton'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
const mockProject: Project = createProjectForTest('/some-dir/test', {
  default_file: 'main.kcl',
  kcl_file_count: 1,
  metadata: {
    accessed: null,
    created: null,
    modified: null,
    permission: null,
    size: 100,
    type: null,
  },
  children: [
    {
      name: 'main.kcl',
      path: '/some-dir/test/main.kcl',
      children: [],
    },
  ],
})

// wasm-bindgen owns one module-scoped instance. Share initialization so app
// startup cannot replace it while older Rust closures are still alive.
let suiteWasm: Promise<ModuleType>
beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  suiteWasm = loadWasm()
  await suiteWasm
  await moduleFsViaModuleImport({
    type: StorageName.NodeFS,
    options: {},
  })
})
afterAll(() => {
  vi.restoreAllMocks()
})
async function waitForSettingsIdle(app: App) {
  if (app.settings.actor.getSnapshot().matches('idle')) {
    return app.registryReady
  }
  await new Promise<void>((resolve) => {
    const subscription = app.settings.actor.subscribe((snapshot) => {
      if (!snapshot.matches('idle')) {
        return
      }
      subscription.unsubscribe()
      resolve()
    })
  })
  await app.registryReady
}
async function waitForAuthSettled(app: App) {
  if (!app.auth.actor.getSnapshot().matches('checkIfLoggedIn')) {
    return
  }
  await new Promise<void>((resolve) => {
    const subscription = app.auth.actor.subscribe((snapshot) => {
      if (snapshot.matches('checkIfLoggedIn')) {
        return
      }
      subscription.unsubscribe()
      resolve()
    })
  })
}
function createUserFeaturesForTest(
  featureIds: UserFeaturesContext['featureIds']
) {
  const contextSignal = signal<UserFeaturesContext>({
    featureIds,
  })
  let snapshot = {
    context: contextSignal.value,
    matches: (state: string) => state === UserFeaturesState.Ready,
  }
  const stateSignal = signal(snapshot)
  const readySignal = signal(true)
  const listeners = new Set<(nextSnapshot: typeof snapshot) => void>()
  const userFeatures = {
    actor: {
      getSnapshot: () => snapshot,
      subscribe: (listener: (nextSnapshot: typeof snapshot) => void) => {
        listeners.add(listener)
        return {
          unsubscribe: () => listeners.delete(listener),
        }
      },
      stop: vi.fn(),
    },
    send: vi.fn(),
    state: stateSignal,
    context: contextSignal,
    contextSignal,
    ready: readySignal,
    has: (featureFlagId: Feature, defaultValue: boolean) =>
      contextSignal.value.featureIds.has(featureFlagId) ? true : defaultValue,
    useContext: () => contextSignal.value,
    useHas: (featureFlagId: Feature, defaultValue: boolean) =>
      userFeatures.has(featureFlagId, defaultValue),
    setFeatureIds: (nextFeatureIds: UserFeaturesContext['featureIds']) => {
      contextSignal.value = {
        featureIds: nextFeatureIds,
      }
      snapshot = {
        context: contextSignal.value,
        matches: snapshot.matches,
      }
      stateSignal.value = snapshot
      for (const listener of listeners) {
        listener(snapshot)
      }
    },
  }
  return userFeatures as unknown as ReturnType<
    typeof App.getDefaultSystems
  >['userFeatures'] & {
    setFeatureIds: (nextFeatureIds: UserFeaturesContext['featureIds']) => void
  }
}
async function writeText(path: string, contents: string) {
  await fsZds.mkdir(fsZds.dirname(path), {
    recursive: true,
  })
  await fsZds.writeFile(path, new TextEncoder().encode(contents))
}
async function waitForHistoryIdle(kclManager: KclManager) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (!kclManager.historyOperationInProgress.value) {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error('History operation did not settle')
}
function createAppForTest(
  provided: Parameters<typeof App.fromProvided>[0] = {}
) {
  return App.fromProvided({
    ...provided,
    registryOverrides: [
      ...(provided.registryOverrides ?? []),
      createTestWasmRegistryItem(suiteWasm),
    ],
  })
}
function createRuntimeFlagsWasmInstance() {
  return {
    set_kcl_runtime_flags: vi.fn(),
  } as unknown as ModuleType & {
    set_kcl_runtime_flags: ReturnType<typeof vi.fn>
  }
}
function expectedRuntimeFlags() {
  return JSON.stringify({
    use_new_parser: 'Off',
  })
}
describe('project system', () => {
  it('captures only a Modeling scene in the current project', async () => {
    const app = createAppForTest()
    try {
      await waitForSettingsIdle(app)
      await waitForAuthSettled(app)
      const projects = app.registry.required(projectSessionService)
      const editors = app.registry.required(editorsService)
      const viewport = app.registry.required(viewportScreenshotService)
      const models = app.registry.required(modelingViewContextsService)
      const open = (path: string) =>
        projects.openProject({
          contents: { name: 'model', path, children: [] },
          metadata: { title: 'Model', readWriteAccess: true },
        })
      const opening = open('/some-dir/test')
      const release = requireSuccess(projects.retain(opening))
      const editor = requireSuccess(
        editors.openEditor('/some-dir/test/main.kcl', '')
      )
      const group = requireSuccess(
        editors.createAreaGroup(editor, 'kcl.modeling')
      )
      await vi.waitFor(() => expect(models.peek().has(group)).toBe(true))
      const model = models.peek().get(group)
      if (!model) return expect.fail('No Modeling session')
      const resource = model.session.resource
      expect(viewport.capture()).toBe('')
      const scene = createTestKclScene('streamed', {
        captureScreenshot: () => 'current frame',
      })
      const current = signal<typeof scene | undefined>(scene)
      vi.spyOn(resource, 'value', 'get').mockImplementation(() => current.value)
      const onCancel = vi.fn()
      expect(viewport.capture()).toBe('current frame')
      await activateZoodleRuntimeExtension(app.registry, {
        imageDataUrl: 'current frame',
        captureImageRef: null,
        onAttach: vi.fn(),
        onCancel,
      })
      const overlay = app.registry
        .get(modelingInteractionViewsFacet)
        .find((layer) => layer.id === 'zookeeper.zoodle.annotation-layer')
      expect(overlay?.matches(model, { id: 'kcl.modeling' })).toBe(true)
      expect(onCancel).not.toHaveBeenCalled()
      open('/other')
      expect(viewport.capture()).toBe('')
      current.value = undefined
      expect(onCancel).toHaveBeenCalledOnce()
      await deactivateZoodleRuntimeExtension(app.registry)
      release()
    } finally {
      await app.disposeAsync()
    }
  })

  it('closes project editor and executor resources through the Home navigation boundary', async () => {
    const app = createAppForTest()
    try {
      await waitForSettingsIdle(app)
      await waitForAuthSettled(app)
      const projects = app.registry.required(projectSessionService)
      const session = projects.openProject({
        contents: {
          name: 'project',
          path: '/project',
          children: [],
        },
        metadata: {
          title: 'Project',
          readWriteAccess: true,
        },
      })
      const editors = app.registry.required(editorsService)
      const executors = app.registry.required(executorsService)
      const editor = requireSuccess(editors.openEditor('/project/main.kcl', ''))
      const destroy = vi.spyOn(codeSurface(editors, editor), 'destroy')
      executors.createExecutor(editor)
      // Exercise Home's actual close boundary without starting unrelated folder IO.
      loadHomeProjects({
        projectLibraries: {
          refreshProjects: vi.fn(async () => {}),
        },
        closeProject: () => app.closeProject(),
        settings: {
          actor: {
            send: vi.fn(),
          },
        },
      })
      expect(projects.currentSession.value).toBeUndefined()
      expect(session.signal.aborted).toBe(true)
      expect(editors.editors.value).toEqual([])
      expect(executors.executors.value).toEqual([])
      expect(destroy).toHaveBeenCalledOnce()
    } finally {
      await app.disposeAsync()
    }
  })
  it('opens projects containing KCL-named directories without reading them as files', async () => {
    const path = `/tmp/app-kcl-directory-${crypto.randomUUID()}`
    const main = fsZds.join(path, 'main.kcl')
    const folder = fsZds.join(path, 'folder.kcl')
    const nested = fsZds.join(folder, 'part.kcl')
    const app = createAppForTest()
    try {
      await writeText(main, '// main\n')
      await writeText(nested, '// nested\n')
      const snapshot = vi
        .spyOn(app.singletons.kclManager.rustContext, 'sendOpenProject')
        .mockResolvedValue(undefined)
      const opened = await app.openProject({
        ...mockProject,
        path,
        name: fsZds.basename(path),
        default_file: main,
        children: [
          {
            name: 'main.kcl',
            path: main,
            children: null,
          },
          {
            name: 'folder.kcl',
            path: folder,
            children: [
              {
                name: 'part.kcl',
                path: nested,
                children: null,
              },
            ],
          },
        ],
      })
      await opened.openEditor(
        main,
        app.singletons.kclManager,
        '// main\n',
        false
      )
      expect(snapshot).toHaveBeenCalledWith(
        main,
        expect.arrayContaining([
          expect.objectContaining({
            path: main,
            text: '// main\n',
          }),
          expect.objectContaining({
            path: nested,
            text: '// nested\n',
          }),
        ])
      )
      expect(snapshot.mock.calls.at(-1)?.[1]).toHaveLength(2)
    } finally {
      await app.dispose()
      await fsZds.rm(path, {
        recursive: true,
        force: true,
      })
    }
  })
  it('always closes a the last project before opening a new one', async () => {
    const app = createAppForTest()
    vi.fn(window.electron?.watchFileOn).mockImplementation(() => {})
    vi.fn(window.electron?.watchFileOff).mockImplementation(() => {})
    const project1 = await app.openProject(mockProject)
    const closeFn = vi.spyOn(project1, 'close')
    const projectPath = 'some-other-one'
    await app.openProject({
      ...mockProject,
      name: 'bracket',
      path: projectPath,
      default_file: fsZds.join(projectPath, 'main.kcl'),
    })
    expect(closeFn).toHaveBeenCalled()
    app.closeProject()
    await app.dispose()
  })
  it('uses registry runtime dependencies by default', async () => {
    const app = createAppForTest()
    try {
      const registryUserFeatures = app.registry.required(userFeaturesService)
      const registryMachineManager = app.registry.required(
        machineManagerService
      )
      const registryEngineConnectionManager = app.registry.required(
        engineConnectionService
      )
      const registryBilling = app.registry.required(billingService)
      const registryRustContext = app.registry.required(rustContextService)
      const registryProjectSession = app.registry.required(projectSession)
      expect(app.wasmPromise).toBe(app.registry.get(wasmPromiseFacet))
      expect(app.machineManager).toBe(registryMachineManager.manager)
      expect(app.userFeatures.actor).toBe(registryUserFeatures.actor)
      expect(app.engineCommandManager).toBe(
        registryEngineConnectionManager.manager
      )
      expect(app.billing.actor).toBe(registryBilling.actor)
      expect(app.rustContext).toBe(registryRustContext.context)
      expect(app.projectSignal).toBe(registryProjectSession.project)
      expect(app.currentProjectLibraryIdSignal).toBe(
        registryProjectSession.currentProjectLibraryId
      )
    } finally {
      await app.dispose()
    }
  })
  it('follows the executing project editor and releases it on close', async () => {
    const app = createAppForTest()
    try {
      await waitForSettingsIdle(app)
      const execution = app.registry.required(projectSession).executingEditor
      expect(execution.value).toBeUndefined()
      const project = await app.openProject(mockProject)
      expect(execution.value).toBeUndefined()
      const first = await project.openEditor(
        '/some-dir/test/main.kcl',
        undefined,
        ''
      )
      const second = await project.openEditor(
        '/some-dir/test/other.kcl',
        undefined,
        '',
        false
      )
      const firstExecute = vi
        .spyOn(first, 'executeCode')
        .mockResolvedValue(undefined)
      const secondExecute = vi
        .spyOn(second, 'executeCode')
        .mockResolvedValue(undefined)
      const firstUpdate = vi.spyOn(first, 'updateCodeEditor')
      const secondUpdate = vi.spyOn(second, 'updateCodeEditor')
      const firstHandle = execution.value!
      expect(firstHandle.code).toBe(first.codeSignal)
      await firstHandle.executeCode()
      expect(firstExecute).toHaveBeenCalledTimes(1)
      project.executingPath = second.path
      const secondHandle = execution.value!
      expect(secondHandle.code).toBe(second.codeSignal)
      await firstHandle.executeCode()
      firstHandle.updateCode('stale')
      expect(firstExecute).toHaveBeenCalledTimes(1)
      expect(firstUpdate).not.toHaveBeenCalled()
      secondHandle.updateCode('current')
      await secondHandle.executeCode()
      expect(secondUpdate).toHaveBeenCalledWith('current', undefined)
      expect(secondExecute).toHaveBeenCalledTimes(1)
      project.closeEditor(second.path)
      expect(execution.value).toBeUndefined()
      await secondHandle.executeCode()
      secondHandle.updateCode('closed')
      expect(secondExecute).toHaveBeenCalledTimes(1)
      expect(secondUpdate).toHaveBeenCalledTimes(1)
      project.executingPath = first.path
      expect(execution.value?.code).toBe(first.codeSignal)
      project.closeAllEditors()
      expect(execution.value).toBeUndefined()
      await app.openProject({
        ...mockProject,
        name: 'other',
        path: '/some-dir/other',
      })
      expect(execution.value).toBeUndefined()
    } finally {
      await app.dispose()
    }
  })
  it('does not replay scene settings when selecting the executing editor again', async () => {
    const app = createAppForTest()
    try {
      await waitForSettingsIdle(app)
      const project = await app.openProject(mockProject)
      const first = await project.openEditor(
        '/some-dir/test/main.kcl',
        undefined,
        ''
      )
      const second = await project.openEditor(
        '/some-dir/test/other.kcl',
        undefined,
        '',
        false
      )
      const engine = app.engineCommandManager
      const theme = vi.spyOn(engine, 'setTheme').mockResolvedValue(undefined)
      const rendering = vi
        .spyOn(engine, 'setViewportRendering')
        .mockImplementation(() => {})
      const edges = vi
        .spyOn(engine, 'setHighlightEdges')
        .mockResolvedValue(undefined)
      const backface = vi
        .spyOn(engine, 'setDefaultSystemProperties')
        .mockResolvedValue(undefined)
      const execute = vi
        .spyOn(first, 'executeCode')
        .mockResolvedValue(undefined)
      engine.connection = {
        connected: true,
        disconnectAll: () => {},
      } as typeof engine.connection
      project.executingPath = first.path
      expect(theme).not.toHaveBeenCalled()
      expect(rendering).not.toHaveBeenCalled()
      expect(edges).not.toHaveBeenCalled()
      expect(backface).not.toHaveBeenCalled()
      expect(execute).not.toHaveBeenCalled()
      const setting = app.settings.get().modeling.highlightEdges
      setting.user = !setting.current
      expect(edges).toHaveBeenCalledExactlyOnceWith(
        setting.current,
        expect.any(Function)
      )
      expect(edges.mock.calls[0]?.[1]?.()).toBe(true)
      expect(execute).not.toHaveBeenCalled()
      edges.mockClear()

      // A different editor still takes ownership and applies current values.
      project.executingPath = second.path
      expect(project.executingEditor.peek()).toBe(second)
      expect(theme).toHaveBeenCalledTimes(1)
      expect(rendering).toHaveBeenCalledExactlyOnceWith('ssao')
      expect(edges).toHaveBeenCalledTimes(1)
      expect(backface).toHaveBeenCalledTimes(1)
      expect(execute).not.toHaveBeenCalled()
      project.executingPath = second.path
      expect(theme).toHaveBeenCalledTimes(1)
      expect(rendering).toHaveBeenCalledTimes(1)
      expect(edges).toHaveBeenCalledTimes(1)
      expect(backface).toHaveBeenCalledTimes(1)
    } finally {
      await app.dispose()
    }
  })
  it('assigns scene settings to the executing project editor rather than the singleton', async () => {
    const app = createAppForTest()
    try {
      await waitForSettingsIdle(app)
      const project = await app.openProject(mockProject)
      const first = await project.openEditor(
        '/some-dir/test/main.kcl',
        undefined,
        ''
      )
      const second = await project.openEditor(
        '/some-dir/test/other.kcl',
        undefined,
        '',
        false
      )
      const firstExecute = vi
        .spyOn(first, 'executeCode')
        .mockResolvedValue(undefined)
      const secondExecute = vi
        .spyOn(second, 'executeCode')
        .mockResolvedValue(undefined)
      const singletonExecute = vi
        .spyOn(app.singletons.kclManager, 'executeCode')
        .mockResolvedValue(undefined)
      vi.spyOn(app.engineCommandManager, 'setTheme').mockResolvedValue(
        undefined
      )
      vi.spyOn(
        app.engineCommandManager,
        'setViewportRendering'
      ).mockImplementation(() => {})
      const edges = vi
        .spyOn(app.engineCommandManager, 'setHighlightEdges')
        .mockResolvedValue(undefined)
      vi.spyOn(
        app.engineCommandManager,
        'setDefaultSystemProperties'
      ).mockResolvedValue(undefined)
      app.engineCommandManager.connection = {
        connected: true,
        disconnectAll: () => {},
      } as typeof app.engineCommandManager.connection
      const setting = app.settings.get().modeling.highlightEdges
      setting.user = !setting.current
      expect(edges).toHaveBeenCalledExactlyOnceWith(
        setting.current,
        expect.any(Function)
      )
      const firstIsCurrent = edges.mock.calls[0]?.[1]
      expect(firstIsCurrent?.()).toBe(true)
      expect(firstExecute).not.toHaveBeenCalled()
      expect(secondExecute).not.toHaveBeenCalled()
      expect(singletonExecute).not.toHaveBeenCalled()
      project.executingPath = second.path
      expect(firstIsCurrent?.()).toBe(false)
      edges.mockClear()
      setting.user = !setting.current
      expect(edges).toHaveBeenCalledExactlyOnceWith(
        setting.current,
        expect.any(Function)
      )
      const secondIsCurrent = edges.mock.calls[0]?.[1]
      expect(secondIsCurrent?.()).toBe(true)
      expect(firstExecute).not.toHaveBeenCalled()
      expect(secondExecute).not.toHaveBeenCalled()
      expect(singletonExecute).not.toHaveBeenCalled()
      project.executingPath = null
      expect(secondIsCurrent?.()).toBe(false)
      edges.mockClear()
      setting.user = !setting.current
      expect(edges).not.toHaveBeenCalled()
      expect(firstExecute).not.toHaveBeenCalled()
      expect(secondExecute).not.toHaveBeenCalled()
      expect(singletonExecute).not.toHaveBeenCalled()
    } finally {
      await app.dispose()
    }
  })
  it.each([false, true])(
    'switches files after a deletion arrives before its watcher notification (missing: %s)',
    async (missing) => {
      const app = createAppForTest()
      const root = '/some-dir/test'
      const main = `${root}/main.kcl`
      const dependency = `${root}/dependency.kcl`
      const healthy = `${root}/healthy.kcl`
      const failure = missing
        ? new FileNotFound({
            operation: 'read-file',
            path: dependency,
            cause: {
              code: 'ENOENT',
            },
            message: 'Dependency was deleted',
          })
        : new Error('Dependency read permission denied')
      let deleted = false
      const read = vi
        .spyOn(app.projectSession.textFileIO, 'read')
        .mockImplementation(async (path) => {
          if (deleted && path === dependency) return Promise.reject(failure)
          return ''
        })
      try {
        const project = await app.openProject({
          ...mockProject,
          children: [main, dependency, healthy].map((path) => ({
            name: fsZds.basename(path),
            path,
            children: null,
          })),
        })
        const editor = await project.openEditor(
          main,
          app.singletons.kclManager,
          '',
          false
        )
        const snapshot = vi
          .spyOn(editor.rustContext, 'sendOpenProject')
          .mockResolvedValue(undefined)
        deleted = true
        const open = project.openEditor(healthy, editor, undefined, false)
        if (missing) {
          await open
          expect(snapshot).toHaveBeenCalledWith(
            healthy,
            expect.arrayContaining([
              expect.objectContaining({
                path: main,
              }),
              expect.objectContaining({
                path: healthy,
              }),
            ])
          )
          expect(snapshot.mock.calls[0][1]).toHaveLength(2)
          expect(project.files.some((file) => file.path === dependency)).toBe(
            false
          )
          const reads = read.mock.calls.filter(
            ([path]) => path === dependency
          ).length
          await project.openEditor(main, editor, undefined, false)
          expect(
            read.mock.calls.filter(([path]) => path === dependency)
          ).toHaveLength(reads)
        } else {
          await expect(open).rejects.toBe(failure)
          expect(snapshot).not.toHaveBeenCalled()
        }
      } finally {
        read.mockRestore()
        await app.dispose()
      }
    }
  )
  it('shows a selected buffer before the Rust project snapshot finishes', async () => {
    const app = createAppForTest()
    const read = vi
      .spyOn(app.projectSession.textFileIO, 'read')
      .mockResolvedValue('')
    const gate = Promise.withResolvers<undefined>()
    try {
      const project = await app.openProject(mockProject)
      const editor = await project.openEditor(
        '/some-dir/test/main.kcl',
        app.singletons.kclManager,
        '',
        false
      )
      read.mockImplementation(async (path) =>
        path.endsWith('selected-target.kcl') ? '// target buffer' : ''
      )
      const snapshot = vi
        .spyOn(editor.rustContext, 'sendOpenProject')
        .mockImplementation(async () => {
          await gate.promise
        })
      await project.openEditor(
        '/some-dir/test/selected-target.kcl',
        editor,
        undefined,
        true,
        () => {},
        {
          deferModeling: true,
        }
      )
      expect(editor.code).toBe('// target buffer')
      expect(project.executingPath).toBe('/some-dir/test/selected-target.kcl')
      await vi.waitFor(() => expect(snapshot).toHaveBeenCalledOnce())
    } finally {
      gate.resolve(undefined)
      await app.project?.modelingReady
      read.mockRestore()
      await app.dispose()
    }
  })
  it('resolves editor metadata from the open project signal without consulting project listings', async () => {
    const app = createAppForTest()
    const read = vi
      .spyOn(app.registry.required(projectSession).textFileIO, 'read')
      .mockResolvedValue('')
    try {
      expect(app.singletons.kclManager.systemDeps.project.value).toBeUndefined()
      const project = await app.openProject(mockProject)
      const editor = await project.openEditor(
        fsZds.join(project.path, 'main.kcl'),
        undefined,
        '',
        false
      )
      for (const title of ['Opened project', 'Updated project']) {
        project.projectIORefSignal.value = {
          ...project.projectIORefSignal.value,
          title,
        }
        expect(app.singletons.kclManager.systemDeps.project.value).toBe(
          project.projectIORefSignal.value
        )
        expect(editor.systemDeps.project.value).toBe(
          project.projectIORefSignal.value
        )
      }
    } finally {
      read.mockRestore()
      await app.dispose()
    }
  })
  it('interrupts the outgoing model and lets it finish unwinding before replacing the project', async () => {
    const app = createAppForTest()
    const editor = app.singletons.kclManager
    const engine = editor.engineCommandManager
    const outgoing = Promise.withResolvers<typeof editor.execState>()
    const execute = vi
      .spyOn(editor.rustContext, 'execute')
      .mockReturnValue(outgoing.promise)
    const rejectCommands = vi.spyOn(engine, 'rejectAllModelingCommands')
    let rendering: Promise<void> | undefined
    let switching: Promise<unknown> | undefined
    try {
      const first = await app.openProject(mockProject)
      await first.openEditor(fsZds.join(first.path, 'main.kcl'), editor, '')
      engine.started = true
      rendering = editor.executeAst({ ast: createEmptyAst() })
      await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce())

      const destination = '/some-dir/destination'
      switching = app.openProject(createProjectForTest(destination))
      await vi.waitFor(() => expect(rejectCommands).toHaveBeenCalled())
      expect(app.project?.path).toBe(first.path)
      expect(engine.executionIsStale).toBe(true)

      outgoing.resolve(editor.execState)
      await rendering
      await switching
      expect(app.project?.path).toBe(destination)
      expect(engine.executionIsStale).toBe(false)
    } finally {
      outgoing.resolve(editor.execState)
      await Promise.allSettled([rendering, switching])
      rejectCommands.mockRestore()
      execute.mockRestore()
      await app.dispose()
    }
  })
  it('rebinds the legacy editor to the next owning project signal', async () => {
    const app = createAppForTest()
    const read = vi
      .spyOn(app.registry.required(projectSession).textFileIO, 'read')
      .mockResolvedValue('')
    const editor = app.singletons.kclManager
    try {
      const first = await app.openProject(mockProject)
      await first.openEditor(
        fsZds.join(first.path, 'main.kcl'),
        editor,
        '',
        false
      )
      expect(editor.systemDeps.project === first.projectIORefSignal).toBe(true)
      const next = await app.openProject({
        ...mockProject,
        name: 'next',
        path: '/some-dir/next',
      })
      await next.openEditor(
        fsZds.join(next.path, 'main.kcl'),
        editor,
        '',
        false
      )
      expect(editor.systemDeps.project === next.projectIORefSignal).toBe(true)
      first.projectIORefSignal.value = {
        ...first.projectIORefSignal.value,
        title: 'Old project',
      }
      expect(editor.systemDeps.project.value).toBe(
        next.projectIORefSignal.value
      )
    } finally {
      read.mockRestore()
      await app.dispose()
    }
  })
  it('keeps cloud polling through tree refreshes and disposes it when the opening changes', async () => {
    const stops: ReturnType<typeof vi.fn>[] = []
    const polling = vi
      .spyOn(cloudPolling, 'watchCloudProject')
      .mockImplementation(() => {
        const stop = vi.fn()
        stops.push(stop)
        return stop
      })
    const app = createAppForTest()
    try {
      const root = app.registry.required(cloudStorageService).pathFor('one')
      const metadata = {
        ...mockProject,
        path: root,
        cloudProjectId: 'one',
      }
      const opening = await app.openProject(metadata)
      await vi.waitFor(() => expect(polling).toHaveBeenCalledOnce())
      opening.projectIORefSignal.value = {
        ...opening.projectIORefSignal.peek(),
        title: 'Refreshed',
      }
      expect(polling).toHaveBeenCalledOnce()
      expect(stops[0]).not.toHaveBeenCalled()
      await app.openProject(metadata)
      expect(stops[0]).toHaveBeenCalledOnce()
      expect(polling).toHaveBeenCalledTimes(2)
      app.closeProject()
      expect(stops[1]).toHaveBeenCalledOnce()
      opening.projectIORefSignal.value = {
        ...opening.projectIORefSignal.peek(),
        title: 'Old opening',
      }
      expect(polling).toHaveBeenCalledTimes(2)
    } finally {
      await app.dispose()
      polling.mockRestore()
    }
  })
  it('annotates opened projects with their owning library path', async () => {
    const app = createAppForTest()
    try {
      await waitForSettingsIdle(app)
      const library = app.settings.get().app.libraries.current[0]
      expect(library).toBeDefined()
      if (!library) {
        return
      }
      const libraryPath =
        library.type === 'cloud'
          ? app.registry.required(cloudStorageService).root
          : library.path
      const projectPath = fsZds.join(libraryPath, 'bracket')
      const openedProject = await app.openProject({
        ...mockProject,
        name: 'bracket',
        path: projectPath,
        default_file: fsZds.join(projectPath, 'main.kcl'),
      })
      expect(openedProject.projectIORefSignal.value).toEqual(
        expect.objectContaining({
          libraryPath,
          libraryType: library.type,
        })
      )
    } finally {
      await app.dispose()
    }
  })
  it('sets KCL runtime flags when the app wasm instance becomes active', async () => {
    const userFeatures = createUserFeaturesForTest(new Set())
    const wasmInstance = createRuntimeFlagsWasmInstance()
    const wasmPromise = Promise.resolve(wasmInstance)
    const app = createAppForTest({
      userFeatures,
      wasmPromise,
      registryOverrides: [createTestWasmRegistryItem(wasmPromise)],
    })
    try {
      await wasmPromise
      expect(wasmInstance.set_kcl_runtime_flags).toHaveBeenCalledWith(
        expectedRuntimeFlags()
      )
    } finally {
      await app.dispose()
    }
  })
  it('updates KCL runtime flags when user features change', async () => {
    const userFeatures = createUserFeaturesForTest(new Set())
    const wasmInstance = createRuntimeFlagsWasmInstance()
    const wasmPromise = Promise.resolve(wasmInstance)
    const app = createAppForTest({
      userFeatures,
      wasmPromise,
      registryOverrides: [createTestWasmRegistryItem(wasmPromise)],
    })
    try {
      await wasmPromise
      wasmInstance.set_kcl_runtime_flags.mockClear()
      userFeatures.setFeatureIds(new Set())
      expect(wasmInstance.set_kcl_runtime_flags).toHaveBeenCalledWith(
        expectedRuntimeFlags()
      )
    } finally {
      await app.dispose()
    }
  })
  it('sets KCL runtime flags on lifecycle-announced wasm instances', async () => {
    const userFeatures = createUserFeaturesForTest(new Set())
    const initialWasmInstance = createRuntimeFlagsWasmInstance()
    const nextWasmInstance = createRuntimeFlagsWasmInstance()
    const wasmPromise = Promise.resolve(initialWasmInstance)
    const app = createAppForTest({
      userFeatures,
      wasmPromise,
      registryOverrides: [createTestWasmRegistryItem(wasmPromise)],
    })
    try {
      await wasmPromise
      await notifyActiveWasmInstance(nextWasmInstance)
      expect(nextWasmInstance.set_kcl_runtime_flags).toHaveBeenCalledWith(
        expectedRuntimeFlags()
      )
      await expect(app.wasmPromise).resolves.toBe(nextWasmInstance)
      expect(app.registry.get(wasmPromiseFacet)).toBe(app.wasmPromise)
    } finally {
      await app.dispose()
    }
  })

  it('does not restore an obsolete startup module after a newer lifecycle announcement', async () => {
    const userFeatures = createUserFeaturesForTest(new Set())
    const initial = Promise.withResolvers<ModuleType>()
    const initialWasmInstance = createRuntimeFlagsWasmInstance()
    const nextWasmInstance = createRuntimeFlagsWasmInstance()
    const app = createAppForTest({
      userFeatures,
      wasmPromise: initial.promise,
      registryOverrides: [createTestWasmRegistryItem(initial.promise)],
    })

    try {
      await notifyActiveWasmInstance(nextWasmInstance)
      initial.resolve(initialWasmInstance)
      await initial.promise
      await expect(app.wasmPromise).resolves.toBe(nextWasmInstance)
      await expect(app.registry.get(wasmPromiseFacet)).resolves.toBe(
        nextWasmInstance
      )
      userFeatures.setFeatureIds(new Set())
      expect(nextWasmInstance.set_kcl_runtime_flags).toHaveBeenCalledWith(
        expectedRuntimeFlags()
      )
      expect(initialWasmInstance.set_kcl_runtime_flags).not.toHaveBeenCalled()
    } finally {
      await app.dispose()
    }
  })
  it('syncs plugin settings into plugin activation and only persists overrides', async () => {
    const previousElectron = window.electron
    const syncActivePlugins = vi.fn().mockResolvedValue(undefined)
    window.electron = {
      os: {
        isLinux: true,
        isMac: false,
        isWindows: false,
        name: 'Linux',
      },
      packageJson: {
        name: 'zoo-modeling-app',
      },
      getAppTestProperty: vi.fn().mockResolvedValue(undefined),
      menuOn: vi.fn(() => vi.fn()),
      pluginIpc: {
        invoke: vi.fn(),
        syncActivePlugins,
      },
    } as unknown as typeof window.electron
    const app = createAppForTest()
    try {
      await expect
        .poll(() => syncActivePlugins.mock.calls.length)
        .toBeGreaterThan(0)
      const pluginId = 'code-editor'
      const plugin = app.registry
        .get(plugins)
        .find((plugin) => plugin.id === pluginId)
      expect(plugin).toBeDefined()
      if (!plugin) {
        throw new Error(`Missing ${pluginId} plugin registry item`)
      }
      const pluginToggle = app.registry.required(plugin.service)
      expect(pluginToggle.active.value).toBe(true)
      expect(syncActivePlugins).toHaveBeenCalledWith(
        expect.arrayContaining([pluginId])
      )
      app.settings.actor.send({
        type: `set.plugins.${pluginId}`,
        data: {
          level: 'user',
          value: false,
        },
        doNotPersist: true,
      } as never)
      await waitForSettingsIdle(app)
      expect(pluginToggle.active.value).toBe(false)
      expect(syncActivePlugins.mock.calls.at(-1)?.[0]).not.toContain(pluginId)
      expect(
        getChangedSettingsAtLevel(app.settings.get(), 'user').plugins
      ).toEqual({
        [pluginId]: false,
      })
      app.settings.actor.send({
        type: `set.plugins.${pluginId}`,
        data: {
          level: 'user',
          value: true,
        },
        doNotPersist: true,
      } as never)
      await waitForSettingsIdle(app)
      expect(pluginToggle.active.value).toBe(true)
      expect(syncActivePlugins.mock.calls.at(-1)?.[0]).toContain(pluginId)
      expect(
        getChangedSettingsAtLevel(app.settings.get(), 'user').plugins
      ).toBeUndefined()
    } finally {
      await app.dispose()
      window.electron = previousElectron
    }
  })
  it('selects the create project command from the app command system', async () => {
    const userFeatures = createUserFeaturesForTest(new Set())
    const app = createAppForTest({
      userFeatures,
    })
    try {
      await app.registryReady
      expect(
        app.registry
          .get(commandsFacet)
          .some(
            (command) =>
              command.groupId === 'projects' &&
              command.name === 'Create project'
          )
      ).toBe(true)
      expect(
        app.commands.actor
          .getSnapshot()
          .context.commands.some(
            (command) =>
              command.groupId === 'projects' &&
              command.name === 'Create project'
          )
      ).toBe(true)
      app.commands.send({
        type: 'Find and select command',
        data: {
          groupId: 'projects',
          name: 'Create project',
        },
      })
      const snapshot = app.commands.actor.getSnapshot()
      expect(snapshot.matches('Gathering arguments')).toBe(true)
      expect(snapshot.context.selectedCommand?.name).toBe('Create project')
      expect(snapshot.context.currentArgument?.name).toBe('name')
    } finally {
      await waitForAuthSettled(app)
      await app.dispose()
    }
  })
  it('loads the code editor automatically render plugin setting enabled by default', async () => {
    const app = createAppForTest()
    try {
      await waitForSettingsIdle(app)
      const codeEditorPlugin = app.registry
        .get(plugins)
        .find((plugin) => plugin.id === 'code-editor')
      expect(codeEditorPlugin).toBeDefined()
      expect(
        app.registry.get(appHeaderEndItemsFacet).map((item) => item.id)
      ).toEqual(
        expect.arrayContaining([
          'command-bar.open',
          'code-editor.render',
          'publish.open',
        ])
      )
      expect(app.registry.get(appHeaderEndItemsFacet)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'account.menu' }),
        ])
      )
      expect(app.registry.get(appHeaderStartItemsFacet)).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: 'app.home' })])
      )
      expect(
        app.registry.required(projectSession).executingEditor.value
      ).toBeUndefined()
      const textEditorSettings = app.settings.get().textEditor as Record<
        string,
        {
          current: unknown
          hideOnLevel?: unknown
        }
      >
      expect(textEditorSettings.automaticallyRender.current).toBe(true)
      expect(textEditorSettings.automaticallyRender.hideOnLevel).toBe('project')
    } finally {
      await app.dispose()
    }
  })
  it('reloads settings without adding an identity to a project opened by the shell', async () => {
    const app = createAppForTest()
    const session = new AbortController()
    const path = `/tmp/project-settings-${crypto.randomUUID()}`
    const file = fsZds.join(path, 'project.toml')
    const contents = 'title = "Rendered project"\ndefault_file = "main.kcl"\n'
    try {
      await waitForSettingsIdle(app)
      await writeText(file, contents)
      const prepared = await app.registry
        .required(projectSettingsService)
        .prepare(
          { name: 'Rendered project', path, readWriteAccess: true },
          session.signal
        )
      expect(prepared.applyToSession(session.signal)).toBeUndefined()
      app.settings.actor.send({ type: 'reload.settings' })
      await waitForSettingsIdle(app)
      expect(
        app.settings.actor.getSnapshot().context.currentProject?.path
      ).toBe(path)
      await expect(fsZds.readFile(file, 'utf8')).resolves.toBe(contents)
    } finally {
      session.abort()
      await app.dispose()
      await fsZds.rm(path, { recursive: true, force: true })
    }
  })
  it('reloads settings without dropping extension-backed plugin settings', async () => {
    const app = createAppForTest()
    try {
      await waitForSettingsIdle(app)
      const pluginId = 'code-editor'
      const plugin = app.registry
        .get(plugins)
        .find((plugin) => plugin.id === pluginId)
      expect(plugin).toBeDefined()
      if (!plugin) {
        throw new Error(`Missing ${pluginId} plugin registry item`)
      }
      app.settings.actor.send({
        type: 'reload.settings',
      } as never)
      await waitForSettingsIdle(app)
      expect(app.settings.get().plugins[pluginId].current).toBe(true)
      expect(app.registry.required(plugin.service).active.value).toBe(true)
    } finally {
      await app.dispose()
    }
  })
  it('refreshes project folders after Zookeeper undo and redo changes the file set', async () => {
    const libraryPath = `/tmp/app-zookeeper-folder-refresh-${crypto.randomUUID()}`
    const projectPath = fsZds.join(libraryPath, 'project')
    const mainPath = fsZds.join(projectPath, 'main.kcl')
    const createdPath = fsZds.join(projectPath, 'created.kcl')
    const app = createAppForTest()
    try {
      await writeText(mainPath, 'main = true\n')
      const project: Project = createProjectForTest(projectPath, {
        name: fsZds.basename(projectPath),
        default_file: mainPath,
        kcl_file_count: 1,
        libraryPath,
        children: [
          {
            name: 'main.kcl',
            path: mainPath,
            children: null,
          },
        ],
      })
      const openedProject = await app.openProject(project)
      const kclManager = await openedProject.openEditor(mainPath)
      await Promise.resolve()
      await writeText(createdPath, 'created = true\n')
      kclManager.addGlobalHistoryEvent(
        zookeeperEditPatchHistoryEvent({
          projectPath,
          activeFilePath: mainPath,
          patch: {
            run_id: 'create-file-refresh',
            changed_files: [
              {
                path: 'created.kcl',
                status: 'created',
                contents: 'created = true\n',
              },
            ],
          },
        })
      )
      await app.projectLibraries.refreshProjects()
      expect(
        openedProject.projectIORefSignal.value.children?.map(
          (file) => file.path
        )
      ).toContain(createdPath)
      kclManager.undo()
      await waitForHistoryIdle(kclManager)
      await expect
        .poll(() =>
          openedProject.projectIORefSignal.value.children?.map(
            (file) => file.path
          )
        )
        .not.toContain(createdPath)
      await expect(fsZds.readFile(createdPath, 'utf8')).rejects.toThrow()
      kclManager.redo()
      await waitForHistoryIdle(kclManager)
      await expect
        .poll(() =>
          openedProject.projectIORefSignal.value.children?.map(
            (file) => file.path
          )
        )
        .toContain(createdPath)
      await expect(fsZds.readFile(createdPath, 'utf8')).resolves.toBe(
        'created = true\n'
      )
    } finally {
      await app.dispose()
      await fsZds.rm(libraryPath, {
        recursive: true,
        force: true,
      })
    }
  })
  it('rebuilds cloud dependencies before executing and preserves cloud identity on folder refresh', async () => {
    const projectPath = `/tmp/app-cloud-refresh-${crypto.randomUUID()}`
    const mainPath = fsZds.join(projectPath, 'main.kcl')
    const oldPath = fsZds.join(projectPath, 'old.kcl')
    const nestedPath = fsZds.join(projectPath, 'parts', 'new.kcl')
    const app = createAppForTest()
    try {
      await writeText(mainPath, '@settings(kclVersion = 3.0)\nwidth = 1\n')
      await writeText(oldPath, '@settings(kclVersion = 3.0)\nsize = 1\n')
      const project: Project = createProjectForTest(projectPath, {
        name: fsZds.basename(projectPath),
        default_file: mainPath,
        cloudProjectId: 'remote-one',
        kcl_file_count: 2,
        children: [
          {
            name: 'main.kcl',
            path: mainPath,
            children: null,
          },
          {
            name: 'old.kcl',
            path: oldPath,
            children: null,
          },
        ],
      })
      const opened = await app.openProject(project)
      const editor = await opened.openEditor(mainPath)
      editor.engineCommandManager.connection = {
        connected: true,
        disconnectAll: () => {},
      } as typeof editor.engineCommandManager.connection
      await writeText(nestedPath, '@settings(kclVersion = 3.0)\nsize = 2\n')
      await fsZds.rm(oldPath)
      const gate = Promise.withResolvers<undefined>()
      const snapshot = vi
        .spyOn(editor.rustContext, 'sendOpenProject')
        .mockReturnValueOnce(gate.promise)
      const execute = vi
        .spyOn(editor, 'executeCode')
        .mockResolvedValue(undefined)
      const refresh = opened.reloadFilesFromStorage(() => true)
      await vi.waitFor(() => expect(snapshot).toHaveBeenCalledOnce())
      expect(execute).not.toHaveBeenCalled()
      const files = snapshot.mock.calls[0][1]
      expect(files.map((file) => file.path)).toEqual(
        expect.arrayContaining([mainPath, nestedPath])
      )
      expect(files.some((file) => file.path === oldPath)).toBe(false)
      gate.resolve(undefined)
      await refresh
      expect(execute).toHaveBeenCalledOnce()
      expect(opened.projectIORefSignal.value.cloudProjectId).toBe('remote-one')
    } finally {
      await app.dispose()
      await fsZds.rm(projectPath, {
        recursive: true,
        force: true,
      })
    }
  })
  it('waits for the Rust project snapshot before executing a reused editor after a file switch', async () => {
    const projectPath = `/tmp/app-file-switch-open-race-${crypto.randomUUID()}`
    const mainPath = fsZds.join(projectPath, 'main.kcl')
    const alternatePath = fsZds.join(projectPath, 'alternate.kcl')
    const app = createAppForTest()
    let resolveOpenProject: () => void = () => {}
    const openProjectGate = new Promise<void>((resolve) => {
      resolveOpenProject = resolve
    })
    try {
      await writeText(mainPath, 'main = true\n')
      await writeText(alternatePath, 'alternate = true\n')
      const project: Project = createProjectForTest(projectPath, {
        name: fsZds.basename(projectPath),
        default_file: mainPath,
        kcl_file_count: 2,
        children: [
          {
            name: 'main.kcl',
            path: mainPath,
            children: null,
          },
          {
            name: 'alternate.kcl',
            path: alternatePath,
            children: null,
          },
        ],
      })
      const openedProject = await app.openProject(project)
      const kclManager = await openedProject.openEditor(mainPath)
      const calls: string[] = []
      vi.spyOn(kclManager.rustContext, 'sendOpenProject').mockImplementation(
        async (currentFilePath) => {
          calls.push(`open:${currentFilePath}`)
          await openProjectGate
          calls.push(`open:resolved:${currentFilePath}`)
        }
      )
      const executeCode = vi
        .spyOn(kclManager, 'executeCode')
        .mockImplementation(async () => {
          calls.push(`execute:${kclManager.path}`)
        })
      const sendUpdateFile = vi
        .spyOn(kclManager.rustContext, 'sendUpdateFile')
        .mockImplementation(async () => {})
      vi.spyOn(
        kclManager.engineCommandManager,
        'sendSceneCommand'
      ).mockResolvedValue({} as never)
      vi.spyOn(
        kclManager.engineCommandManager,
        'setViewportRendering'
      ).mockImplementation(() => {})
      kclManager.engineCommandManager.connection = {
        connected: true,
        disconnectAll: () => {},
      } as typeof kclManager.engineCommandManager.connection
      vi.useFakeTimers()
      const openAlternatePromise = openedProject.openEditor(
        alternatePath,
        kclManager
      )
      await vi.waitFor(() => {
        expect(calls).toEqual([`open:${alternatePath}`])
      })
      expect(openedProject.executingPath).toBe(alternatePath)
      expect(openedProject.executingFileEntry.value.name).toBe('alternate.kcl')
      await vi.advanceTimersByTimeAsync(1000)
      expect(calls).toEqual([`open:${alternatePath}`])
      expect(sendUpdateFile).not.toHaveBeenCalled()
      resolveOpenProject()
      await openAlternatePromise
      expect(calls).toEqual([
        `open:${alternatePath}`,
        `open:resolved:${alternatePath}`,
        `execute:${alternatePath}`,
      ])
      expect(executeCode).toHaveBeenLastCalledWith('alternate = true\n', {
        frameScene: expect.any(Function),
      })
      await openedProject.openEditor(mainPath, kclManager)
      expect(executeCode).toHaveBeenLastCalledWith('main = true\n', {
        frameScene: expect.any(Function),
      })
      expect(sendUpdateFile).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
      await app.dispose()
      await fsZds.rm(projectPath, {
        recursive: true,
        force: true,
      })
    }
  })
  it.each([false, true])(
    'waits for project registration before forwarding an inactive file change (closed: %s)',
    async (closed) => {
      const projectPath = `/tmp/app-watcher-open-${crypto.randomUUID()}`
      const mainPath = fsZds.join(projectPath, 'main.kcl')
      const alternatePath = fsZds.join(projectPath, 'alternate.kcl')
      const app = createAppForTest()
      const snapshot = Promise.withResolvers<undefined>()
      let notify: ((event: string, path: string) => void) | undefined
      vi.spyOn(app.projectSession.textFileIO, 'watch').mockImplementation(
        (path, _key, onEvent) => {
          if (path === projectPath && !notify) notify = onEvent
        }
      )
      try {
        await writeText(mainPath, '@settings(kclVersion = 3.0)\nwidth = 1\n')
        await writeText(
          alternatePath,
          '@settings(kclVersion = 3.0)\nwidth = 2\n'
        )
        const metadata = createProjectForTest(projectPath, {
          default_file: mainPath,
          children: [
            {
              name: 'main.kcl',
              path: mainPath,
              children: null,
            },
            {
              name: 'alternate.kcl',
              path: alternatePath,
              children: null,
            },
          ],
        })
        const project = await app.openProject(metadata)
        const editor = await project.openEditor(mainPath)
        const mainId = editor.id
        const open = vi
          .spyOn(editor.rustContext, 'sendOpenProject')
          .mockReturnValue(snapshot.promise)
        const update = vi
          .spyOn(editor.rustContext, 'sendUpdateFile')
          .mockResolvedValue()
        await project.openEditor(
          alternatePath,
          editor,
          undefined,
          true,
          undefined,
          {
            deferModeling: true,
          }
        )
        await vi.waitFor(() => expect(open).toHaveBeenCalledOnce())
        const changed = '@settings(kclVersion = 3.0)\nwidth = 3\n'
        await writeText(mainPath, changed)
        const inactive = project.files.find((file) => file.path === mainPath)!
        vi.spyOn(inactive, 'read').mockResolvedValue(changed)
        expect(notify).toBeDefined()
        vi.useFakeTimers()
        notify!('change', mainPath)
        await vi.advanceTimersByTimeAsync(7_000)
        expect(update).not.toHaveBeenCalled()
        if (closed) app.closeProject()
        snapshot.resolve(undefined)
        await project.modelingReady
        if (closed) expect(update).not.toHaveBeenCalled()
        else
          await vi.waitFor(() =>
            expect(update).toHaveBeenCalledWith(mainId, changed)
          )
      } finally {
        snapshot.resolve(undefined)
        vi.useRealTimers()
        await app.dispose()
        await fsZds.rm(projectPath, {
          recursive: true,
          force: true,
        })
      }
    }
  )
  it('does not let a superseded route load replace the active editor', async () => {
    const projectPath = `/tmp/app-stale-route-load-${crypto.randomUUID()}`
    const mainPath = fsZds.join(projectPath, 'main.kcl')
    const alternatePath = fsZds.join(projectPath, 'alternate.kcl')
    const app = createAppForTest()
    const textFileIO = app.registry.required(projectSession).textFileIO
    const originalRead = textFileIO.read
    let resolveAlternateRead: (code: string) => void = () => {}
    const alternateRead = new Promise<string>((resolve) => {
      resolveAlternateRead = resolve
    })
    try {
      await writeText(mainPath, 'main = true\n')
      await writeText(alternatePath, 'alternate = true\n')
      const project: Project = createProjectForTest(projectPath, {
        name: fsZds.basename(projectPath),
        default_file: mainPath,
        kcl_file_count: 2,
        children: [
          {
            name: 'main.kcl',
            path: mainPath,
            children: null,
          },
          {
            name: 'alternate.kcl',
            path: alternatePath,
            children: null,
          },
        ],
      })
      const openedProject = await app.openProject(project)
      const kclManager = await openedProject.openEditor(
        mainPath,
        undefined,
        'main = true\n'
      )
      kclManager.updateCodeEditor('main = true\n', {
        shouldExecute: false,
        shouldSyncRust: false,
        shouldWriteToDisk: false,
        shouldClearHistory: true,
        shouldAddToHistory: false,
      })
      vi.spyOn(textFileIO, 'read').mockImplementation((path) =>
        path === alternatePath ? alternateRead : originalRead(path)
      )
      const firstController = new AbortController()
      const assertFirstLoadCurrent = app.beginFileRouteLoad(
        firstController.signal
      )
      const staleOpen = openedProject.openEditor(
        alternatePath,
        kclManager,
        undefined,
        true,
        assertFirstLoadCurrent
      )
      await Promise.resolve()
      app.beginFileRouteLoad(new AbortController().signal)
      resolveAlternateRead('alternate = true\n')
      await expect(staleOpen).rejects.toMatchObject({
        name: 'AbortError',
      })
      expect(kclManager.path).toBe(mainPath)
      expect(kclManager.code).toBe('main = true\n')
      expect(openedProject.executingPath).toBe(mainPath)
    } finally {
      await app.dispose()
      await fsZds.rm(projectPath, {
        recursive: true,
        force: true,
      })
    }
  })
  it('can open, close project', async () => {
    const app = createAppForTest()

    // Override the application wiring for this focused project-session test.
    vi.spyOn(
      app.registry.required(projectSession).textFileIO,
      'read'
    ).mockResolvedValue('')
    vi.spyOn(
      app.registry.required(projectSession).textFileIO,
      'write'
    ).mockResolvedValue(undefined)
    try {
      const project = await app.openProject(mockProject)
      expect(app.project).toBeDefined()
      expect(app.project?.executingPath).toBeNull()
      expect(app.project?.executingFileEntry.value.name).toEqual('')
      const [mainEntry] = mockProject.children ?? []
      expect(mainEntry).toBeDefined()
      if (!mainEntry) {
        throw new Error('Missing main project file entry')
      }
      await project.openEditor(mainEntry.path)
      expect(app.project?.executingPath).toEqual('/some-dir/test/main.kcl')
      expect(app.project?.executingFileEntry.value.name).toEqual('main.kcl')
      app.closeProject()
      expect(app.project).toBeUndefined()
    } finally {
      await app.dispose()
    }
  })
})
