import { personalStorage } from '@src/lib/resources/registry/personal'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import fsZds from '@src/lib/fs-zds'
import {
  firstPromptKey,
  problemPrompt,
  binaryProblemPrompt,
} from '@src/lib/zookeeper/composerDrafts'
import { openAndRevealArea } from '@src/lib/workspaces/automation'
import {
  type ChatSelection,
  homeComposerPrompts,
} from '@src/lib/zookeeper/registry/composer'
import { observeService } from '@src/registry/inputs'
import { composerDraftService } from '@src/lib/zookeeper/registry/drafts'
import { syncProjectEdits } from '@src/lib/zookeeper/syncProjectEdits'
import { editorsService } from '@src/lib/editors/registry/contract'
import { notificationsService } from '@src/lib/notifications/registry/contract'
import { editorSaveService } from '@src/lib/save/registry/contract'
import {
  type OpenProjectSession,
  observations as shellObservations,
} from '@src/lib/projectSession/next/contract'
import { matchesChatProject } from '@src/lib/zookeeper/registry/chatNavigation'
import { projectPaneData } from '@src/lib/projectSession/next/projectPaneData'
import { zookeeperArea } from '@src/lib/zookeeper/registry/area'
import { workspaceVisibilityService } from '@src/lib/workspaces/registry/visibility'
import { createProjectConnections } from '@src/lib/zookeeper/registry/projectConnections'
import { createReasoningModes } from '@src/lib/zookeeper/reasoningModes'
import { zookeeperPaneButton } from '@src/lib/zookeeper/paneStyle'
import { useSignals } from '@preact/signals-react/runtime'
import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import { Spinner } from '@src/components/Spinner'
import { useProjectThumbnailUrl } from '@src/hooks/useProjectThumbnailUrl'
import { DefaultLayoutPaneID } from '@src/lib/layout/configs/default'
import { observations as layoutObservations } from '@src/lib/layout/registry/contract'
import { AreaType, type AreaTypeComponentProps } from '@src/lib/layout/types'
import { getOpenPanes } from '@src/lib/layout/utils'
import { projectRoute } from '@src/lib/navigation/paths'
import { zookeeperPromptRunningSignal } from '@src/lib/zookeeper/zookeeperPromptState'
import {
  defineEngineSceneViewExtension,
  engineSceneViewExtensionsFacet,
} from '@src/registry/contracts/engineScene'
import {
  layoutAreaLibraryFacet,
  layoutPaneToolbarsFacet,
} from '@src/registry/contracts/layout'
import { observations as routerObservations } from '@src/lib/navigation/registry/contract'
import { createConversationSelection } from '@src/lib/zookeeper/registry/conversationSelection'
import { summarizePrompt } from '@src/lib/zookeeper/conversationStatus'
import {
  computed,
  effect,
  type ReadonlySignal,
  signal,
} from '@preact/signals-core'
import env, {
  getEnvironmentNameFromEnv,
  onEnvironmentDomainChange,
} from '@src/env'
import { getProjectInfo } from '@src/lib/desktop'
import { getRelativePathIfContained } from '@src/lib/paths'
import type { Project } from '@src/lib/project'
import { readTextFile } from '@src/lib/fileSystem/readTextFile'
import { getProjectIdFromProjectTomlContents } from '@src/lib/projectTomlMetadata'
import {
  observations as homeProjectObservations,
  type HomeProjectActionsService,
  type HomeProjectEntry,
} from '@src/registry/contracts/homeProjects'
import { reportRejection } from '@src/lib/trap'
import { createConversationCatalog } from '@src/lib/zookeeper/conversationCatalog'
import { createConversationReplays } from '@src/lib/zookeeper/conversationReplay'
import {
  addConversationReplayCandidates,
  conversationProjectPath,
  createProjectConversationOverviews,
  listProjectConversations,
} from '@src/lib/zookeeper/registry/projectConversations'
import type { ZookeeperSessionEditor } from '@src/lib/zookeeper/editorCapabilities'
import type { BillingRegistryService } from '@src/lib/billing'
import {
  DIRECTORY_PROJECT_LIBRARY_TYPE,
  projectLibrariesFromSettings,
} from '@src/lib/projectLibraries'
import type {
  ZookeeperSessionController,
  LegacyZookeeperSessionControllerDependencies,
} from '@src/lib/zookeeper/registry/controller'
import { makeProjectZookeeperConversationStore } from '@src/lib/zookeeper/zookeeperConversationStore'
import {
  ProjectWriteLocks,
  type ProjectWriteLease,
} from '@src/lib/zookeeper/projectWriteLocks'
import {
  type AuthRegistryService,
  observations as authObservations,
} from '@src/lib/auth/registry/contract'
import {
  type FileOperationsRegistryService,
  observations as fileOperationsObservations,
  type ProjectOperationsService,
} from '@src/registry/contracts/fileOperations'
import {
  type ProjectSessionService,
  observations as projectSessionObservations,
} from '@src/registry/contracts/projectSession'
import {
  type SettingsRegistryService,
  observations as settingsObservations,
} from '@src/registry/contracts/settings'
import {
  factory as defineFactory,
  contribute,
  provide,
  type Factory,
} from 'plankton'
import {
  ZOOKEEPER_PROJECT_DRAWER,
  zookeeperHomeService,
  type HomePrompt,
  zookeeperQuickPromptService,
  projectConnectionsService,
  conversationKey,
  type PreparingQuickPrompt,
  type ConversationAction,
  type ZookeeperHomeService,
} from '@src/lib/zookeeper/registry/contract'
import { lazy, type PropsWithChildren, Suspense } from 'react'
import { v4 as uuidv4 } from 'uuid'
import { observations as billingObservations } from '@src/lib/billing/registry/contract'
const ZookeeperConversationPaneWrapper = lazy(async () => {
  const { ZookeeperConversationPaneWrapper } = await import(
    '@src/lib/zookeeper/components/ZookeeperConversationPaneWrapper'
  )
  return {
    default: ZookeeperConversationPaneWrapper,
  }
})
const ZookeeperProjectDrawer = lazy(async () => {
  const { ZookeeperProjectDrawer } = await import(
    '@src/lib/zookeeper/components/ZookeeperProjectDrawer'
  )
  return { default: ZookeeperProjectDrawer }
})

