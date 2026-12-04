import {
  effect,
  type ReadonlySignal,
  signal,
  untracked,
} from '@preact/signals-core'
import type { KclManager } from '@src/lang/KclManager'
import { type ZDSProject } from '@src/lib/projectSession'
import { BillingTransition } from '@src/lib/billing'
import type { BillingRegistryService } from '@src/lib/billing/registry/contract'
import { getParentAbsolutePath } from '@src/lib/paths'
import { createProjectReferenceCommands } from '@src/lib/zookeeper/projectReferenceCommands'
import type { FileEntry, Project } from '@src/lib/project'
import { reportRejection, trap } from '@src/lib/trap'
import { ZookeeperEditPatchHistory } from '@src/lib/zookeeper/registry/legacy/ZookeeperEditPatchHistory'
import { ZookeeperFileRequestProcessor } from '@src/lib/zookeeper/registry/legacy/ZookeeperFileRequestProcessor'
import type { ZookeeperConversationStore } from '@src/lib/zookeeper/zookeeperConversationStore'
import {
  createZookeeperManagerActor,
  hasBeenInterruptedOnLast,
  type MlCopilotModeId,
  stopZookeeperManagerActor,
  type ZookeeperManagerActor,
  ZookeeperManagerStates,
  ZookeeperManagerTransitions,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import { activeFileRelativeToProject } from '@src/lib/zookeeper/zookeeperPromptRequest'
import { zookeeperPromptRunningSignal } from '@src/lib/zookeeper/zookeeperPromptState'
import { collectProjectFiles } from '@src/lib/projectSession/projectFiles'
import { S } from '@src/machines/utils'
import type { ProjectOperationsService } from '@src/lib/projectSession/projectOperations'
import type { ProjectSessionService } from '@src/registry/contracts/projectSession'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { HomeProjectEntry } from '@src/registry/contracts/homeProjects'
import type { CloudProjectToolChange } from '@src/lib/zookeeper/cloudProjectTools'
import toast from 'react-hot-toast'
import { NIL as uuidNIL } from 'uuid'
import type { SnapshotFrom, Subscription } from 'xstate'

export interface ZookeeperProjectHost {
  identity: () => object | undefined
  project: () => Project | undefined
  activeEditor: () => KclManager | null | undefined
  activeFile: () => FileEntry | undefined
  activeSource?: () => { file: FileEntry; code: string } | undefined
  reloadFiles: (isCurrent: () => boolean) => Promise<void>
}

type SharedControllerDependencies = {
  apiToken: string
  billing: BillingRegistryService
  conversationStore: ZookeeperConversationStore
  fileOperations: FileOperationsRegistryService
  libraryProjects?: ReadonlySignal<readonly HomeProjectEntry[]>
  projectId: string | undefined
  projectPath: string
  session: Pick<ProjectSessionService, 'refreshProject'> &
    Partial<Pick<ProjectSessionService, 'openFile'>>
  projectOperations: Pick<ProjectOperationsService, 'applyEdits'>
}

export type LegacyZookeeperSessionControllerDependencies =
  SharedControllerDependencies & {
    kclManager: KclManager
    project: ReadonlySignal<ZDSProject | undefined>
    session: Pick<
      ProjectSessionService,
      'refreshProject' | 'openFile' | 'storageFor'
    >
  }

export type ZookeeperSessionControllerDependencies =
  | LegacyZookeeperSessionControllerDependencies
  | (SharedControllerDependencies & {
      projectHost: ZookeeperProjectHost
      refreshCloudStorage: (
        isCurrent: () => boolean,
        revision?: string
      ) => Promise<unknown>
    })

export interface QueuedMessage {
  id: string
  text: string
  mode?: MlCopilotModeId
  attachments: File[]
}

export interface ZookeeperSessionController {
  readonly actor: ZookeeperManagerActor
  readonly isClearingChat: ReadonlySignal<boolean>
  readonly isResumingInterruptedTurn: ReadonlySignal<boolean>
  readonly projectPath: string
  readonly queue: ReadonlySignal<readonly QueuedMessage[]>
  readonly showManualConnect: ReadonlySignal<boolean>
  cancel(): void
  checkBillingAccess(): void
  clearConversation(): Promise<void>
  dispose(): Promise<void>
  reconnect(): void
  removeQueued(id: string): void
  resumeInterruptedTurn(): void
  sendOrQueue(
    prompt: string,
    mode: MlCopilotModeId | undefined,
    attachments: File[]
  ): void
  steer(id: string): void
  updateAuthToken(apiToken: string): void
}

type ZookeeperSnapshot = SnapshotFrom<ZookeeperManagerActor>

class SessionController implements ZookeeperSessionController {
  readonly actor: ZookeeperManagerActor
  readonly projectPath: string

  private readonly queueSignal = signal<QueuedMessage[]>([])
  readonly queue: ReadonlySignal<readonly QueuedMessage[]> = this.queueSignal

  private readonly isClearingChatSignal = signal(false)
  readonly isClearingChat: ReadonlySignal<boolean> = this.isClearingChatSignal

  private readonly isResumingInterruptedTurnSignal = signal(false)
  readonly isResumingInterruptedTurn: ReadonlySignal<boolean> =
    this.isResumingInterruptedTurnSignal

  private readonly showManualConnectSignal = signal(
    typeof navigator !== 'undefined' && navigator.onLine === false
  )
  readonly showManualConnect: ReadonlySignal<boolean> =
    this.showManualConnectSignal

  private apiToken: string
  private active = true
  private readonly projectId: string | undefined
  private actorSubscription: Subscription | undefined
  private clearSubscription: Subscription | undefined
  private clearOperationGeneration = 0
  private continueCheckInFlight = false
  private continueCheckGeneration = 0
  private disposal: Promise<void> | undefined
  private activeSubmission: { messageId: string } | undefined
  private lastSavedConversationId: string | undefined
  private lookupLoaded = false
  private readonly persistenceOperations = new Set<Promise<void>>()
  private reconnectAfterLookup = false
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined
  private autoResumeAfterDisconnect = false
  private autoResumeAttemptedForTurn = false
  private resumeInterruptedTurnPending = false
  private userStoppedTurn = false
  private savedConversationId: string | undefined
  private readonly savingConversationIds = new Set<string>()
  private steeredId: string | null = null
  private stopProjectEffect: (() => void) | undefined
  private stopFileWriteProgressEffect: (() => void) | undefined
  private readonly fileWriteToastId =
    `zookeeper-file-write:${crypto.randomUUID()}`
  private wasPromptRunning = false

  private cloudRefreshQueue: Promise<void> = Promise.resolve()
  private pendingCloudRefreshes = 0
  private cloudChangeGeneration = 0
  private lastCloudChange?: CloudProjectToolChange
  private readonly cloudToolCalls = new Set<string>()

  private readonly workers = signal<{
    model?: KclManager
    history?: ZookeeperEditPatchHistory
    files: ZookeeperFileRequestProcessor
  }>()
  private retiringWorkers = Promise.resolve()

  constructor(private readonly deps: ZookeeperSessionControllerDependencies) {
    this.apiToken = deps.apiToken
    this.projectId = deps.projectId
    this.projectPath = deps.projectPath
    const clientCommands = deps.libraryProjects
      ? createProjectReferenceCommands({
          entries: deps.libraryProjects,
          fileOperations: deps.fileOperations,
          getApiToken: () => this.apiToken,
        })
      : undefined
    this.actor = createZookeeperManagerActor(deps.apiToken, clientCommands)
    if (!('projectHost' in deps)) this.useEditor(deps.kclManager)

    this.stopFileWriteProgressEffect = effect(() => {
      const progress = this.workers.value?.files.fileWriteProgress.value
      if (!progress) {
        toast.dismiss(this.fileWriteToastId)
        return
      }
      toast.loading(
        progress.total > 0
          ? `${progress.written} of ${progress.total} files written`
          : 'Updating project files...',
        { id: this.fileWriteToastId, position: 'bottom-center' }
      )
    })

    this.actorSubscription = this.actor.subscribe((snapshot) => {
      this.handleSnapshot(snapshot)
    })

    if (typeof window !== 'undefined') {
      window.addEventListener('offline', this.handleOffline)
      window.addEventListener('online', this.handleOnline)
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.actor.send({ type: ZookeeperManagerTransitions.NetworkOffline })
    }

    this.loadConversationId()

    this.stopProjectEffect = effect(() => {
      if (!this.getPromptInput()) {
        return
      }

      untracked(() => {
        const snapshot = this.actor.getSnapshot()
        this.continueCheck(snapshot, this.resumeInterruptedTurnPending)
        this.flushQueue(snapshot)
      })
    })

    this.handleSnapshot(this.actor.getSnapshot())
  }

  private useEditor(model?: KclManager) {
    const previous = this.workers.peek()
    if (previous && previous.model === model) return
    if (previous) {
      previous.history?.finishPending()
      const finished = previous.files
        .dispose()
        .finally(() => previous.history?.dispose())
      this.retiringWorkers = Promise.all([this.retiringWorkers, finished])
        .then(() => undefined)
        .catch(reportRejection)
    }
    const deps = this.deps
    const history =
      model && new ZookeeperEditPatchHistory(model, deps.fileOperations)
    const files = new ZookeeperFileRequestProcessor({
      getProject: () => this.getProject(),
      history,
      isEditorCurrent: () => {
        const activeEditor = this.projectHost.activeEditor()
        return (
          activeEditor === model ||
          (!('projectHost' in deps) && this.active && activeEditor == null)
        )
      },
      isSessionCurrent: () => this.active && this.getProject() !== undefined,
      kclManager: model,
      session: deps.session,
      projectOperations: deps.projectOperations,
      onQueueIdle: () => {
        const snapshot = this.actor.getSnapshot()
        this.continueCheck(snapshot, this.resumeInterruptedTurnPending)
        this.flushQueue(snapshot)
      },
      onEditApplied: (response) => {
        this.actor.send({
          type: ZookeeperManagerTransitions.EditApplied,
          response,
        })
      },
    })
    this.workers.value = { model, history, files }
  }

  updateAuthToken(apiToken: string) {
    if (!this.active || this.apiToken === apiToken) {
      return
    }
    this.apiToken = apiToken
    this.actor.send({
      type: ZookeeperManagerTransitions.AuthTokenChanged,
      apiToken,
    })
  }

  sendOrQueue(
    prompt: string,
    mode: MlCopilotModeId | undefined,
    attachments: File[]
  ) {
    if (!this.active || this.isClearingChatSignal.peek()) {
      return
    }

    const message: QueuedMessage = {
      id: crypto.randomUUID(),
      text: prompt,
      mode,
      attachments,
    }
    this.queueSignal.value = [...this.queueSignal.peek(), message]
    this.flushQueue(this.actor.getSnapshot())
  }

  removeQueued(id: string) {
    if (this.activeSubmission?.messageId === id) {
      this.activeSubmission = undefined
    }
    if (this.steeredId === id) {
      this.steeredId = null
    }
    this.queueSignal.value = this.queueSignal
      .peek()
      .filter((message) => message.id !== id)
    this.flushQueue(this.actor.getSnapshot())
  }

  steer(id: string) {
    if (
      !this.active ||
      !this.queueSignal.peek().some((message) => message.id === id)
    )
      return
    this.stopPendingResume()
    this.steeredId = id
    const snapshot = this.actor.getSnapshot()
    if (snapshot.context.awaitingResponse) {
      this.actor.send({ type: ZookeeperManagerTransitions.Interrupt })
    } else if (this.isReadyForPrompt(snapshot)) {
      this.activeSubmission = undefined
      this.flushQueue(snapshot)
    }
  }

  cancel() {
    if (this.active) {
      this.stopPendingResume()
      this.actor.send({ type: ZookeeperManagerTransitions.Cancel })
    }
  }

  private stopPendingResume() {
    this.userStoppedTurn = true
    this.autoResumeAfterDisconnect = false
    this.resumeInterruptedTurnPending = false
    this.isResumingInterruptedTurnSignal.value = false
    this.continueCheckGeneration += 1
    this.continueCheckInFlight = false
  }

  checkBillingAccess() {
    if (!this.active) {
      return
    }
    this.deps.billing.send({
      type: BillingTransition.Update,
      apiToken: this.apiToken,
    })
    this.reconnect()
  }

  reconnect = () => {
    if (!this.active || this.isClearingChatSignal.peek()) {
      return
    }

    this.showManualConnectSignal.value = false
    const snapshot = this.actor.getSnapshot()
    const actorConversationId = snapshot.context.conversationId
    const actorConversationMatchesProject =
      this.projectPath === this.getProject()?.path

    if (
      (!actorConversationMatchesProject || actorConversationId === undefined) &&
      !this.lookupLoaded
    ) {
      this.reconnectAfterLookup = true
      return
    }

    this.reconnectAfterLookup = false
    const conversationId =
      actorConversationMatchesProject && actorConversationId !== undefined
        ? actorConversationId
        : this.savedConversationId
    if (conversationId === uuidNIL) {
      return
    }

    this.actor.send({
      type: ZookeeperManagerTransitions.CacheSetupAndConnect,
      refParentSend: this.actor.send,
      conversationId,
    })
  }

  resumeInterruptedTurn() {
    if (!this.active) {
      return
    }
    const snapshot = this.actor.getSnapshot()
    if (
      !snapshot.matches(ZookeeperManagerStates.WaitForContinueCheck) ||
      !hasBeenInterruptedOnLast(snapshot.context.conversation?.exchanges ?? [])
    ) {
      return
    }
    this.userStoppedTurn = false
    this.resumeInterruptedTurnPending = true
    this.isResumingInterruptedTurnSignal.value = true
    this.continueCheck(snapshot, true)
  }

  async clearConversation() {
    if (!this.active || this.isClearingChatSignal.peek()) {
      return
    }

    this.isClearingChatSignal.value = true
    this.activeSubmission = undefined
    this.continueCheckGeneration += 1
    this.continueCheckInFlight = false
    this.autoResumeAfterDisconnect = false
    this.autoResumeAttemptedForTurn = false
    this.resumeInterruptedTurnPending = false
    this.isResumingInterruptedTurnSignal.value = false
    this.reconnectAfterLookup = false
    this.reconcileReconnect(this.actor.getSnapshot())
    const generation = ++this.clearOperationGeneration
    const isCurrentOperation = () =>
      this.active &&
      this.clearOperationGeneration === generation &&
      this.isClearingChatSignal.peek()
    const projectId = this.projectId

    try {
      if (projectId !== undefined && projectId !== uuidNIL) {
        await this.trackPersistence(
          this.deps.conversationStore.deleteProjectConversationId(projectId)
        )
      }
    } catch (error: unknown) {
      if (!isCurrentOperation()) {
        return
      }
      this.isClearingChatSignal.value = false
      const snapshot = this.actor.getSnapshot()
      this.reconcileReconnect(snapshot)
      this.flushQueue(snapshot)
      trap(error instanceof Error ? error : new Error(String(error)), {
        altErr: new Error('Could not clear chat. Please try again.'),
      })
      return
    }

    if (!isCurrentOperation()) {
      return
    }

    this.steeredId = null
    this.queueSignal.value = []
    this.lookupLoaded = true
    this.savedConversationId = undefined

    let startingFreshConversation = false
    const startFreshConversation = () => {
      if (startingFreshConversation) {
        return
      }
      this.clearSubscription?.unsubscribe()
      this.clearSubscription = undefined
      if (!isCurrentOperation()) {
        return
      }
      startingFreshConversation = true
      const worker = this.workers.peek()
      worker?.history?.finishPending()
      void (worker?.files.reset() ?? Promise.resolve()).then(() => {
        if (!isCurrentOperation()) {
          return
        }
        worker?.history?.reset()
        this.actor.send({
          type: ZookeeperManagerTransitions.CacheSetupAndConnect,
          refParentSend: this.actor.send,
          conversationId: undefined,
        })
        this.isClearingChatSignal.value = false
        this.reconcileReconnect(this.actor.getSnapshot())
      })
    }

    this.clearSubscription = this.actor.subscribe((snapshot) => {
      if (snapshot.matches(S.Await)) {
        startFreshConversation()
      }
    })
    this.actor.send({
      type: ZookeeperManagerTransitions.ConversationClose,
    })
    if (this.actor.getSnapshot().matches(S.Await)) {
      startFreshConversation()
    }
  }

  dispose() {
    if (!this.active) {
      return this.disposal ?? Promise.resolve()
    }

    this.active = false
    this.clearOperationGeneration += 1
    this.continueCheckGeneration += 1
    this.clearReconnectTimer()
    this.clearSubscription?.unsubscribe()
    this.actorSubscription?.unsubscribe()
    this.stopProjectEffect?.()
    this.stopFileWriteProgressEffect?.()
    toast.dismiss(this.fileWriteToastId)
    this.resumeInterruptedTurnPending = false
    this.isResumingInterruptedTurnSignal.value = false
    if (typeof window !== 'undefined') {
      window.removeEventListener('offline', this.handleOffline)
      window.removeEventListener('online', this.handleOnline)
    }

    if (this.wasPromptRunning) {
      this.wasPromptRunning = false
      this.deps.billing.send({ type: BillingTransition.UsageEnded })
      this.deps.billing.send({
        type: BillingTransition.Update,
        apiToken: this.apiToken,
      })
    }
    zookeeperPromptRunningSignal.value = false
    const worker = this.workers.peek()
    worker?.history?.finishPending()
    const workerDisposal = worker?.files
      .dispose()
      .finally(() => worker.history?.dispose())
    this.disposal = Promise.allSettled([
      workerDisposal,
      this.retiringWorkers,
      this.cloudRefreshQueue,
      ...this.persistenceOperations,
    ]).then((results) => {
      const failure = results.find((result) => result.status === 'rejected')
      if (failure?.status === 'rejected') {
        return Promise.reject(failure.reason)
      }
    })
    stopZookeeperManagerActor(this.actor)
    return this.disposal
  }

  private get projectHost(): ZookeeperProjectHost {
    const deps = this.deps
    if ('projectHost' in deps) return deps.projectHost
    const getLegacyProject = () => {
      const project = deps.project.value
      return project?.projectIORefSignal.value.path === this.projectPath
        ? project
        : undefined
    }
    return {
      identity: getLegacyProject,
      project: () => getLegacyProject()?.projectIORefSignal.value,
      activeEditor: () => getLegacyProject()?.executingEditor.value,
      activeFile: () => getLegacyProject()?.executingFileEntry.value,
      reloadFiles: async (isCurrent) => {
        await getLegacyProject()?.reloadFilesFromStorage(isCurrent)
      },
    }
  }

  private getReadyFile() {
    const file = this.projectHost.activeFile()
    const model = this.projectHost.activeEditor()
    if (!this.getProject() || !model || !file || file.path !== model.path)
      return
    if (!('projectHost' in this.deps) && model !== this.deps.kclManager) return
    return { file, model, code: model.code }
  }

  private getPromptInput():
    | { file: FileEntry; model?: KclManager; code: string }
    | undefined {
    const source = this.projectHost.activeSource?.()
    const model = this.getReadyFile()
    if (!source) return model
    return model?.file.path === source.file.path && model.code === source.code
      ? model
      : source
  }

  private getProject(): Project | undefined {
    return this.projectHost.project()
  }

  private async process(
    prompt: string,
    mode: MlCopilotModeId | undefined,
    attachments: File[],
    isCurrent = () => true
  ): Promise<boolean> {
    const project = this.getProject()
    const opening = this.projectHost.identity()
    const ready = this.getPromptInput()
    if (!opening || !project || !ready) {
      return false
    }

    const { file: loaderFile, model: kclManager, code: editorCode } = ready
    const editorPath = loaderFile.path
    const selections =
      kclManager?.modelingState?.context.selectionRanges ?? null
    let projectFiles: Awaited<ReturnType<typeof collectProjectFiles>>
    let wasmInstance: Awaited<KclManager['wasmInstancePromise']> | undefined
    try {
      const promptInputs = await Promise.all([
        collectProjectFiles({
          fileOperations: this.deps.fileOperations,
          selectedFileContents: editorCode,
          selectedFilePath: editorPath,
          fileNames: kclManager?.execState.filenames ?? {},
          projectContext: project,
        }),
        kclManager?.wasmInstancePromise,
      ])
      projectFiles = promptInputs[0]
      wasmInstance = promptInputs[1]
    } catch (error: unknown) {
      if (
        !this.active ||
        !isCurrent() ||
        !this.isProjectEpochCurrent(opening, kclManager, editorPath, editorCode)
      ) {
        return false
      }
      return Promise.reject(error)
    }
    const snapshot = this.actor.getSnapshot()
    if (
      !this.active ||
      !isCurrent() ||
      !this.isProjectEpochCurrent(
        opening,
        kclManager,
        editorPath,
        editorCode
      ) ||
      !this.isReadyForPrompt(snapshot)
    ) {
      return false
    }

    this.useEditor(kclManager)
    this.userStoppedTurn = false
    this.autoResumeAttemptedForTurn = false
    this.actor.send({
      type: ZookeeperManagerTransitions.MessageSend,
      prompt,
      projectForPromptOutput: project,
      applicationProjectDirectory: getParentAbsolutePath(project.path),
      fileSelectedDuringPrompting: {
        entry: loaderFile,
        content: editorCode,
      },
      projectFiles,
      selections,
      artifactGraph: kclManager?.artifactGraph ?? new Map(),
      kclManager,
      engineCommandManager: kclManager?.engineCommandManager,
      wasmInstance,
      mode,
      additionalFiles: attachments,
    })
    return true
  }

  private handleSnapshot(snapshot: ZookeeperSnapshot) {
    if (!this.active) {
      return
    }

    if (snapshot.context.setupFailed) {
      this.autoResumeAfterDisconnect = false
    } else if (
      snapshot.context.abruptlyClosed &&
      this.wasPromptRunning &&
      !this.userStoppedTurn &&
      !this.autoResumeAttemptedForTurn &&
      hasBeenInterruptedOnLast(snapshot.context.conversation?.exchanges ?? [])
    ) {
      this.autoResumeAfterDisconnect = true
    }

    this.refreshCloudProjectFromSnapshot(snapshot)

    this.handleLegacyContentUpdates(snapshot)
    this.updateBilling(snapshot.context.awaitingResponse)
    this.saveConversationId(snapshot)
    this.continueCheck(snapshot)
    this.tryConnectWhenIdle(snapshot)
    this.reconcileReconnect(snapshot)
    this.flushQueue(snapshot)
  }

  /** Remove this path with registry/legacy after the Zookeeper tool rollout. */
  private handleLegacyContentUpdates(snapshot: ZookeeperSnapshot) {
    const worker = this.workers.peek()
    if (!worker) return
    try {
      worker.history?.handleActorSnapshot(snapshot)
    } catch (error: unknown) {
      console.error('Failed to update Zookeeper history.', error)
    }
    try {
      worker.files.handleActorSnapshot(snapshot)
    } catch (error: unknown) {
      console.error('Failed to process Zookeeper file updates.', error)
    }
  }

  private refreshCloudProjectFromSnapshot(snapshot: ZookeeperSnapshot) {
    const projectId = this.getProject()?.cloudProjectId
    const project = this.getProject()
    if (!projectId || !project) return
    const deps = this.deps
    const refreshStorage =
      'refreshCloudStorage' in deps
        ? deps.refreshCloudStorage
        : (isCurrent: () => boolean, revision?: string) =>
            deps.session.storageFor(project.path).refresh(isCurrent, revision)
    const change = snapshot.context.cloudProjectChange
    let refresh = false
    if (change && change !== this.lastCloudChange) {
      this.lastCloudChange = change
      if (
        change.projectId === projectId &&
        !this.cloudToolCalls.has(change.callId)
      ) {
        this.cloudToolCalls.add(change.callId)
        refresh = true
      }
    }
    if (!refresh) return
    const cloudChangeGeneration = ++this.cloudChangeGeneration
    const generation = this.clearOperationGeneration
    const isCurrent = () =>
      this.active &&
      this.cloudChangeGeneration === cloudChangeGeneration &&
      this.clearOperationGeneration === generation &&
      this.getProject()?.cloudProjectId === projectId
    this.pendingCloudRefreshes += 1
    let filesRefreshed = false
    this.cloudRefreshQueue = this.cloudRefreshQueue
      .catch(reportRejection)
      .then(async () => {
        if (!isCurrent()) return
        await refreshStorage(isCurrent, change?.revision)
        filesRefreshed = true
        if (
          !isCurrent() ||
          (this.deps.session.openFile && !this.getReadyFile())
        )
          return
        await this.projectHost.reloadFiles(isCurrent)
        if (!isCurrent() || !this.deps.session.openFile) return
        const ready = this.getReadyFile()
        if (
          ready &&
          !(await this.deps.fileOperations.exists(ready.file.path))
        ) {
          const currentProject = this.getProject()
          if (!isCurrent() || !currentProject) return
          if (
            !(await this.deps.fileOperations.exists(
              currentProject.default_file
            ))
          )
            return
          if (!isCurrent()) return
          await this.deps.session.openFile?.(currentProject.default_file, {
            projectPath: currentProject.path,
          })
        }
      })
      .catch((error: unknown) => {
        if (!isCurrent()) return
        reportRejection(error)
        toast.error(
          filesRefreshed
            ? 'Cloud files refreshed, but modeling could not be updated.'
            : 'Could not refresh the cloud project. Your current files were kept. Resolve any failed saves before reloading.'
        )
      })
      .finally(() => {
        this.pendingCloudRefreshes -= 1
        if (!this.active || this.pendingCloudRefreshes) return
        const current = this.actor.getSnapshot()
        this.continueCheck(current, this.resumeInterruptedTurnPending)
        this.flushQueue(current)
      })
  }

  private updateBilling(isPromptRunning: boolean) {
    zookeeperPromptRunningSignal.value = isPromptRunning
    if (isPromptRunning === this.wasPromptRunning) {
      return
    }

    this.wasPromptRunning = isPromptRunning
    if (isPromptRunning) {
      this.deps.billing.send({ type: BillingTransition.UsageStarted })
      return
    }

    this.deps.billing.send({ type: BillingTransition.UsageEnded })
    this.deps.billing.send({
      type: BillingTransition.Update,
      apiToken: this.apiToken,
    })
  }

  private saveConversationId(snapshot: ZookeeperSnapshot) {
    const projectId = this.projectId
    const conversationId = snapshot.context.conversationId
    if (
      this.isClearingChatSignal.peek() ||
      projectId === undefined ||
      projectId === uuidNIL ||
      conversationId === undefined ||
      conversationId === this.lastSavedConversationId ||
      this.savingConversationIds.has(conversationId)
    ) {
      return
    }

    this.savingConversationIds.add(conversationId)
    const operation = this.deps.conversationStore
      .saveProjectConversationId({ projectId, conversationId })
      .then(() => {
        this.lastSavedConversationId = conversationId
      }, reportRejection)
      .finally(() => this.savingConversationIds.delete(conversationId))
    void this.trackPersistence(operation)
  }

  private trackPersistence<T>(operation: Promise<T>): Promise<T> {
    const completion = operation.then(
      () => undefined,
      () => undefined
    )
    this.persistenceOperations.add(completion)
    void completion.then(() => this.persistenceOperations.delete(completion))
    return operation
  }

  private loadConversationId() {
    const projectId = this.projectId
    this.lookupLoaded = false
    this.savedConversationId = undefined
    this.lastSavedConversationId =
      this.actor.getSnapshot().context.conversationId

    const finish = (conversationId: string | undefined) => {
      if (!this.active || this.lookupLoaded) {
        return
      }
      this.lookupLoaded = true
      this.savedConversationId = conversationId
      if (this.reconnectAfterLookup) {
        this.reconnect()
        return
      }
      this.tryConnectWhenIdle(this.actor.getSnapshot())
    }

    if (projectId === undefined || projectId === uuidNIL) {
      finish(undefined)
      return
    }

    const lookup = this.deps.conversationStore
      .getProjectConversationId(projectId)
      .then(finish)
      .catch((error: unknown) => {
        if (!this.active || this.lookupLoaded) {
          return
        }
        reportRejection(error)
        finish(undefined)
      })
    void this.trackPersistence(lookup)
  }

  private tryConnectWhenIdle(snapshot: ZookeeperSnapshot) {
    if (
      !this.active ||
      this.isClearingChatSignal.peek() ||
      this.showManualConnectSignal.peek() ||
      !this.lookupLoaded ||
      this.projectId === uuidNIL ||
      this.savedConversationId === uuidNIL ||
      snapshot.context.cachedSetup !== undefined
    ) {
      return
    }

    const isIdle =
      snapshot.matches({
        [ZookeeperManagerStates.Ready]: {
          [ZookeeperManagerStates.Request]: S.Await,
        },
      }) || snapshot.value === S.Await
    if (
      !isIdle ||
      snapshot.context.conversation !== undefined ||
      snapshot.context.abruptlyClosed ||
      this.getProject() === undefined
    ) {
      return
    }

    this.actor.send({
      type: ZookeeperManagerTransitions.CacheSetupAndConnect,
      refParentSend: this.actor.send,
      conversationId: this.savedConversationId,
    })
  }

  private continueCheck(
    snapshot: ZookeeperSnapshot,
    resumeInterruptedTurn = false
  ) {
    if (!this.active || this.isClearingChatSignal.peek()) {
      return
    }
    if (!snapshot.matches(ZookeeperManagerStates.WaitForContinueCheck)) {
      if (this.continueCheckInFlight) {
        this.continueCheckGeneration += 1
      }
      this.continueCheckInFlight = false
      this.resumeInterruptedTurnPending = false
      this.isResumingInterruptedTurnSignal.value = false
      return
    }
    const interrupted = hasBeenInterruptedOnLast(
      snapshot.context.conversation?.exchanges ?? []
    )
    if (
      interrupted &&
      this.autoResumeAfterDisconnect &&
      !this.userStoppedTurn
    ) {
      this.autoResumeAfterDisconnect = false
      this.autoResumeAttemptedForTurn = true
      this.resumeInterruptedTurnPending = true
      this.isResumingInterruptedTurnSignal.value = true
    }
    if (
      this.continueCheckInFlight ||
      this.workers.peek()?.files.hasPendingRequests ||
      this.pendingCloudRefreshes > 0
    ) {
      return
    }

    if (!interrupted) {
      this.autoResumeAfterDisconnect = false
      const project = this.getProject()
      if (!project) {
        return
      }
      this.actor.send({
        type: ZookeeperManagerStates.ContinueCheck,
        projectName: project.name,
        projectId: project.cloudProjectId
          ? `cloud:${project.cloudProjectId}`
          : `local:${project.projectId ?? project.path}`,
        projectFiles: [],
      })
      return
    }
    if (!resumeInterruptedTurn && !this.resumeInterruptedTurnPending) {
      return
    }

    const project = this.getProject()
    const opening = this.projectHost.identity()
    const ready = this.getPromptInput()
    if (!opening || !project || !ready) {
      return
    }
    this.continueCheckInFlight = true
    const generation = ++this.continueCheckGeneration
    const { file: loaderFile, model: kclManager, code: editorCode } = ready
    const editorPath = loaderFile.path
    this.isResumingInterruptedTurnSignal.value = true
    void collectProjectFiles({
      fileOperations: this.deps.fileOperations,
      selectedFileContents: editorCode,
      selectedFilePath: editorPath,
      fileNames: kclManager?.execState.filenames ?? {},
      projectContext: project,
    })
      .then((projectFiles) => {
        if (
          !this.active ||
          this.continueCheckGeneration !== generation ||
          !this.isProjectEpochCurrent(
            opening,
            kclManager,
            editorPath,
            editorCode
          ) ||
          !this.actor
            .getSnapshot()
            .matches(ZookeeperManagerStates.WaitForContinueCheck)
        ) {
          return
        }
        this.resumeInterruptedTurnPending = false
        this.useEditor(kclManager)
        this.actor.send({
          type: ZookeeperManagerStates.ContinueCheck,
          projectName: project.name,
          projectId: project.cloudProjectId
            ? `cloud:${project.cloudProjectId}`
            : `local:${project.projectId ?? project.path}`,
          projectFiles,
          engineApiCallId: kclManager?.engineCommandManager.apiCallId,
          activeFile: activeFileRelativeToProject({
            currentFileEntry: loaderFile,
            applicationProjectDirectory: getParentAbsolutePath(project.path),
          }),
        })
      })
      .catch((error: unknown) => {
        if (!this.active || this.continueCheckGeneration !== generation) {
          return
        }
        if (
          !this.isProjectEpochCurrent(
            opening,
            kclManager,
            editorPath,
            editorCode
          )
        ) {
          return
        }
        this.resumeInterruptedTurnPending = false
        this.continueCheckInFlight = false
        reportRejection(error)
      })
      .finally(() => {
        if (this.continueCheckGeneration === generation) {
          this.continueCheckInFlight = false
          this.isResumingInterruptedTurnSignal.value = false
          if (
            this.resumeInterruptedTurnPending &&
            this.getPromptInput() !== undefined
          ) {
            queueMicrotask(() => {
              this.continueCheck(this.actor.getSnapshot(), true)
            })
          }
        }
      })
  }

  private isReadyForPrompt(snapshot: ZookeeperSnapshot) {
    return (
      !this.workers.peek()?.files.hasPendingRequests &&
      this.pendingCloudRefreshes === 0 &&
      snapshot.matches({
        [ZookeeperManagerStates.Ready]: {
          [ZookeeperManagerStates.Request]: S.Await,
        },
      }) &&
      !snapshot.context.awaitingResponse
    )
  }

  private isProjectEpochCurrent(
    opening: object,
    model: KclManager | undefined,
    editorPath: string,
    editorCode: string
  ) {
    const current = this.getPromptInput()
    return (
      this.projectHost.identity() === opening &&
      current !== undefined &&
      current.model === model &&
      current.file.path === editorPath &&
      current.code === editorCode
    )
  }

  private flushQueue(snapshot: ZookeeperSnapshot) {
    if (
      !this.active ||
      !this.isReadyForPrompt(snapshot) ||
      this.isClearingChatSignal.peek() ||
      this.activeSubmission !== undefined ||
      this.getPromptInput() === undefined ||
      this.queueSignal.peek().length === 0
    ) {
      return
    }

    const queue = this.queueSignal.peek()
    const steeredIndex =
      this.steeredId === null
        ? -1
        : queue.findIndex((message) => message.id === this.steeredId)
    const nextIndex = steeredIndex === -1 ? 0 : steeredIndex
    const next = queue[nextIndex]
    const submission = {
      messageId: next.id,
    }
    this.activeSubmission = submission
    let processingFailed = false

    void this.process(
      next.text,
      next.mode,
      next.attachments,
      () =>
        this.activeSubmission === submission &&
        !this.isClearingChatSignal.peek() &&
        this.queueSignal.peek().some((message) => message.id === next.id)
    )
      .then((result) => {
        if (!result) {
          return
        }
        if (this.steeredId === next.id) {
          this.steeredId = null
        }
        this.queueSignal.value = this.queueSignal
          .peek()
          .filter((message) => message.id !== next.id)
      })
      .catch((error: unknown) => {
        processingFailed = true
        reportRejection(error)
      })
      .finally(() => {
        if (this.activeSubmission !== submission) {
          return
        }
        this.activeSubmission = undefined
        if (!processingFailed) {
          this.flushQueue(this.actor.getSnapshot())
        }
      })
  }

  private handleOffline = () => {
    if (!this.active) {
      return
    }
    this.reconnectAfterLookup = false
    this.showManualConnectSignal.value = true
    this.actor.send({ type: ZookeeperManagerTransitions.NetworkOffline })
  }

  private handleOnline = () => {
    if (!this.active) {
      return
    }
    this.showManualConnectSignal.value = false
    this.reconnect()
  }

  private reconcileReconnect(snapshot: ZookeeperSnapshot) {
    const shouldReconnect =
      snapshot.context.abruptlyClosed &&
      !snapshot.context.setupFailed &&
      !this.showManualConnectSignal.peek() &&
      !this.isClearingChatSignal.peek()

    if (!shouldReconnect) {
      this.clearReconnectTimer()
      return
    }
    if (this.reconnectTimer !== undefined) {
      return
    }

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined
      this.reconnect()
    }, 3000)
  }

  private clearReconnectTimer() {
    if (this.reconnectTimer === undefined) {
      return
    }
    clearTimeout(this.reconnectTimer)
    this.reconnectTimer = undefined
  }
}

export function createZookeeperSessionController(
  dependencies: ZookeeperSessionControllerDependencies
): ZookeeperSessionController {
  return new SessionController(dependencies)
}
