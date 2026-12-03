import {
  computed,
  effect,
  type ReadonlySignal,
  signal,
} from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import { Spinner } from '@src/components/Spinner'
import env, { getEnvironmentNameFromEnv } from '@src/env'
import type { KclManager } from '@src/lang/KclManager'
import type { BillingRegistryService } from '@src/lib/billing'
import { observations as billingObservations } from '@src/lib/billing/registry/contract'
import { DefaultLayoutPaneID } from '@src/lib/layout/configs/default'
import { observations as layoutObservations } from '@src/lib/layout/registry/contract'
import { AreaType, type AreaTypeComponentProps } from '@src/lib/layout/types'
import { getOpenPanes } from '@src/lib/layout/utils'
import { getFileRoute } from '@src/lib/paths'
import {
  DIRECTORY_PROJECT_LIBRARY_TYPE,
  projectLibrariesFromSettings,
} from '@src/lib/projectLibraries'
import type { ZDSProject } from '@src/lib/projectSession'
import { ZookeeperProjectDrawer } from '@src/lib/zookeeper/components/ZookeeperProjectDrawer'
import { zookeeperQuickPromptService } from '@src/lib/zookeeper/registry/contract'
import type {
  ZookeeperSessionController,
  ZookeeperSessionControllerDependencies,
} from '@src/lib/zookeeper/registry/controller'
import { makeProjectZookeeperConversationStore } from '@src/lib/zookeeper/zookeeperConversationStore'
import { zookeeperPromptRunningSignal } from '@src/lib/zookeeper/zookeeperPromptState'
import {
  type AuthRegistryService,
  observations as authObservations,
} from '@src/registry/contracts/auth'
import {
  type FileOperationsRegistryService,
  observations as fileOperationsObservations,
  type ProjectOperationsService,
} from '@src/registry/contracts/fileOperations'
import {
  type HomeProjectEntry,
  observations as homeProjectsObservations,
} from '@src/registry/contracts/homeProjects'
import { layoutAreaLibraryFacet } from '@src/registry/contracts/layout'
import {
  type ProjectSessionService,
  observations as projectSessionObservations,
} from '@src/registry/contracts/projectSession'
import {
  type SettingsRegistryService,
  observations as settingsObservations,
} from '@src/registry/contracts/settings'
import { observations as routerObservations } from '@src/registry/contracts/router'
import {
  contribute,
  factory as defineFactory,
  type Factory,
  provide,
} from 'plankton'
import { lazy, type ReactNode, Suspense } from 'react'

const ZookeeperConversationPaneWrapper = lazy(async () => {
  const { ZookeeperConversationPaneWrapper } = await import(
    '@src/lib/zookeeper/components/ZookeeperConversationPaneWrapper'
  )
  return {
    default: ZookeeperConversationPaneWrapper,
  }
})
type ZookeeperRuntime = ReturnType<typeof createZookeeperRuntime>
type ZookeeperRuntimeServices = {
  auth: ReadonlySignal<AuthRegistryService | undefined>
  billing: ReadonlySignal<BillingRegistryService | undefined>
  fileOperations: ReadonlySignal<FileOperationsRegistryService | undefined>
  libraryProjects?: ReadonlySignal<readonly HomeProjectEntry[]>
  projectSession: ReadonlySignal<ProjectSessionService | undefined>
  settings: ReadonlySignal<SettingsRegistryService | undefined>
  projectOperations: ReadonlySignal<ProjectOperationsService | undefined>
}
type ZookeeperSessionControllerModule = {
  createZookeeperSessionController: (
    deps: ZookeeperSessionControllerDependencies
  ) => ZookeeperSessionController
}
type ZookeeperActivation = {
  apiToken: string
  controller?: ZookeeperSessionController
  kclManager: KclManager
  project: ReadonlySignal<ZDSProject | undefined>
  projectId: string | undefined
  projectPath: string
}
const loadZookeeperSessionController = () =>
  import('@src/lib/zookeeper/registry/controller')
