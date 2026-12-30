import { computed, effect, type Signal, signal } from '@preact/signals-core'
import { buildFSHistoryExtension } from '@src/editor/plugins/fs'
import { KclManager } from '@src/lang/KclManager'
import { lspService } from '@src/lang/lsp/registry/contract'
import {
  type AuthRegistryService,
  authService,
} from '@src/lib/auth/registry/contract'
import { type BillingRegistryService, billingService } from '@src/lib/billing'
import { createAuthCommands } from '@src/lib/commandBarConfigs/authCommandConfig'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import { createProjectCommands } from '@src/lib/homeProjects/commands'
import { createImportProjectCommand } from '@src/lib/homeProjects/importProjectCommand'
import { isPlaywright } from '@src/lib/isPlaywright'
import { kclExecutionSettingsService } from '@src/lib/kcl/scene/executionSettingsContract'
import { setKclRuntimeFlagsOnWasm } from '@src/lib/kclRuntimeFlags'
import { layoutService } from '@src/lib/layout/registry/contract'
import type { LayoutService } from '@src/lib/layout/types'
import type { MachineManager } from '@src/lib/MachineManager'
import { projectRoute } from '@src/lib/navigation/paths'
import { routerService } from '@src/lib/navigation/registry/contract'
import { notificationsService } from '@src/lib/notifications/registry/contract'
import type { Project } from '@src/lib/project'
import { projectLibrariesFromSettings } from '@src/lib/projectLibraries'
import { projectWithLibraryOwnership } from '@src/lib/projectLibraryOwnership'
import { ZDSProject } from '@src/lib/projectSession'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { waitForProjectShellSettled } from '@src/lib/projectSession/next/feature'
import type RustContext from '@src/lib/rustContext'
import { rustContextService } from '@src/lib/rustContext/registry/contract'
import { takeViewportScreenshot } from '@src/lib/screenshot'
import { reportRejection } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { onActiveWasmInstance } from '@src/lib/wasmLifecycle'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import {
  buildZookeeperHistoryExtension,
  type PreparedZookeeperPatchFileReplay,
} from '@src/lib/zookeeper/editorPlugin'
import { getOnlySettingsFromContext } from '@src/machines/settingsMachine'
import {
  UserFeaturesTransition,
  userFeaturesContextHas,
} from '@src/machines/userFeaturesMachine'
import {
  type CommandSystemService,
  commandSystemService,
  provideCommand,
} from '@src/registry/contracts/commands'
import { engineConnectionService } from '@src/registry/contracts/engineConnection'
import { engineSceneRuntimeExtensionsSlot } from '@src/registry/contracts/engineScene'
import {
  type FileOperationsRegistryService,
  fileOperationsService,
  projectOperationsService,
} from '@src/registry/contracts/fileOperations'
import { homeProjectActionsService } from '@src/lib/homeProjects/registry/contract'
import { projectCatalogEntriesFacet } from '@src/lib/projectLibraries/registry/catalog'
import {
  type InteractionPerformanceService,
  interactionPerformanceService,
} from '@src/registry/contracts/interactionPerformance'
import { keymapService } from '@src/registry/contracts/keymap'
import { machineManagerService } from '@src/registry/contracts/machineManager'
import {
  getProjectLibraryCreateProjectOperation,
  projectLibrariesService,
  projectLibraryTypesFacet,
} from '@src/lib/projectLibraries/registry/contract'
import {
  type ProjectSessionService,
  projectSession,
} from '@src/registry/contracts/projectSession'
import {
  type SettingsRegistryService,
  settingsService,
} from '@src/registry/contracts/settings'
import {
  type UserFeaturesRegistryService,
  userFeaturesService,
} from '@src/registry/contracts/userFeatures'
import { viewportScreenshotService } from '@src/registry/contracts/viewportScreenshot'
import {
  provideWasmPromise,
  wasmPromiseFacet,
} from '@src/registry/contracts/wasm'
import {
  type ZdsPluginActivationSetting,
  zdsPluginActivationSettingsFacet,
} from '@src/registry/createZdsPlugin'
import {
  appRegistryOverridesSlot,
  coreRegistryItems,
} from '@src/registry/registry'
import {
  slot as createSlot,
  factory as defineFactory,
  type Extension,
  plugins,
  provide,
  Registry,
} from 'plankton'
import type { SnapshotFrom } from 'xstate'

