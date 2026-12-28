import type { Feature } from '@kittycad/lib'
import { signal } from '@preact/signals-core'
import { App } from '@src/lib/app'
import {
  appHeaderEndItemsFacet,
  appHeaderStartItemsFacet,
} from '@src/lib/appHeader/registry/contract'
import { editorsService } from '@src/lib/editors/registry/contract'
import { codeSurface, requireSuccess } from '@src/lib/editors/testViews'
import { executorsService } from '@src/lib/executors/registry/contract'
import fsZds, { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { loadHomeProjects } from '@src/lib/home/loadHomeProjects'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { rustContextService } from '@src/lib/rustContext/registry/contract'
import { projectSettingsService } from '@src/lib/settings/registry/contract'
import { getChangedSettingsAtLevel } from '@src/lib/settings/settingsUtils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { notifyActiveWasmInstance } from '@src/lib/wasmLifecycle'
import type { UserFeaturesContext } from '@src/machines/userFeaturesMachine'
import { UserFeaturesState } from '@src/machines/userFeaturesMachine'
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
})
async function writeText(path: string, contents: string) {
  await fsZds.mkdir(fsZds.dirname(path), {
    recursive: true,
  })
  await fsZds.writeFile(path, new TextEncoder().encode(contents))
}