function ProjectSwitchThumbnail({
  project,
  fileOperations,
}: {
  project: HomeProjectEntry
  fileOperations: FileOperationsRegistryService
}) {
  const url = useProjectThumbnailUrl(
    project.thumbnail,
    conversationProjectPath(project),
    fileOperations
  )
  if (!url) return null
  return (
    <img
      key={url}
      src={url}
      alt=""
      className="absolute inset-0 size-full object-contain blur"
      onError={(event) => {
        event.currentTarget.hidden = true
      }}
    />
  )
}
type ZookeeperRuntime = ReturnType<typeof createZookeeperRuntime>
type ZookeeperRuntimeServices = {
  shellPath?: ReadonlySignal<string | undefined>
  notifications?: LegacyZookeeperSessionControllerDependencies['notifications']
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
    deps: LegacyZookeeperSessionControllerDependencies
  ) => ZookeeperSessionController
}
type ZookeeperActivation = {
  apiToken: string
  controller?: ZookeeperSessionController
  kclManager: ZookeeperSessionEditor
  projectId: string | undefined
  projectName: string
  projectPath: string
  projectSettingsPath?: string
  ready?: Promise<void>
  sending?: number
  rebindTarget?: ZookeeperSessionEditor
  writeLease: ProjectWriteLease
}
export type ZookeeperSessionEntry = {
  controller: ZookeeperSessionController
  projectName: string
  projectPath: string
}
const loadZookeeperSessionController = () =>
  import('@src/lib/zookeeper/registry/controller')
const CONTROLLER_LOAD_RETRY_DELAY_MS = 1_000
const pendingSessionDisposals = new Map<string, Promise<void>>()
const pendingEditorDisposals = new WeakMap<
  ZookeeperSessionEditor,
  Promise<void>