const appCommandsSlot = createSlot([], Symbol())
const appViewportScreenshotSlot = createSlot([], Symbol())
const activeWasmSlot = createSlot([], Symbol())
type AppRegistryOptions = {
  registryOverrides?: readonly Extension[]
}
function zookeeperReplayChangesProjectFileSet(
  replayFiles: readonly PreparedZookeeperPatchFileReplay[]
) {
  return replayFiles.some(
    (replayFile) =>
      replayFile.previousContent === null || replayFile.nextContent === null
  )
}
function getZookeeperReplayFallbackFilePath(
  project: ZDSProject,
  deletedPaths: Set<string>
) {
  const defaultFile = project.projectIORefSignal.value.default_file
  const candidates = [
    defaultFile,
    ...project.files.map((file) => file.path),
  ].filter((path, index, paths) => paths.indexOf(path) === index)
  return candidates.find((path) => path && !deletedPaths.has(path))
}

// The boot layer exposes the app for debugging and E2E tests.
declare global {
  interface Window {
    app: App
  }
}
export type AppAuthSystem = AuthRegistryService
export type AppCommandSystem = CommandSystemService
export type AppSettingsSystem = SettingsRegistryService
export type AppBillingSystem = BillingRegistryService
export type AppUserFeaturesSystem = UserFeaturesRegistryService
export type AppLayoutSystem = LayoutService
export type AppRegistrySystem = Registry

/** All of the subsystems needed to run the ZDS app */
export interface AppSubsystems {
  wasmPromise: Promise<ModuleType>
  auth: AppAuthSystem
  machineManager: MachineManager
  rustContext: RustContext
  engineCommandManager: ConnectionManager
  commands: AppCommandSystem
  settings: AppSettingsSystem
  billing: AppBillingSystem
  userFeatures: AppUserFeaturesSystem
  layout: AppLayoutSystem
  registry: AppRegistrySystem
  registryReady?: Promise<void>
}
export class App implements AppSubsystems {
  public get fileOperations(): FileOperationsRegistryService {
    return this.registry.required(fileOperationsService)
  }
  declare readonly interactionPerformance?: InteractionPerformanceService
  public get projectSession(): ProjectSessionService {
    return this.registry.required(projectSession)
  }
  public get projectSignal(): Signal<ZDSProject | undefined> {
    return this.projectSession.project
  }
  public get currentProjectLibraryIdSignal(): Signal<string | undefined> {
    return this.projectSession.currentProjectLibraryId
  }
  get project() {
    return this.projectSession.getProject()
  }
  set project(newProject: ZDSProject | undefined) {
    this.projectSession.setProject(newProject)
  }
  singletons: ReturnType<typeof this.buildSingletons>
  /**
   * THE bundle of WASM, a cornerstone of our app. We use this for:
   * - settings parse/unparse
   * - KCL parsing, execution, linting, and LSP
   *
   * Access this through `kclManager.wasmInstance`, not directly.
   */
  wasmPromise: Promise<ModuleType>
  /** Auth system. Use `send` method to act with auth. */
  auth: AppAuthSystem
  /** Machines to send models to print or cut on the local network */
  machineManager: MachineManager
  /** The command system for the app */
  commands: AppCommandSystem
  /** The settings system for the application */
  settings: AppSettingsSystem
  /** The engine connection management system */
  engineCommandManager: ConnectionManager
  /** A reloadable wrapper library around the WASM module */
  rustContext: RustContext
  /** The billing system for the application */
  billing: AppBillingSystem
  /** Feature flags available to the authenticated user */
  userFeatures: AppUserFeaturesSystem
  /** The layout system for the application */
  layout: AppLayoutSystem
  /** The registry system for the application */
  registry: AppRegistrySystem
  get projectOperations() {
    return this.registry.required(projectOperationsService)
  }
  get projectLibraries() {
    return this.registry.required(projectLibrariesService)
  }
  private activeWasmInstance: ModuleType | undefined
  private unsubscribeFromActiveWasmInstance: (() => void) | undefined
  constructor(subsystems: AppSubsystems) {
    this.wasmPromise = subsystems.wasmPromise
    this.auth = subsystems.auth
    this.engineCommandManager = subsystems.engineCommandManager
    this.rustContext = subsystems.rustContext
    this.machineManager = subsystems.machineManager
    this.billing = subsystems.billing
    this.commands = subsystems.commands
    this.settings = subsystems.settings
    this.layout = subsystems.layout
    this.registry = subsystems.registry
    this.registryWork = subsystems.registryReady ?? Promise.resolve()
    if (import.meta.env.VITE_INTERACTION_PERFORMANCE === '1') {
      this.interactionPerformance = this.registry.required(
        interactionPerformanceService
      )
    }
    this.userFeatures = subsystems.userFeatures
    this.syncAppCommands()
    this.commands.actor.send({
      type: 'Set userFeatures',
      data: this.userFeatures,
    })
    this.auth.actor.subscribe(this.syncUserFeaturesFromAuth)
    this.userFeatures.actor.subscribe(this.syncKclRuntimeFlags)
    let previous = this.userFeatures.actor.getSnapshot().context.featureIds
    this.userFeatures.actor.subscribe(({ context: { featureIds } }) => {
      if (
        previous.size === featureIds.size &&
        [...featureIds].every((id) => previous.has(id))
      ) {
        return
      }
      previous = featureIds
      // Feature gates may still be removing views owned by a plugin.
      this.queueRegistry(() => waitForProjectShellSettled(this.registry))
      this.syncAppCommands()
      this.syncPluginSettingsFromCurrent()
    })
    this.unsubscribeFromActiveWasmInstance = onActiveWasmInstance(
      this.setActiveWasmInstance
    )
    const startupWasmPromise = this.wasmPromise
    void startupWasmPromise
      .then((instance) => {
        if (this.wasmPromise === startupWasmPromise) {
          return this.setActiveWasmInstance(instance)
        }
      })
      .catch(reportRejection)
    this.syncUserFeaturesFromAuth(this.auth.actor.getSnapshot())
    this.singletons = this.buildSingletons()
    this.settings.actor.subscribe(this.syncPluginSettings)
    this.syncPluginSettingsFromCurrent()
  }