const CONTROLLER_LOAD_RETRY_DELAY_MS = 1_000
const pendingSessionDisposals = new Map<string, Promise<void>>()
const pendingEditorDisposals = new WeakMap<KclManager, Promise<void>>()
function trackSessionDisposal(
  projectPath: string,
  kclManager: KclManager,
  disposal: Promise<void>
) {
  pendingSessionDisposals.set(projectPath, disposal)
  pendingEditorDisposals.set(kclManager, disposal)
  const finish = () => {
    if (pendingSessionDisposals.get(projectPath) === disposal) {
      pendingSessionDisposals.delete(projectPath)
    }
    if (pendingEditorDisposals.get(kclManager) === disposal) {
      pendingEditorDisposals.delete(kclManager)
    }
  }
  void disposal.then(finish, (error: unknown) => {
    console.error('Failed to finish stopping the Zookeeper session.', error)
    finish()
  })
}
async function waitForDisposals(disposals: readonly Promise<void>[]) {
  const failures = (await Promise.allSettled(disposals)).flatMap((result) =>
    result.status === 'rejected' ? [result.reason] : []
  )
  if (failures.length === 1) {
    return Promise.reject(failures[0])
  }
  if (failures.length > 1) {
    return Promise.reject(
      new AggregateError(
        failures,
        'One or more Zookeeper sessions failed to stop.'
      )
    )
  }
}
export function createZookeeperRuntime(
  services: ZookeeperRuntimeServices,
  loadController: () => Promise<ZookeeperSessionControllerModule> = loadZookeeperSessionController
) {
  const session = signal<ZookeeperSessionController | undefined>(undefined)
  const currentZdsProject = computed(
    () => services.projectSession.value?.project.value
  )
  const currentProject = computed(
    () => currentZdsProject.value?.projectIORefSignal?.value
  )
  const readOnly = computed(() => {
    const project = currentProject.value
    if (!project) return false
    const storage = services.projectSession.value?.storageFor(project.path)
    return storage?.readOnly?.value === true
  })
  let activation: ZookeeperActivation | undefined
  let disposed = false
  let stopObserver: (() => void) | undefined
  let waitingForDisposal: Promise<void> | undefined
  let controllerLoadRetry: ReturnType<typeof setTimeout> | undefined
  let runtimeDisposal: Promise<void> | undefined
  const controllerDisposals = new Set<Promise<void>>()
  const disposeController = (
    controller: ZookeeperSessionController,
    projectPath: string,
    kclManager: KclManager
  ) => {
    const disposal = controller.dispose()
    controllerDisposals.add(disposal)
    trackSessionDisposal(projectPath, kclManager, disposal)
    const finish = () => controllerDisposals.delete(disposal)
    void disposal.then(finish, finish)
  }
  const scheduleControllerLoadRetry = () => {
    if (controllerLoadRetry !== undefined) {
      return
    }
    controllerLoadRetry = setTimeout(() => {
      controllerLoadRetry = undefined
      reconcile()
    }, CONTROLLER_LOAD_RETRY_DELAY_MS)
  }
  const deactivate = () => {
    const previous = activation
    activation = undefined
    session.value = undefined
    if (previous?.controller) {
      disposeController(
        previous.controller,
        previous.projectPath,
        previous.kclManager
      )
    }
  }
  const waitForSessionDisposal = (
    projectPath: string,
    kclManager: KclManager | null | undefined
  ) => {
    const disposal =
      pendingSessionDisposals.get(projectPath) ??
      (kclManager ? pendingEditorDisposals.get(kclManager) : undefined)
    if (!disposal) {
      waitingForDisposal = undefined
      return false
    }
    if (waitingForDisposal !== disposal) {
      waitingForDisposal = disposal
      const finishWaiting = () => {
        if (waitingForDisposal === disposal) {
          waitingForDisposal = undefined
          reconcile()
        }
      }
      void disposal.then(finishWaiting, finishWaiting)
    }
    return true
  }
  const reconcile = () => {
    if (disposed) {
      return
    }
    if (readOnly.value) {
      deactivate()
      return
    }
    const auth = services.auth.value
    const billing = services.billing.value
    const fileOperations = services.fileOperations.value
    const settings = services.settings.value
    const projectOperations = services.projectOperations.value
    const projectSession = services.projectSession.value
    const project = currentZdsProject.value
    const projectRef = project?.projectIORefSignal?.value
    const projectPath = projectRef?.path
    const settingsProjectPath =
      settings?.actor.getSnapshot().context.currentProject?.path
    const settingsProjectId = settings?.current.value.meta.id.current
    const settingsMatchProject = settingsProjectPath === projectPath
    // Settings can lead the project signal during navigation, while folder
    // metadata can lag. Keep an active session stable until their paths agree.
    const projectId = settingsMatchProject
      ? settingsProjectId
      : activation?.projectPath === projectPath
        ? activation?.projectId
        : undefined
    const kclManager = project?.executingEditor?.value
    const executingFile = project?.executingFileEntry?.value
    const editorReady =
      kclManager !== null &&
      kclManager !== undefined &&
      Boolean(executingFile?.path) &&
      kclManager.path === executingFile?.path
    const apiToken = auth?.token.value ?? ''
    const isLoggedIn = auth?.isLoggedIn.value ?? false
    if (
      activation &&
      (activation.projectPath !== projectPath ||
        activation.projectId !== projectId ||
        (kclManager !== null &&
          kclManager !== undefined &&
          activation.kclManager !== kclManager))
    ) {
      deactivate()
    }
    const currentActivation = activation
    if (
      currentActivation &&
      currentActivation.projectPath === projectPath &&
      currentActivation.projectId === projectId
    ) {
      if (!isLoggedIn) {
        deactivate()
        return
      }
      if (currentActivation.apiToken !== apiToken) {
        currentActivation.apiToken = apiToken
        currentActivation.controller?.updateAuthToken(apiToken)
      }
      return
    }
    if (projectPath && waitForSessionDisposal(projectPath, kclManager)) {
      return
    }
    if (
      !projectPath ||
      !kclManager ||
      !editorReady ||
      !settingsMatchProject ||
      !isLoggedIn ||
      !apiToken.trim() ||
      !billing ||
      !fileOperations ||
      !projectOperations ||
      !projectSession
    ) {
      return
    }
    const next: ZookeeperActivation = {
      apiToken,
      kclManager,
      project: currentZdsProject,
      projectId,
      projectPath,
    }
    activation = next
    void loadController()
      .then(({ createZookeeperSessionController }) => {
        if (disposed || activation !== next) {
          return
        }
        const controller = createZookeeperSessionController({
          apiToken: next.apiToken,
          billing,
          conversationStore: makeProjectZookeeperConversationStore(
            fileOperations,
            next.projectPath,
            getEnvironmentNameFromEnv(env())
          ),
          fileOperations,
          libraryProjects: services.libraryProjects,
          kclManager: next.kclManager,
          project: next.project,
          projectId: next.projectId,
          projectPath: next.projectPath,
          projectOperations,
          session: projectSession,
        })
        if (disposed || activation !== next) {
          disposeController(controller, next.projectPath, next.kclManager)
          return
        }
        next.controller = controller
        session.value = controller
      })
      .catch((error: unknown) => {
        if (disposed || activation !== next) {
          return
        }
        activation = undefined
        console.error('Failed to start the Zookeeper session.', error)
        scheduleControllerLoadRetry()
      })
  }
  const observe = () => {
    if (disposed || stopObserver) {
      return
    }
    stopObserver = effect(reconcile)
  }

  // Runtime services are installed after registry items are flattened.
  queueMicrotask(observe)
  return {
    currentProject,
    readOnly,
    session,
    dispose() {
      if (runtimeDisposal) {
        return runtimeDisposal
      }
      disposed = true
      stopObserver?.()
      clearTimeout(controllerLoadRetry)
      deactivate()
      runtimeDisposal = waitForDisposals([
        ...controllerDisposals,
        ...(waitingForDisposal ? [waitingForDisposal] : []),
      ])
      return runtimeDisposal
    },
  }
}
function ZookeeperPaneLoading({
  layout,
  onClose,
}: Pick<AreaTypeComponentProps, 'layout' | 'onClose'>) {
  return (
    <LayoutPanel
      title={layout.label}
      id={`${layout.id}-pane`}
      className="border-none"
    >
      <LayoutPanelHeader
        id={layout.id}
        icon="sparkles"
        title="Zookeeper"
        onClose={onClose}
      />
      <output className="flex flex-1 flex-col items-center justify-center text-primary">
        <Spinner />
        <p className="mt-4 text-base">Starting Zookeeper...</p>
      </output>
    </LayoutPanel>
  )
}
export function ZookeeperPaneOutlet({
  layout,
  onClose,
  runtime,
}: AreaTypeComponentProps & {
  runtime: ZookeeperRuntime
}) {
  useSignals()
  const project = runtime.currentProject.value
  const controller = runtime.session.value
  const projectPath = project?.path
  const pane =
    projectPath && runtime.readOnly.value
      ? { readOnlyProjectPath: projectPath }
      : controller && controller.projectPath === projectPath
        ? { controller }
        : undefined
  const fallback = <ZookeeperPaneLoading layout={layout} onClose={onClose} />
  if (!pane) return fallback
  return (
    <Suspense fallback={fallback}>
      <ZookeeperConversationPaneWrapper
        layout={layout}
        onClose={onClose}
        {...pane}
      />
    </Suspense>
  )
}
export const zookeeperRuntimeRegistryItem: Factory = defineFactory({
  dependencies: {
    layout: layoutObservations,
    auth: authObservations,
    billing: billingObservations,
    fileOperations: fileOperationsObservations,
    homeProjects: homeProjectsObservations,
    projectSession: projectSessionObservations,
    router: routerObservations,
    settings: settingsObservations,
  },
  key: 'zookeeper.runtime',
  create: ({
    layout: layoutInputs,
    auth: authInputs,
    billing: billingInputs,
    fileOperations: fileOperationsInputs,
    homeProjects: homeProjectsInputs,
    projectSession: projectSessionInputs,
    router: routerInputs,
    settings: settingsInputs,
  }) => {
    const layout = computed(() => layoutInputs.layoutService.current.value)
    const libraryProjects = computed(() => {
      const settings = settingsInputs.settingsService.current.value
      const directoryLibraryIds = new Set(
        projectLibrariesFromSettings(
          settings?.current.value.app.libraries.current ?? []
        )
          .filter(({ type }) => type === DIRECTORY_PROJECT_LIBRARY_TYPE)
          .map(({ id }) => id)
      )
      return homeProjectsInputs.homeProjectEntriesFacet.value.filter(
        (project) =>
          Boolean(project.localProjectPath) &&
          project.libraryIds?.some((id) => directoryLibraryIds.has(id))
      )
    })
    const runtime = createZookeeperRuntime({
      auth: computed(() => authInputs.authService.current.value),
      billing: computed(() => billingInputs.billingService.current.value),
      fileOperations: computed(
        () => fileOperationsInputs.fileOperationsService.current.value
      ),
      libraryProjects,
      projectSession: computed(
        () => projectSessionInputs.projectSession.current.value
      ),
      settings: computed(() => settingsInputs.settingsService.current.value),
      projectOperations: computed(
        () => fileOperationsInputs.projectOperationsService.current.value
      ),
    })
    const PaneOutlet = (props: AreaTypeComponentProps) => (
      <ZookeeperPaneOutlet {...props} runtime={runtime} />
    )
    const ProjectDrawer = ({ paneToggle }: { paneToggle: ReactNode }) => {
      useSignals()
      const actions = homeProjectsInputs.homeProjectActionsService.current.value
      const fileOperations =
        fileOperationsInputs.fileOperationsService.current.value
      const router = routerInputs.routerService.current.value
      if (!actions || !fileOperations || !router) return paneToggle
      return (
        <ZookeeperProjectDrawer
          paneToggle={paneToggle}
          activeProjectPath={runtime.currentProject.value?.path}
          projects={homeProjectsInputs.homeProjectEntriesFacet.value}
          actions={actions}
          fileOperations={fileOperations}
          onOpenProject={async (project, active) => {
            if (active) {
              layout.peek()?.openPane(DefaultLayoutPaneID.Zookeeper)
              return
            }
            const result = await actions.open(project)
            if (result?.defaultFile) {
              layout.peek()?.openPane(DefaultLayoutPaneID.Zookeeper)
              await router.navigate(getFileRoute(result.defaultFile))
            }
          }}
        />
      )
    }
    const pendingPrompt = signal<{
      id: string
      file: string
      prompt: string
      fromKey: string
    }>()
    const areaLibrary = computed(() => {
      const layoutSystem = layout.value
      const isOpen =
        layoutSystem !== undefined &&
        getOpenPanes({
          rootLayout: layoutSystem.signal.value,
        }).includes(DefaultLayoutPaneID.Zookeeper)
      return {
        [AreaType.Zookeeper]: {
          hide: () => false,
          shortcut: 'Ctrl + T',
          cssClassOverrides: {
            button:
              'bg-ml-green pressed:bg-transparent dark:!text-chalkboard-100 hover:dark:!text-inherit dark:pressed:!text-inherit',
          },
          icon:
            !isOpen && zookeeperPromptRunningSignal.value
              ? ('loading' as const)
              : undefined,
          Component: PaneOutlet,
          RightToolbar: ProjectDrawer,
        },
      }
    })
    return {
      items: [
        contribute(layoutAreaLibraryFacet, () => areaLibrary.value),
        provide(zookeeperQuickPromptService, {
          async openWithPrompt(file, prompt) {
            const router = routerInputs.routerService.required()
            const request = {
              id: crypto.randomUUID(),
              file,
              prompt,
              fromKey: router.getLocation().key,
            }
            pendingPrompt.value = request
            try {
              await router.navigate(getFileRoute(file), {
                state: { zookeeperQuickPrompt: request.id },
              })
            } catch (error) {
              if (pendingPrompt.peek() === request)
                pendingPrompt.value = undefined
              return Promise.reject(error)
            }
          },
        }),
      ],
      start: () =>
        effect(() => {
          const request = pendingPrompt.value
          const location =
            routerInputs.routerService.current.value?.location.value
          if (!request || !location || location.key === request.fromKey) return
          const state: unknown = location.state
          if (
            typeof state !== 'object' ||
            state === null ||
            !('zookeeperQuickPrompt' in state) ||
            state.zookeeperQuickPrompt !== request.id
          ) {
            pendingPrompt.value = undefined
            return
          }
          const project =
            projectSessionInputs.projectSession.current.value?.project.value
          const controller = runtime.session.value
          if (
            !controller ||
            controller.projectPath !== runtime.currentProject.value?.path ||
            project?.executingFileEntry?.value?.path !== request.file
          ) {
            return
          }
          pendingPrompt.value = undefined
          layout.peek()?.openPane(DefaultLayoutPaneID.Zookeeper)
          const mode = settingsInputs.settingsService.current
            .peek()
            ?.current.peek().app.zookeeperMode
          controller.sendOrQueue(
            request.prompt,
            mode?.project ?? mode?.user,
            []
          )
        }),
      dispose: () => runtime.dispose(),
    }
  },
})