>()
const projectWriteLocks = new ProjectWriteLocks()
function trackSessionDisposal(
  projectPath: string,
  kclManager: ZookeeperSessionEditor,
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
  const catalog = createConversationCatalog()
  const active = signal<ZookeeperActivation>()
  const accountId = computed(() => {
    const auth = services.auth.value
    return auth?.isLoggedIn.value ? auth.user.value?.id : undefined
  })
  const reasoningModes = computed(() =>
    accountId.value ? createReasoningModes() : undefined
  )
  const sessions = signal<readonly ZookeeperSessionEntry[]>([])
  const sessionEntry = computed(() => {
    const activation = active.value
    return (
      activation &&
      sessions.value.find(
        (entry) => entry.projectPath === activation.projectPath
      )
    )
  })
  const session = computed(() => sessionEntry.value?.controller)
  const preparingQuickPrompts = signal<
    ReadonlyMap<string, PreparingQuickPrompt>
  >(new Map())
  const projectModificationTimes = signal<ReadonlyMap<string, number>>(
    new Map()
  )
  const currentZdsProject = computed(
    () => services.projectSession.value?.project.value
  )
  const currentProject = computed(
    () => currentZdsProject.value?.projectIORefSignal?.value
  )
  const controllerServices = computed(() => {
    const billing = services.billing.value
    const fileOperations = services.fileOperations.value
    const projectOperations = services.projectOperations.value
    const projectSession = services.projectSession.value
    if (billing && fileOperations && projectOperations && projectSession) {
      return { billing, fileOperations, projectOperations, projectSession }
    }
  })
  const isReadOnly = (path: string) =>
    services.projectSession.value?.storageFor(path)?.readOnly?.value === true
  const readOnlyProject = computed(() => {
    const project = currentProject.value
    return project && isReadOnly(project.path) ? project : undefined
  })
  const activations = new Map<string, ZookeeperActivation>()
  let disposed = false
  let stopObserver: (() => void) | undefined
  let stopModificationObserver: (() => void) | undefined
  let previousEditor:
    | {
        projectPath: string
        filePath: string
        codeSignal: ReadonlySignal<string>
        code: string
      }
    | undefined
  let waitingForDisposal: Promise<void> | undefined
  let waitingForWriteLock: Promise<void> | undefined
  let controllerLoadRetry: ReturnType<typeof setTimeout> | undefined
  let runtimeDisposal: Promise<void> | undefined
  const controllerDisposals = new Set<Promise<void>>()
  const disposeController = (
    controller: ZookeeperSessionController,
    projectPath: string,
    kclManager: ZookeeperSessionEditor,
    writeLease: ProjectWriteLease
  ) => {
    const disposal = controller.dispose().finally(() => writeLease.release())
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
  const publishSessions = () => {
    sessions.value = [...activations.values()].flatMap((entry) =>
      entry.controller
        ? [
            {
              projectPath: entry.projectPath,
              projectName: entry.projectName,
              controller: entry.controller,
            },
          ]
        : []
    )
  }
  const deactivate = (previous: ZookeeperActivation) => {
    if (active.peek() === previous) active.value = undefined
    if (activations.get(previous.projectPath) !== previous) {
      return
    }
    activations.delete(previous.projectPath)
    publishSessions()
    if (previous.controller) {
      disposeController(
        previous.controller,
        previous.projectPath,
        previous.kclManager,
        previous.writeLease
      )
    } else {
      previous.writeLease.release()
    }
  }
  const deactivateAll = () => {
    for (const entry of [...activations.values()]) {
      deactivate(entry)
    }
  }
  const rebind = (
    entry: ZookeeperActivation,
    kclManager: ZookeeperSessionEditor
  ) => {
    active.value = entry
    if (!entry.controller || entry.rebindTarget === kclManager) {
      return
    }
    entry.rebindTarget = kclManager
    void entry.controller
      .rebindEditor(kclManager)
      .then(() => {
        if (disposed || activations.get(entry.projectPath) !== entry) {
          return
        }
        entry.kclManager = kclManager
        entry.rebindTarget = undefined
        reconcile()
      })
      .catch((error: unknown) => {
        if (activations.get(entry.projectPath) === entry) {
          entry.rebindTarget = undefined
          console.error('Failed to rebind the Zookeeper editor.', error)
        }
      })
  }
  const waitForSessionDisposal = (
    projectPath: string,
    kclManager: ZookeeperSessionEditor | null | undefined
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
  let sessionAccount: string | undefined
  const reconcile = () => {
    if (disposed) {
      return
    }
    if (accountId.value !== sessionAccount) {
      sessionAccount = accountId.value
      deactivateAll()
    }
    const auth = services.auth.value
    const dependencies = controllerServices.value
    const settings = services.settings.value
    const project = currentZdsProject.value
    const projectRef = project?.projectIORefSignal?.value
    const projectPath = projectRef?.path
    const activation = active.peek()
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
    if (!isLoggedIn) {
      deactivateAll()
      return
    }
    for (const entry of activations.values()) {
      if (isReadOnly(entry.projectPath)) {
        deactivate(entry)
      } else if (entry.apiToken !== apiToken) {
        entry.apiToken = apiToken
        entry.controller?.updateAuthToken(apiToken)
      }
    }
    if (readOnlyProject.value) {
      active.value = undefined
      return
    }
    if (activation && active.peek() === activation) {
      if (activation.projectPath !== projectPath) {
        active.value = undefined
      } else if (activation.projectId !== projectId) {
        deactivate(activation)
      } else if (!kclManager || activation.kclManager === kclManager) {
        return
      } else if (editorReady && activation.controller) {
        rebind(activation, kclManager)
        return
      } else {
        deactivate(activation)
      }
    }
    if (projectPath && waitForSessionDisposal(projectPath, kclManager)) {
      return
    }
    if (
      !projectPath ||
      !kclManager ||
      !editorReady ||
      !settingsMatchProject ||
      !apiToken.trim() ||
      !dependencies
    ) {
      return
    }
    const previous = activations.get(projectPath)
    if (previous) {
      if (previous.projectId === projectId) {
        if (previous.kclManager !== kclManager && previous.controller) {
          rebind(previous, kclManager)
        } else {
          active.value = previous
        }
        return
      }
      deactivate(previous)
      if (waitForSessionDisposal(projectPath, kclManager)) {
        return
      }
    }
    const writeLease = projectWriteLocks.acquire(projectPath)
    if (writeLease instanceof Error) {
      if (!waitingForWriteLock) {
        waitingForWriteLock = projectWriteLocks.whenAvailable(projectPath)
        void waitingForWriteLock.then(() => {
          waitingForWriteLock = undefined
          reconcile()
        })
      }
      return
    }
    const next: ZookeeperActivation = {
      apiToken,
      kclManager,
      projectId,
      projectName: projectRef.title?.trim() || projectRef.name,
      projectPath,
      writeLease,
    }
    active.value = next
    initialize(next, dependencies, projectRef)
  }
  const initialize = (
    next: ZookeeperActivation,
    {
      billing,
      fileOperations,
      projectOperations,
      projectSession,
    }: NonNullable<typeof controllerServices.value>,
    projectReference: Project,
    background?: LegacyZookeeperSessionControllerDependencies['background']
  ) => {
    const { projectPath } = next
    activations.set(projectPath, next)
    next.ready = loadController()
      .then(({ createZookeeperSessionController }) => {
        if (disposed || activations.get(projectPath) !== next) {
          return
        }
        const controller = createZookeeperSessionController({
          accountId,
          reasoningModes: reasoningModes.peek(),
          notifications: services.notifications,
          canResumeConversation: catalog.canResume,
          apiToken: next.apiToken,
          renderBackgroundThumbnail: async (projectPath, token, signal) => {
            const settings = services.settings.peek()
            if (!settings || signal.aborted) return
            const { renderProjectThumbnail } = await import(
              '@src/lib/zookeeper/registry/renderProjectThumbnail'
            )
            return renderProjectThumbnail({
              projectPath,
              token,
              signal,
              settings,
              fileOperations,
              wasm: next.kclManager.wasmInstancePromise,
            })
          },
          background,
          billing,
          conversationStore: makeProjectZookeeperConversationStore(
            fileOperations,
            next.projectPath,
            getEnvironmentNameFromEnv(env()),
            next.projectSettingsPath
          ),
          fileOperations,
          libraryProjects: services.libraryProjects,
          kclManager: next.kclManager,
          project: currentZdsProject,
          projectId: next.projectId,
          projectReference,
          projectOperations,
          session: projectSession,
        })
        if (disposed || activations.get(projectPath) !== next) {
          disposeController(
            controller,
            next.projectPath,
            next.kclManager,
            next.writeLease
          )
          return
        }
        next.controller = controller
        publishSessions()
      })
      .catch((error: unknown) => {
        if (disposed || activations.get(projectPath) !== next) {
          return
        }
        deactivate(next)
        console.error('Failed to start the Zookeeper session.', error)
        if (!background) scheduleControllerLoadRetry()
      })
  }

  function cancelPreparingQuickPrompt(key: string) {
    const preparing = new Map(preparingQuickPrompts.peek())
    if (!preparing.delete(key)) return false
    preparingQuickPrompts.value = preparing
    return true
  }

  function cancelConversation(entry: HomeProjectEntry, conversationId: string) {
    const path = conversationProjectPath(entry)
    if (!path) return new Error('This conversation is not available.')
    if (cancelPreparingQuickPrompt(conversationKey(path, conversationId)))
      return
    const controller = activations.get(path)?.controller
    if (controller?.cancelQueuedQuickPrompt(conversationId)) return
    if (
      !controller ||
      controller.currentConversationId.peek() !== conversationId
    )
      return new Error('This conversation is not connected.')
    controller.cancel()
  }

  async function runConversationAction(
    entry: HomeProjectEntry,
    conversationId: string,
    kclManager: ZookeeperSessionEditor,
    action: ConversationAction,
    projectActions: Pick<HomeProjectActionsService, 'open'> | undefined
  ): Promise<Error | undefined> {
    const path = conversationProjectPath(entry)
    if (!path) return new Error('Could not load this project.')
    const key = conversationKey(path, conversationId)
    if (preparingQuickPrompts.peek().has(key))
      return new Error('This conversation is already starting.')

    const auth = services.auth.peek()
    const dependencies = controllerServices.peek()
    const apiToken = auth?.token.peek()
    if (disposed || !auth?.isLoggedIn.peek() || !apiToken || !dependencies) {
      return new Error('Zookeeper is not available right now.')
    }
    const { fileOperations, projectSession } = dependencies
    const token = Symbol()
    preparingQuickPrompts.value = new Map(preparingQuickPrompts.peek()).set(
      key,
      {
        token,
        summary:
          action.type === 'prompt' ? summarizePrompt(action.prompt) : undefined,
      }
    )
    const isPreparing = () =>
      preparingQuickPrompts.peek().get(key)?.token === token
    const send = async (target: ZookeeperActivation) => {
      target.sending = (target.sending ?? 0) + 1
      try {
        await target.ready
        if (!isPreparing()) return new Error('Quick prompt canceled.')
        if (isReadOnly(target.projectPath))
          return new Error('This project is not available for editing.')
        if (!target.controller)
          return new Error('Could not connect to this conversation.')
        return target.controller.runConversationAction(conversationId, action)
      } finally {
        target.sending--
        if (!target.sending) publishSessions()
      }
    }
    try {
      const existing = activations.get(path)
      if (existing) return await send(existing)

      // Library providers resolve the storage location and mount remote files.
      // Opening the editor is a separate operation owned by the router.
      const opened = await projectActions?.open(entry)
      const projectPath = opened?.localProjectPath ?? path
      if (!opened) return new Error('Could not load this project.')
      const project = await getProjectInfo(
        fileOperations,
        projectPath,
        await kclManager.wasmInstancePromise,
        {
          readOnly: !projectSession
            .storageFor(projectPath)
            .writeAvailability.peek().writable,
        }
      )
      if (!project.default_file || !project.readWriteAccess)
        return new Error('This project is not available for editing.')
      if (entry.remoteProjectId) project.cloudProjectId = entry.remoteProjectId
      if (entry.projectSettingsPath) {
        if (!getRelativePathIfContained(projectPath, entry.projectSettingsPath))
          return new Error('The project settings file is outside the project.')
        project.projectId = getProjectIdFromProjectTomlContents(
          await readTextFile(fileOperations, entry.projectSettingsPath)
        )
      }
      if (!project.projectId)
        return new Error('This project has no saved identity.')

      const conversationStore = makeProjectZookeeperConversationStore(
        fileOperations,
        projectPath,
        getEnvironmentNameFromEnv(env()),
        entry.projectSettingsPath
      )
      const { ids: history } = await conversationStore.readHistory(
        project.projectId
      )
      if (!history.includes(conversationId))
        return new Error('This conversation is not available in the project.')
      if (disposed || !auth.isLoggedIn.peek() || auth.token.peek() !== apiToken)
        return new Error('Zookeeper is not available right now.')
      const alreadyStarted = activations.get(projectPath)
      if (alreadyStarted) return await send(alreadyStarted)

      if (!isPreparing()) return new Error('Quick prompt canceled.')
      const writeLease = projectWriteLocks.acquire(projectPath)
      if (writeLease instanceof Error) return writeLease
      const next: ZookeeperActivation = {
        apiToken,
        kclManager,
        projectId: project.projectId,
        projectName: entry.title?.trim() || project.name,
        projectPath,
        projectSettingsPath: entry.projectSettingsPath,
        writeLease,
      }
      initialize(next, dependencies, project, { conversationId, history })
      return await send(next)
    } catch (error) {
      return error instanceof Error ? error : new Error(String(error))
    } finally {
      if (isPreparing()) cancelPreparingQuickPrompt(key)
    }
  }
  const observe = () => {
    if (disposed || stopObserver) {
      return
    }
    const stopLegacy = effect(reconcile)
    const stopModes = effect(() => {
      const modes = reasoningModes.value
      return () => modes?.dispose()
    })
    const stopHandoff = effect(() => {
      const path = services.shellPath?.value
      if (!path) return
      const session = sessions.value.find((item) => item.projectPath === path)
      if (!session || session.controller.hasPendingWork.value) return
      // Sending can enqueue another turn before the controller becomes idle.
      queueMicrotask(() => {
        const entry = activations.get(path)
        if (
          entry &&
          entry.controller === session.controller &&
          services.shellPath?.peek() === path &&
          !entry.sending &&
          !session.controller.hasPendingWork.peek()
        )
          deactivate(entry)
      })
    })
    stopObserver = () => {
      stopModes()
      stopHandoff()
      stopLegacy()
    }
    stopModificationObserver = effect(() => {
      const project = currentZdsProject.value
      const projectPath = project?.projectIORefSignal?.value.path
      const filePath = project?.executingFileEntry?.value?.path
      const codeSignal = project?.executingEditor?.value?.codeSignal
      if (!projectPath || !filePath || !codeSignal) {
        previousEditor = undefined
        return
      }
      const code = codeSignal.value
      if (
        previousEditor?.projectPath === projectPath &&
        previousEditor.filePath === filePath &&
        previousEditor.codeSignal === codeSignal &&
        previousEditor.code !== code
      ) {
        const times = new Map(projectModificationTimes.peek())
        times.set(projectPath, Date.now())
        projectModificationTimes.value = times
      }
      previousEditor = { projectPath, filePath, codeSignal, code }
    })
  }

  return {
    accountId,
    catalog,
    reasoningModes,
    currentProject,
    readOnlyProject,
    readOnly: computed(() => readOnlyProject.value !== undefined),
    projectModificationTimes,
    session,
    sessionEntry,
    sessions,
    preparingQuickPrompts,
    cancelConversation,
    runConversationAction,
    start: observe,
    dispose() {
      if (runtimeDisposal) {
        return runtimeDisposal
      }
      disposed = true
      stopObserver?.()
      stopModificationObserver?.()
      clearTimeout(controllerLoadRetry)
      deactivateAll()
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
  runtime: Pick<ZookeeperRuntime, 'currentProject' | 'readOnly' | 'session'>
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
/** Home and the drawer share history, live controllers and the selected chat.
 * Their lifetime is independent of which pane is visible. */
const conversationDirectory = defineFactory({
  dependencies: {
    collection: personalStorage,
    composer: observeService(homeComposerPrompts),
    auth: authObservations,
    layout: layoutObservations,
    shell: shellObservations,
    editors: observeService(editorsService),
    saving: observeService(editorSaveService),
    visibility: observeService(workspaceVisibilityService),
    notifications: observeService(notificationsService),

    billing: billingObservations,
    homeProjects: homeProjectObservations,
    fileOperations: fileOperationsObservations,
    projectSession: projectSessionObservations,
    settings: settingsObservations,
  },
  key: 'zookeeper.conversationDirectory',
  create: ({
    collection,
    composer,
    auth: authInputs,
    layout: layoutInputs,
    shell,
    editors,
    saving,
    visibility,
    notifications,
    billing: billingInputs,
    homeProjects: homeProjectInputs,
    fileOperations: fileOperationsInputs,
    projectSession: projectSessionInputs,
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
      return homeProjectInputs.homeProjectEntriesFacet.value.filter(
        (project) =>
          Boolean(project.localProjectPath) &&
          project.libraryIds?.some((id) => directoryLibraryIds.has(id))
      )
    })
    const runtime = createZookeeperRuntime({
      notifications: notifications.current,
      shellPath: computed(
        () =>
          shell.projectSessionService.current.value?.currentProject.value
            ?.contents.path
      ),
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
      projectOperations: computed(() => {
        const operations =
          fileOperationsInputs.projectOperationsService.current.value
        const buffers = editors.current.value
        const save = saving.current.value
        return operations && buffers && save
          ? syncProjectEdits(
              operations,
              () =>
                shell.projectSessionService.current
                  .peek()
                  ?.currentSession.peek(),
              buffers,
              save
            )
          : operations
      }),
    })
    const connections = createProjectConnections(
      projectWriteLocks,
      runtime.reasoningModes,
      notifications.current,
      runtime.catalog.canResume
    )
    const shellProject = computed(() => {
      const projects = shell.projectSessionService.current.value
      const project = projects?.currentProject.value
      return projects && project
        ? projectPaneData(project, projects.listFiles())
        : undefined
    })
    const currentProject = computed(
      () => shellProject.value ?? runtime.currentProject.value
    )
    const setPaneOpen = (open: boolean) => {
      if (shellProject.peek()) {
        visibility.current.peek()?.setOpen(zookeeperArea, open)
      } else if (isPaneOpen.peek() !== open) {
        layout.peek()?.togglePane(DefaultLayoutPaneID.Zookeeper)
      }
    }
    const presentation = signal<{
      activePath?: () => string | undefined
      controller: ZookeeperSessionController
      opening?: OpenProjectSession
    }>()
    const projectController = computed(() => presentation.value?.controller)
    const selection = createConversationSelection(
      computed(() => projectController.value ?? runtime.session.value)
    )
    const { accountId, catalog } = runtime
    let stopCatalog: (() => void) | undefined
    let stopEnvironment: (() => void) | undefined
    const refreshCatalog = () => {
      const auth = authInputs.authService.current.value
      if (!auth || !accountId.value) {
        catalog.clear()
        return
      }
      void catalog
        .load(auth.token.value)
        .then((error) => {
          if (error) reportRejection(error)
        })
        .catch(reportRejection)
    }
    const resources = collection('zookeeper')
    const overviews = createProjectConversationOverviews()
    const replays = createConversationReplays()
    const environment = signal(getEnvironmentNameFromEnv(env()) ?? '')
    const projectConversationInputs = (path: string) => ({
      path,
      controller:
        connections.forPath(path) ??
        runtime.sessions.value.find((entry) => entry.projectPath === path)
          ?.controller,
      savedIds: overviews.entries.value.get(path),
      catalog: catalog.entries.value,
      replays: replays.entries.value,
      preparingPrompts: runtime.preparingQuickPrompts.value,
    })
    const home: ZookeeperHomeService = {
      reasoningModes: runtime.reasoningModes,
      history: {
        hasMore: catalog.hasMore,
        loading: catalog.loading,
        loadMore: catalog.loadMore,
        observeProjects: overviews.observe,
        discovering: overviews.discovering,
      },
      conversationsFor(project) {
        const path = conversationProjectPath(project)
        if (!path) return []
        return listProjectConversations(
          projectConversationInputs(path),
          replays.pending.value
        )
      },
      cancelConversation(project, id) {
        const path = conversationProjectPath(project)
        const controller = path && connections.forPath(path)
        if (controller && controller.currentConversationId.peek() === id) {
          controller.cancel()
          return
        }
        return runtime.cancelConversation(project, id)
      },
      runConversationAction: async (project, id, getEditor, action) => {
        const path = conversationProjectPath(project)
        const controller = path && connections.forPath(path)
        if (controller) return controller.runConversationAction(id, action)
        return runtime.runConversationAction(
          project,
          id,
          getEditor(),
          action,
          homeProjectInputs.homeProjectActionsService.current.value
        )
      },
      selectConversation(projectPath, conversationId) {
        selection.selectConversation(projectPath, conversationId)
        setPaneOpen(true)
      },
      setPaneOpen,
    }
    let stopOverviews: (() => void) | undefined
    let stopReplays: (() => void) | undefined
    let stopSelection: (() => void) | undefined
    let stopConnections: (() => void) | undefined
    const isPaneOpen = computed(() => {
      if (shellProject.value)
        return visibility.current.value?.isOpen(zookeeperArea.id) ?? false
      const node = layout.value?.signal.value
      return (
        node !== undefined &&
        getOpenPanes({ rootLayout: node }).includes(
          DefaultLayoutPaneID.Zookeeper
        )
      )
    })
    return {
      exports: {
        runtime,
        home,
        selection,
        projectController,
        visibility,
        shell,
        auth: authInputs.authService,
        presentation,
        accountId,
        composer,
        opening: computed(
          () => shell.projectSessionService.current.value?.currentSession.value
        ),
        currentProject,
        shellProject,
        isPaneOpen,
      },
      start: () => {
        runtime.start()
        let previousAccount: string | undefined
        stopConnections = effect(() => {
          const account = accountId.value
          const token = authInputs.authService.current.value?.token.value
          if (previousAccount !== account) composer.current.peek()?.reset()
          if (!account || previousAccount !== account) connections.clear()
          previousAccount = account
          if (account) connections.updateToken(token ?? '')
        })
        stopSelection = selection.start()
        stopCatalog = effect(refreshCatalog)
        stopOverviews = effect(() => {
          const personal = resources.value
          overviews.refresh({
            directory:
              personal &&
              personal.accountId === accountId.value &&
              personal.environment === environment.value
                ? personal.directory
                : undefined,
            projects: homeProjectInputs.homeProjectEntriesFacet.value,
            files: fileOperationsInputs.fileOperationsService.current.value,
            environment: environment.value,
            account: accountId.value,
          })
        })
        stopReplays = effect(() => {
          const auth = authInputs.authService.current.value
          const account = accountId.value
          if (!auth || !account) {
            replays.clear()
            return
          }
          const recent = !!composer.current.value
          const candidates = new Map<string, number>()
          for (const path of overviews.entries.value.keys()) {
            addConversationReplayCandidates(
              candidates,
              projectConversationInputs(path),
              // Recent Chats lists every loaded summary. Don't discover unloaded history.
              recent ? catalog.entries.value.size : 3
            )
          }
          replays.refresh(
            JSON.stringify([account, environment.value]),
            auth.token.value,
            candidates
          )
        })
        stopEnvironment = onEnvironmentDomainChange(() => {
          connections.clear()
          environment.value = getEnvironmentNameFromEnv(env()) ?? ''
          refreshCatalog()
        })
      },
      items: [
        provide(zookeeperHomeService, home),
        provide(projectConnectionsService, connections),
      ],
      dispose: () => {
        stopCatalog?.()
        stopEnvironment?.()
        stopOverviews?.()
        stopReplays?.()
        stopSelection?.()
        stopConnections?.()
        overviews.clear()
        replays.clear()
        catalog.clear()
        return waitForDisposals([connections.dispose(), runtime.dispose()])
      },
    }
  },
})

export const zookeeperRuntimeRegistryItem: Factory = defineFactory({
  key: 'zookeeper.runtime',
  dependencies: {
    directory: conversationDirectory,
    drafts: observeService(composerDraftService),
    router: routerObservations,
    homeProjects: homeProjectObservations,
    fileOperations: fileOperationsObservations,
    projectSession: projectSessionObservations,
    settings: settingsObservations,
  },
  create: ({
    directory,
    drafts,
    router: routerInputs,
    homeProjects: homeProjectInputs,
    fileOperations: fileOperationsInputs,
    projectSession: projectSessionInputs,
    settings: settingsInputs,
  }) => {
    const {
      runtime,
      home,
      selection,
      projectController,
      presentation,
      accountId,
      composer,
      opening,
      currentProject,
      shellProject,
      isPaneOpen,
    } = directory
    const PaneOutlet = (props: AreaTypeComponentProps) => (
      <ZookeeperPaneOutlet {...props} runtime={runtime} />
    )
    const projectSwitch = signal<{
      project: HomeProjectEntry
      conversationId?: string
    }>()
    let openingRequest: symbol | undefined
    let drawerNavigationId: string | undefined
    async function openWorkspaceProject(
      project: HomeProjectEntry,
      conversationId?: string
    ) {
      const path = conversationProjectPath(project)
      if (!path) return
      const token = Symbol()
      openingRequest = token
      cancelDestination()
      if (path === shellProject.peek()?.path) {
        home.selectConversation(path, conversationId)
        return
      }
      const router = routerInputs.routerService.required()
      const origin = router.selection.peek().key
      const result = await homeProjectInputs.homeProjectActionsService
        .required()
        .open(project)
      if (
        !result ||
        openingRequest !== token ||
        router.selection.peek().key !== origin
      )
        return
      await navigateToConversation(
        projectRoute(result.address),
        result.localProjectPath ?? path,
        { type: 'select', conversationId }
      )
    }
    async function openLegacyProject(
      project: HomeProjectEntry,
      conversationId?: string
    ) {
      const path = conversationProjectPath(project)
      if (!path) return
      const previous = projectSwitch.peek()
      if (previous?.project.id === project.id) {
        previous.conversationId = conversationId
        return
      }
      if (!previous && path === runtime.currentProject.peek()?.path) {
        home.selectConversation(path, conversationId)
        return
      }
      const router = routerInputs.routerService.required()
      const originKey = router.selection.peek().key
      const previousNavigationId = drawerNavigationId
      const session = projectSessionInputs.projectSession.required()
      const outgoingProject = session.project.peek()
      const outgoingEditor = outgoingProject?.executingEditor.peek()
      const outgoingFile = outgoingEditor?.path
      const request = { project, conversationId }
      projectSwitch.value = request
      try {
        const stoppingOutgoingExecution = outgoingEditor
          ?.stopExecutionForProjectSwitch()
          .catch(reportRejection)
        const actions = homeProjectInputs.homeProjectActionsService.required()
        const result = await actions.open(project)
        if (!result?.defaultFile) return
        if (projectSwitch.peek() !== request) return
        const location = router.selection.peek()
        const state: unknown = location.state
        const followedPreviousSwitch =
          previousNavigationId !== undefined &&
          typeof state === 'object' &&
          state !== null &&
          'zookeeperProjectSwitch' in state &&
          state.zookeeperProjectSwitch === previousNavigationId
        if (location.key !== originKey && !followedPreviousSwitch) return

        const navigationId = uuidv4()
        drawerNavigationId = navigationId
        await router.navigate(projectRoute(result.address), {
          state: { zookeeperProjectSwitch: navigationId },
        })
        if (projectSwitch.peek() !== request) return
        const destination = session.project.peek()
        const destinationPath = result.localProjectPath ?? path
        if (destination?.path !== destinationPath) return
        const editor = destination.executingEditor.peek()
        if (
          destination === outgoingProject &&
          result.defaultFile === outgoingFile &&
          editor?.engineCommandManager.connection?.connected
        ) {
          // Returning to the already open file can reuse it without executing.
          await stoppingOutgoingExecution
          if (
            projectSwitch.peek() !== request ||
            session.project.peek() !== destination
          )
            return
          await editor.executeCode()
        }
        await editor?.sceneInfra.localRenderer?.modelLoadSettled
        if (
          projectSwitch.peek() === request &&
          session.project.peek() === destination
        )
          home.selectConversation(destinationPath, request.conversationId)
      } finally {
        if (projectSwitch.peek() === request) projectSwitch.value = undefined
      }
    }
    const projectSwitchOverlay = defineEngineSceneViewExtension({
      id: 'zookeeper.project-switch',
      zone: 'overlay',
      order: 100,
      Component: function ProjectSwitchOverlay() {
        useSignals()
        const request = projectSwitch.value
        if (!request) return null
        const fileOperations =
          fileOperationsInputs.fileOperationsService.current.value

        return (
          <div
            role="status"
            aria-label="Switching projects"
            className="absolute inset-0 z-50 grid place-items-center overflow-hidden bg-default text-primary"
          >
            {fileOperations && (
              <ProjectSwitchThumbnail
                key={request.project.id}
                project={request.project}
                fileOperations={fileOperations}
              />
            )}
            <Spinner aria-hidden="true" className="relative size-8" />
          </div>
        )
      },
    })
    const activeId = computed(() => {
      const controller = projectController.value ?? runtime.session.value
      return controller?.projectPath === currentProject.value?.path
        ? controller?.currentConversationId.value
        : undefined
    })
    const ProjectDrawer = ({ children }: PropsWithChildren) => (
      <Suspense fallback={children}>
        <ZookeeperProjectDrawer
          paneToggle={children}
          activeId={activeId}
          currentProject={currentProject}
          projectModificationTimes={runtime.projectModificationTimes}
          home={home}
          open={isPaneOpen}
          openProject={(project, conversationId) =>
            shellProject.peek()
              ? openWorkspaceProject(project, conversationId)
              : openLegacyProject(project, conversationId)
          }
          selectedKey={selection.selectedKey}
        />
      </Suspense>
    )
    // Home captures mode and attachments while composing. Plain prompts
    // follow the receiving project's current mode.
    function deliver(
      controller: ZookeeperSessionController,
      prompt: HomePrompt | string,
      attachments: File[] = [],
      initialTitle?: string
    ) {
      const mode = settingsInputs.settingsService.current.peek()?.current.peek()
        .app.zookeeperMode
      const message =
        typeof prompt === 'string'
          ? {
              text: prompt,
              mode: mode?.project ?? mode?.user,
              attachments,
              initialTitle,
            }
          : prompt
      try {
        const args = [message.text, message.mode, message.attachments] as const
        return message.initialTitle
          ? controller.sendOrQueue(...args, undefined, {
              initialTitle: message.initialTitle,
            })
          : controller.sendOrQueue(...args)
      } catch (error) {
        reportRejection(error)
        return false
      }
    }

    type Intent =
      | { type: 'select'; conversationId?: string }
      | {
          type: 'prompt'
          prompt: string
          attachments?: File[]
          initialTitle?: string
        }
      | {
          type: 'compose'
          prompt: HomePrompt
          selection: ChatSelection
          resolve: (accepted: boolean) => void
        }
    type Destination = {
      id: string
      projectPath: string
      intent: Intent
      fromKey?: string
      account: string | undefined
      opening?: OpenProjectSession
    }
    const pendingDestination = signal<Destination>()
    function cancelDestination() {
      const intent = pendingDestination.peek()?.intent
      pendingDestination.value = undefined
      if (intent?.type === 'compose') {
        composer.current.peek()?.cancel(intent.selection)
        intent.resolve(false)
      }
    }
    function navigateToConversation(
      href: string,
      projectPath: string,
      intent: Intent,
      state?: object
    ) {
      openingRequest = undefined
      cancelDestination()
      const router = routerInputs.routerService.required()
      const id = crypto.randomUUID()
      pendingDestination.value = {
        id,
        projectPath,
        intent,
        fromKey: router.selection.peek().key,
        account: accountId.peek(),
      }
      // A blocked router can outlive both the account and its files. Only retain
      // the request ID while waiting for navigation to finish.
      return navigate(id, href, state)
    }
    async function navigate(id: string, href: string, state?: object) {
      try {
        await routerInputs.routerService.required().navigate(href, {
          state: { ...state, zookeeperQuickPrompt: id },
        })
      } catch (error) {
        if (pendingDestination.peek()?.id === id) cancelDestination()
        return Promise.reject(error)
      }
    }
    const areaLibrary = computed(() => {
      return {
        [AreaType.Zookeeper]: {
          hide: () => false,
          shortcut: 'Ctrl + T',
          cssClassOverrides: {
            button: zookeeperPaneButton,
          },
          icon:
            !isPaneOpen.value && zookeeperPromptRunningSignal.value
              ? ('loading' as const)
              : undefined,
          Component: PaneOutlet,
        },
      }
    })
    function canAsk(session: OpenProjectSession) {
      return (
        session.project.value.metadata.readWriteAccess &&
        !!accountId.value &&
        presentation.value?.opening === session &&
        !!composer.current.value?.projectKey.value &&
        !!drafts.current.value
      )
    }
    function appendProblemDraft(
      session: OpenProjectSession,
      prompt: string,
      source?: { path: string | undefined }
    ) {
      const attached = presentation.peek()
      const path = session.project.peek().contents.path
      const key = composer.current.peek()?.projectKey.peek()
      const store = drafts.current.peek()?.current.peek()
      if (
        !canAsk(session) ||
        session.signal.aborted ||
        !attached ||
        opening.peek() !== session ||
        attached.controller.projectPath !== path ||
        (source && attached.activePath?.() !== source.path) ||
        !key ||
        (key !== firstPromptKey(path) &&
          key !==
            conversationKey(
              path,
              attached.controller.currentConversationId.peek()
            )) ||
        !store
      )
        return new Error('Connect Zookeeper to this project, then try again.')
      store.get(key).setText((text) => (text ? text + '\n\n' + prompt : prompt))
      return undefined
    }
    let stopDestination: (() => void) | undefined
    return {
      start: () => {
        stopDestination = effect(() => {
          const request = pendingDestination.value
          const location =
            routerInputs.routerService.current.value?.selection.value
          if (!request) return
          const { intent } = request
          if (
            !location ||
            request.account !== accountId.value ||
            (intent.type === 'compose' &&
              composer.current.value?.selection.value !== intent.selection)
          ) {
            cancelDestination()
            return
          }
          if (location.key === request.fromKey) return
          // Back to the original entry is a cancellation once we have left it.
          request.fromKey = undefined
          const state: unknown = location.state
          if (
            typeof state !== 'object' ||
            state === null ||
            !('zookeeperQuickPrompt' in state) ||
            state.zookeeperQuickPrompt !== request.id
          ) {
            cancelDestination()
            return
          }
          const controller = projectController.value
          if (intent.type === 'compose') {
            const current = opening.value
            // The loader opens the project before the router commits its URL.
            // An error page can commit that same URL without an opening.
            if (
              !current ||
              (request.opening && request.opening !== current) ||
              current.project.value.contents.path !== request.projectPath ||
              current.signal.aborted ||
              !current.project.value.metadata.readWriteAccess ||
              !matchesChatProject(
                current.project.value,
                intent.selection.project
              )
            ) {
              cancelDestination()
              return
            }
            request.opening = current
            const sessions = composer.current.value
            const finish = (accepted: boolean) => {
              if (!accepted)
                drafts.current
                  .peek()
                  ?.current.peek()
                  .restoreHomePrompt(intent.prompt)
              intent.resolve(accepted)
              home.setPaneOpen(true)
            }
            if (sessions?.failed.value === intent.selection) {
              pendingDestination.value = undefined
              return finish(false)
            }
            if (
              !controller ||
              presentation.value?.opening !== current ||
              controller.projectPath !== request.projectPath
            ) {
              sessions?.waitForConnection(intent.selection)
              return
            }
            pendingDestination.value = undefined
            return finish(deliver(controller, intent.prompt))
          }
          if (controller?.projectPath !== request.projectPath) return
          pendingDestination.value = undefined
          if (intent.type === 'select') {
            home.selectConversation(request.projectPath, intent.conversationId)
            return
          }
          home.setPaneOpen(true)
          deliver(
            controller,
            intent.prompt,
            intent.attachments,
            intent.initialTitle
          )
        })
        return () => {
          stopDestination?.()
          cancelDestination()
          openingRequest = undefined
          projectSwitch.value = undefined
        }
      },
      items: [
        contribute(layoutAreaLibraryFacet, () => areaLibrary.value),
        contribute(engineSceneViewExtensionsFacet, () => projectSwitchOverlay, {
          key: projectSwitchOverlay.id,
        }),
        contribute(layoutPaneToolbarsFacet, () => ({
          id: ZOOKEEPER_PROJECT_DRAWER,
          Component: ProjectDrawer,
        })),
        contribute(workspaceAreasFacet, () => ({
          ...zookeeperArea,
          fixer: {
            priority: -1000,
            actionLabel: 'Ask Zookeeper',
            binary: {
              available: canAsk,
              fix(session, problem) {
                return appendProblemDraft(
                  session,
                  binaryProblemPrompt(
                    problem,
                    session.project.peek().contents.path
                  )
                )
              },
            },
            text: {
              available: canAsk,
              fix({ opening: session, group, problems }) {
                const path = session.project.peek().contents.path
                const editor = group.editor
                const src = editor.src.peek()
                const file = src
                  ? fsZds.relative(path, src)
                  : 'the current file'
                return appendProblemDraft(
                  session,
                  problemPrompt(file, editor.state.doc, problems, path),
                  { path: src }
                )
              },
            },
          },
        })),
        provide(zookeeperQuickPromptService, {
          forProject(session) {
            const workspace = directory.visibility.current.value
            const arrangement = workspace?.active.value
            const current = () =>
              opening.value === session &&
              !session.signal.aborted &&
              session.project.value.metadata.readWriteAccess &&
              directory.visibility.current.value?.active.value === arrangement
            if (!workspace || !arrangement || !current()) return
            const attached = presentation.value
            const controller = attached?.controller
            const conversation = controller?.currentConversationId.value
            const account = accountId.value
            const reveal = () => {
              if (!current())
                return new Error(
                  'Return to the original project and try again.'
                )
              const result = openAndRevealArea(
                arrangement,
                zookeeperArea,
                'rightmost'
              )
              return result instanceof Error ? result : undefined
            }
            return {
              visible: workspace.isOpen(zookeeperArea.id),
              reveal,
              ask(prompt) {
                const problem = reveal()
                if (problem) return problem
                const path = session.project.peek().contents.path
                const state = controller?.actor.getSnapshot().context
                if (
                  !controller ||
                  !account ||
                  accountId.peek() !== account ||
                  attached?.opening !== session ||
                  presentation.peek() !== attached ||
                  controller.projectPath !== path ||
                  controller.showManualConnect.peek() ||
                  controller.conversationLookupFailed.peek() ||
                  state?.abruptlyClosed ||
                  state?.setupFailed ||
                  state?.accessDeniedCode
                )
                  return new Error(
                    'Connect Zookeeper to this project, then try again.'
                  )
                if (
                  controller.currentConversationId.peek() !== conversation ||
                  controller.isClearingChat.peek() ||
                  controller.hasPendingWork.peek() ||
                  controller.queue.peek().length
                )
                  return new Error(
                    'Wait for Zookeeper to finish, then try again.'
                  )
                const source =
                  attached.activePath?.() ?? controller.activeFilePath?.()
                if (
                  !source ||
                  !directory.shell.projectSessionService.current
                    .peek()
                    ?.listFiles()
                    .some((file) => file.path === source)
                )
                  return new Error(
                    'Open a file in this project, then try again.'
                  )
                // Starting a conversation switches draft keys. Never strand unsent text or attachments.
                if (
                  composer.current.peek()?.activeKey.peek() ===
                    firstPromptKey(path) &&
                  drafts.current
                    .peek()
                    ?.current.peek()
                    .firstPrompts.peek()
                    .some((draft) => draft.projectPath === path)
                )
                  return new Error(
                    'Finish your unsent Zookeeper message, then try again.'
                  )
                if (deliver(controller, prompt)) return
                return new Error(
                  'Could not ask Zookeeper. Check the project chat and try again.'
                )
              },
            }
          },
          attach(controller, session, activePath) {
            const current = { controller, opening: session, activePath }
            presentation.value = current
            const sessions = composer.current.peek()
            const selected = sessions?.selection.peek()
            if (
              sessions &&
              selected &&
              session &&
              session === opening.peek() &&
              session.project.peek().contents.path === controller.projectPath &&
              matchesChatProject(session.project.peek(), selected.project)
            )
              sessions.connected(selected)
            return () => {
              if (presentation.peek() === current)
                presentation.value = undefined
            }
          },
          async openWithDraft(destination, prompt) {
            const selected = composer.current.peek()?.selection.peek()
            if (!accountId.peek() || selected?.conversationId !== null)
              return false
            const { promise, resolve } = Promise.withResolvers<boolean>()
            void navigateToConversation(
              destination.href,
              prompt.projectPath,
              { type: 'compose', prompt, resolve, selection: selected },
              destination.state
            ).catch(reportRejection)
            return promise
          },
          openWithPrompt(
            projectPath,
            prompt,
            address,
            attachments,
            initialTitle
          ) {
            return navigateToConversation(projectRoute(address), projectPath, {
              type: 'prompt',
              prompt,
              attachments,
              initialTitle,
            })
          },
        }),
      ],
    }
  },
})