  /**
   * The default app subsystems during normal runtime.
   * Useful if you want to manipulate, spy, or mock some subsystems in an App instance.
   */
  static getDefaultSystems({
    registryOverrides = [],
  }: AppRegistryOptions = {}) {
    const appRegistry = new Registry()
    const registryReady = appRegistry.configure([
      activeWasmSlot,
      createSlot([...registryOverrides], appRegistryOverridesSlot.key),
      defineFactory({
        ...appCommandsSlot,
        create: () => ({
          items: [],
        }),
      }),
      defineFactory({
        ...appViewportScreenshotSlot,
        create: () => ({
          items: [],
        }),
      }),
      createSlot([], engineSceneRuntimeExtensionsSlot.key),
      ...coreRegistryItems,
    ])
    void registryReady.catch(reportRejection)
    const wasmPromise =
      appRegistry.get(wasmPromiseFacet) ??
      Promise.reject(new Error('Missing WASM promise registry value.'))
    const auth = appRegistry.required(authService)
    const machineManager = appRegistry.required(machineManagerService).manager
    const userFeatures = appRegistry.required(userFeaturesService)
    const commands = appRegistry.required(commandSystemService)
    const settings = appRegistry.required(settingsService)
    const billing = appRegistry.required(billingService)
    const layout = appRegistry.required(layoutService)
    layout.get()
    const engineCommandManager = appRegistry.required(
      engineConnectionService
    ).manager
    const rustContext = appRegistry.required(rustContextService).context
    return {
      wasmPromise,
      auth,
      engineCommandManager,
      rustContext,
      machineManager,
      commands,
      settings,
      billing,
      userFeatures,
      layout,
      registry: appRegistry,
      registryReady,
    }
  }

  /** Instantiate an App with all the default subsystems */
  static fromDefaults(): App {
    const defaults = App.getDefaultSystems()
    return new App(defaults)
  }

  /**
   * Instantiate an App with some non-default subsystems.
   * Useful for testing, spying, or mocking subsystems (such as WASM in unit tests).
   */
  static fromProvided(
    provided: Partial<ReturnType<typeof App.getDefaultSystems>> &
      AppRegistryOptions = {}
  ) {
    const { registryOverrides, ...subsystems } = provided
    const defaults = App.getDefaultSystems({
      registryOverrides,
    })
    const combined = Object.assign(defaults, subsystems)
    return new App(combined)
  }
  private fileRouteLoadGeneration = 0
  beginFileRouteLoad(signal: AbortSignal) {
    const generation = ++this.fileRouteLoadGeneration
    return () => {
      if (signal.aborted || generation !== this.fileRouteLoadGeneration) {
        // Navigation models cancelled loads as rejected AbortErrors.
        // eslint-disable-next-line suggest-no-throw/suggest-no-throw
        throw new DOMException('Superseded file route load', 'AbortError')
      }
    }
  }
  async openProject(
    projectIORef: Project,
    assertCurrent: () => void = () => {}
  ) {
    const ownedProject = await projectWithLibraryOwnership(
      projectIORef,
      this.settings.get().app.libraries.current
    )
    assertCurrent()
    const outgoingEditor = this.project?.executingEditor.peek()
    if (outgoingEditor) {
      await outgoingEditor.stopExecutionForProjectSwitch()
      assertCurrent()
    }
    const projectIORefSignal = signal(ownedProject)
    const nextProject = await ZDSProject.open(projectIORefSignal, this)
    assertCurrent()
    this.disposeProjectHistoryExtensions?.()
    // We only ever allow one project to be open at a time in the app,
    // so we gotta clean up after ourselves and close any open project.
    this.project?.close()
    this.project = nextProject

    // These extensions make global project operations un/redoable.
    this.disposeProjectHistoryExtensions = effect(() => {
      const project = this.project
      const executingEditor = project?.executingEditor.value
      if (!project || !executingEditor) {
        return
      }
      const disposeFSHistory = buildFSHistoryExtension(
        {
          fileOperations: this.fileOperations,
          projectSession: this.projectSession,
          projectLibraries: this.projectLibraries,
        },
        executingEditor
      )
      const disposeZookeeperHistory = buildZookeeperHistoryExtension({
        fileOperations: this.fileOperations,
        kclManager: executingEditor,
        onCurrentFileDelete: async (deletedPaths) => {
          const fallbackPath = getZookeeperReplayFallbackFilePath(
            project,
            deletedPaths
          )
          if (!fallbackPath) {
            return Promise.reject(
              new Error(
                'Cannot replay this Zookeeper edit because no fallback KCL file is available.'
              )
            )
          }
          await project.openEditor(fallbackPath, executingEditor)
        },
        onActiveFileRestore: async (restoredPath, restoredContents) => {
          await project.openEditor(
            restoredPath,
            executingEditor,
            restoredContents
          )
        },
        onProjectFilesReplay: async (replayFiles) => {
          await project.syncReplayedFilesToRust(replayFiles)
          if (zookeeperReplayChangesProjectFileSet(replayFiles)) {
            this.projectLibraries.refreshProjects().catch(reportRejection)
          }
        },
      })
      return () => {
        disposeFSHistory()
        disposeZookeeperHistory()
      }
    })
    return this.project
  }
  private disposeProjectHistoryExtensions: (() => void) | undefined = undefined
  private hasStoppedSubsystems = false
  private stopSubsystems() {
    if (this.hasStoppedSubsystems) {
      return
    }
    this.hasStoppedSubsystems = true
    this.registry.optional(projectSessionService)?.closeProject()
    this.closeLegacyProject()
    this.singletons.kclManager.close()
    this.unsubscribeFromActiveWasmInstance?.()
    this.unsubscribeFromActiveWasmInstance = undefined
  }
  closeProject() {
    this.registry.optional(projectSessionService)?.suspend()
    this.closeLegacyProject()
  }
  closeLegacyProject() {
    this.disposeProjectHistoryExtensions?.()
    this.disposeProjectHistoryExtensions = undefined
    this.project?.close()
    this.project = undefined
  }
  syncUserFeaturesFromAuth = (
    snapshot: SnapshotFrom<typeof this.auth.actor>
  ) => {
    if (snapshot.matches('loggedIn')) {
      this.userFeatures.send({
        type: UserFeaturesTransition.Load,
        token: snapshot.context.token,
      })
      return
    }
    if (snapshot.matches('loggedOut')) {
      this.userFeatures.send({
        type: UserFeaturesTransition.Clear,
      })
    }
  }
  setActiveWasmInstance = async (wasmInstance: ModuleType) => {
    if (this.hasStoppedSubsystems) {
      return
    }
    this.activeWasmInstance = wasmInstance
    this.syncKclRuntimeFlags()
    const wasmPromise = Promise.resolve(wasmInstance)
    this.wasmPromise = wasmPromise
    this.queueRegistry(() =>
      this.registry.replace(activeWasmSlot, [
        provideWasmPromise(() => wasmPromise),
      ])
    )
    await this.registryReady
  }
  syncKclRuntimeFlags = () => {
    if (!this.activeWasmInstance) {
      return
    }
    setKclRuntimeFlagsOnWasm(this.activeWasmInstance, this.userFeatures)
  }
  getCreateProjectLibraryTargets = () => {
    const libraryTypes = this.registry.get(projectLibraryTypesFacet)
    const settings = getOnlySettingsFromContext(
      this.settings.actor.getSnapshot().context
    )
    const libraries = projectLibrariesFromSettings(
      settings.app.libraries.current,
      libraryTypes
    )
    const targets = libraries.flatMap((library) => {
      const createProject = getProjectLibraryCreateProjectOperation(
        libraryTypes.get(library.type),
        library
      )
      return createProject
        ? [
            {
              library,
              createProject,
            },
          ]
        : []
    })

    // Configured libraries exist but none can create a project — the user would
    // see an actionless Home. This should not happen (the cloud and directory
    // types are always-on); surface it rather than silently returning nothing.
    if (targets.length === 0 && libraries.length > 0) {
      console.warn(
        'No project library can create projects; the configured libraries have no available createProject handler.'
      )
    }
    return targets
  }
  syncAppCommands = () => {
    this.queueRegistry(() =>
      this.registry.replace(appCommandsSlot, [
        [
          ...createAuthCommands({
            authActor: this.auth.actor,
          }).map(provideCommand),
          provideCommand(
            createImportProjectCommand({
              notifications: {
                loading: (message) =>
                  this.registry.required(notificationsService).loading(message),
              },
              getTargets: this.getCreateProjectLibraryTargets,
              cloudAccount: () =>
                this.auth.isLoggedIn.peek()
                  ? (this.auth.user.peek()?.id ?? this.auth.token.peek())
                  : undefined,
              currentLibraryId: () => this.currentProjectLibraryIdSignal.value,
            })
          ),
          ...createProjectCommands({
            navigateToProject: (address) =>
              this.registry
                .required(routerService)
                .navigate(projectRoute(address)),
            projectOperations: this.projectOperations,
            projectSession: this.projectSession,
            projectLibraries: this.projectLibraries,
            getCurrentProjectDirectoryName: () =>
              this.settings.actor.getSnapshot().context.currentProject?.name,
            getCurrentProjectPath: () =>
              this.settings.actor.getSnapshot().context.currentProject?.path,
            getCurrentProjectLibraryId: () =>
              this.currentProjectLibraryIdSignal.value,
            getDefaultProjectUnits: () =>
              this.settings.actor
                .getSnapshot()
                .context.modeling.defaultUnit.getFallback('project'),
            getProjectLibraries: () =>
              projectLibrariesFromSettings(
                this.settings.actor.getSnapshot().context.app.libraries.current,
                this.registry.get(projectLibraryTypesFacet)
              ),
            getCreateProjectLibraryTargets: this.getCreateProjectLibraryTargets,
            workspaceNavigation: () =>
              this.registry.optional(workspaceTabsService)
                ? this.registry.optional(routerService)?.navigate
                : undefined,
            getHomeProjectActions: () =>
              this.registry.required(homeProjectActionsService),
            getProjectCatalogEntries: () =>
              this.registry.get(projectCatalogEntriesFacet),
          }).map(provideCommand),
        ],
      ])
    )
  }
  syncPluginSettingsFromCurrent = () => {
    this.syncPluginSettings(this.settings.actor.getSnapshot())
  }
  private getPluginActivationSettingValue = (
    snapshot: SnapshotFrom<typeof this.settings.actor>,
    activationSetting: {
      category: string
      settingName: string
    }
  ) => {
    return (
      snapshot.context as unknown as Record<
        string,
        | Record<
            string,
            | {
                current?: unknown
                user?: unknown
              }
            | undefined
          >
        | undefined
      >
    )[activationSetting.category]?.[activationSetting.settingName]
  }
  private getPluginActivationPlatform = () => {
    if (typeof window === 'undefined') {
      return undefined
    }
    return window.electron ? 'desktop' : 'web'
  }
  private hasPluginActivationFeature = (
    activationSetting: ZdsPluginActivationSetting | undefined
  ) => {
    const feature = activationSetting?.featurePolicy?.feature
    if (!feature) {
      return true
    }
    return userFeaturesContextHas(
      this.userFeatures.actor.getSnapshot().context,
      feature,
      false
    )
  }

  /**
   * Apply declarative plugin activation policy after settings have settled.
   *
   * Static plugin defaults stay deterministic during registry startup. Runtime
   * policy can then opt feature-flagged users into plugins at the user setting
   * level, while preserving explicit opt-outs unless a plugin declares that it is
   * required infrastructure on the current platform.
   */
  private maybeApplyPluginActivationPolicy = (
    snapshot: SnapshotFrom<typeof this.settings.actor>,
    pluginActivationSettings: Map<string, ZdsPluginActivationSetting>
  ) => {
    if (!snapshot.matches('idle')) {
      return false
    }
    const platform = this.getPluginActivationPlatform()
    for (const activationSetting of pluginActivationSettings.values()) {
      const featurePolicy = activationSetting.featurePolicy
      if (!featurePolicy?.defaultEnabled) {
        continue
      }
      const settingValue = this.getPluginActivationSettingValue(
        snapshot,
        activationSetting
      )
      if (!settingValue || settingValue.current === true) {
        continue
      }
      if (!this.hasPluginActivationFeature(activationSetting)) {
        continue
      }
      const forceEnabled =
        platform !== undefined &&
        featurePolicy.forceEnabledOnPlatform === platform &&
        !isPlaywright()
      if (isPlaywright() && !forceEnabled) {
        continue
      }
      if (!forceEnabled && settingValue.user !== undefined) {
        continue
      }
      this.settings.actor.send({
        type: `set.${activationSetting.category}.${activationSetting.settingName}`,
        data: {
          level: 'user',
          value: true,
        },
      } as never)
      return true
    }
    return false
  }

  readonly failedPluginLoads = signal<ReadonlySet<string>>(new Set())

  /**
   * Keep plugin runtime state aligned with the persisted settings model.
   *
   * Settings stay the source of truth. Plugin toggle services are an imperative
   * projection of settled settings, and activation policy is applied here so
   * plugins do not mutate settings while the registry graph is being built.
   */

  /**
   * Build the world!
   */
  buildSingletons() {
    // TODO: Remove this and make the app handle no executing editor,
    // so we don't need to stub with empty strings
    const kclManager = new KclManager('', '', {
      project: computed(() => this.project?.projectIORefSignal.value),
      fileOperations: this.fileOperations,
      textFileIO: this.projectSession.textFileIO,
      modelingReady: () => this.project?.modelingReady ?? Promise.resolve(),
      projectSession: this.projectSession,
      settings: this.settings.actor,
      kclExecutionSettings: this.registry.required(kclExecutionSettingsService),
      wasmInstancePromise: this.wasmPromise,
      commandBar: this.commands.actor,
      projectPath: signal(''),
      engineCommandManager: this.engineCommandManager,
      rustContext: this.rustContext,
      userFeatures: this.userFeatures,
      keymap: this.registry.required(keymapService),
    })
    this.queueRegistry(() =>
      this.registry.replace(appViewportScreenshotSlot, [
        [
          provide(viewportScreenshotService, {
            capture: () =>
              takeViewportScreenshot(kclManager.sceneInfra.localRenderer),
          }),
        ],
      ])
    )
    this.registry.required(lspService).attachKclManager(kclManager)
    return {
      kclManager,
    }
  }
  private registryWork: Promise<void> = Promise.resolve()

  /** Wait until graph changes triggered by earlier graph changes also finish. */
  get registryReady(): Promise<void> {
    const current = this.registryWork
    return current.then(() =>
      current === this.registryWork ? undefined : this.registryReady
    )
  }
  private queueRegistry(update: () => Promise<void>): void {
    const next = this.registryWork.then(async () => {
      if (!this.hasStoppedSubsystems) {
        await update()
      }
    })
    this.registryWork = next.catch(reportRejection)
  }
  private shutdown?: Promise<void>

  /** Stop producers, finish queued graph changes, then await owned resource cleanup. */
  dispose(): Promise<void> {
    if (this.shutdown) {
      return this.shutdown
    }
    this.stopSubsystems()
    this.shutdown = Promise.all([
      this.registryReady,
      this.singletons.kclManager.waitForFileSaves(),
    ])
      .then(() => this.registry.dispose())
      .finally(() => {
        // Registry-owned consumers release their command subscriptions before the
        // actors stop. The final stop also covers explicitly supplied subsystems.
        this.settings.actor.stop()
        this.commands.actor.stop()
        this.auth.actor.stop()
        this.billing.actor.stop()
        this.userFeatures.actor.stop()
      })
    return this.shutdown
  }
  /**
   * Keep plugin runtime state aligned with the persisted settings model.
   *
   * Settings stay the source of truth. Plugin toggle services are an imperative
   * projection of settled settings, and activation policy is applied here so
   * plugins do not mutate settings while the registry graph is being built.
   */
  syncPluginSettings = (snapshot: SnapshotFrom<typeof this.settings.actor>) => {
    const pluginActivationSettings = new Map(
      this.registry
        .get(zdsPluginActivationSettingsFacet)
        .map((setting) => [setting.pluginId, setting])
    )
    if (!snapshot.matches('idle')) {
      return
    }
    if (
      this.maybeApplyPluginActivationPolicy(snapshot, pluginActivationSettings)
    ) {
      return
    }
    return this.queueRegistry(async () => {
      const activePluginIds: string[] = []
      const failedLoads = new Set<string>()
      for (const plugin of this.registry.get(plugins)) {
        const activationSetting = pluginActivationSettings.get(plugin.id)
        if (!activationSetting) {
          continue
        }
        const settingValue = this.getPluginActivationSettingValue(
          snapshot,
          activationSetting
        )
        const settingDesiredActive = settingValue?.current
        if (typeof settingDesiredActive !== 'boolean') {
          continue
        }
        const desiredActive =
          settingDesiredActive &&
          (!activationSetting.featurePolicy?.disableWithoutFeature ||
            this.hasPluginActivationFeature(activationSetting))
        if (desiredActive) {
          activePluginIds.push(plugin.id)
        }
        const toggle = this.registry.required(plugin.service)
        if (toggle.active.value === desiredActive) {
          continue
        }
        if (desiredActive) {
          try {
            await toggle.enable()
            // Newly mounted feature gates may publish their own registry changes.
            await waitForProjectShellSettled(this.registry)
          } catch (error) {
            failedLoads.add(plugin.id)
            reportRejection(error)
          }
          continue
        }
        await toggle.disable().catch(reportRejection)
      }
      if (failedLoads.size || this.failedPluginLoads.peek().size) {
        this.failedPluginLoads.value = failedLoads
      }
      const syncActivePlugins =
        typeof window !== 'undefined'
          ? window.electron?.pluginIpc.syncActivePlugins
          : undefined
      if (syncActivePlugins) {
        await syncActivePlugins(activePluginIds).catch(reportRejection)
      }
    })
  }

  disposeAsync() {
    return this.dispose()
  }
}
