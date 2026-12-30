import type { ZookeeperNewFileRequest } from '@src/lib/zookeeper/registry/legacy/ZookeeperFileRequestProcessor'
import type { ClientCommandTransport } from '@src/lib/zookeeper/clientCommands'
import { getApplicationInstructions } from '@src/lib/zookeeper/applicationInstructions'
import type { createApplicationActivity } from '@src/lib/zookeeper/applicationActivity'
import type { KclMigrationRequest } from '@kittycad/lib'
import {
  batch,
  computed,
  effect,
  type ReadonlySignal,
  signal,
  untracked,
} from '@preact/signals-core'
import type {
  ModelingEditor,
  ResolveSelectionReferences,
} from '@src/lib/kcl/modeling/document'
import { type ZDSProject } from '@src/lib/projectSession'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import {
  listProjectFiles,
  resolveProjectEntrypoint,
} from '@src/lib/projectSession/next/fileTree'
import { FILE_EXT } from '@src/lib/constants'
import { BillingTransition } from '@src/lib/billing'
import type { BillingRegistryService } from '@src/lib/billing/registry/contract'
import type { Notifications } from '@src/lib/notifications/registry/contract'
import { getProjectDisplayName } from '@src/lib/projectDisplayName'
import { readTextFile } from '@src/lib/fileSystem/readTextFile'
import fsZds from '@src/lib/fs-zds'
import { getParentAbsolutePath } from '@src/lib/paths'
import type { FileEntry, Project } from '@src/lib/project'
import { beginProjectThumbnailGeneration } from '@src/lib/projectThumbnailRevision'
import { reportRejection, trap } from '@src/lib/trap'
import { createProjectReferenceCommands } from '@src/lib/zookeeper/projectReferenceCommands'
import { ZookeeperEditPatchHistory } from '@src/lib/zookeeper/registry/legacy/ZookeeperEditPatchHistory'
import {
  getConversationState,
  getConversationPromptSummary,
  summarizePrompt,
  type ConversationStatus,
} from '@src/lib/zookeeper/conversationStatus'
import { ZookeeperFileRequestProcessor } from '@src/lib/zookeeper/registry/legacy/ZookeeperFileRequestProcessor'
import { EditReceipts } from '@src/lib/zookeeper/registry/editReceipts'
import { readLatestReplayPage } from '@src/lib/zookeeper/conversationReplay'
import type { ZookeeperConversationStore } from '@src/lib/zookeeper/zookeeperConversationStore'
import {
  appendReplayMessages,
  createZookeeperManagerActor,
  editRunId,
  type Exchange,
  hasBeenInterruptedOnLast,
  isMlCopilotUserRequest,
  isResponseComplete,
  type MlCopilotModeId,
  stopZookeeperManagerActor,
  type ZookeeperManagerActor,
  ZOOKEEPER_REPLAY_PAGE_TIMEOUT_MS,
  ZookeeperManagerStates,
  ZookeeperManagerTransitions,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import {
  activeFileRelativeToProject,
  zookeeperProjectId,
} from '@src/lib/zookeeper/zookeeperPromptRequest'
import { zookeeperPromptRunningSignal } from '@src/lib/zookeeper/zookeeperPromptState'
import { projectBuffersAreSaved } from '@src/lib/projectSession/projectBuffersAreSaved'
import { isSavedResult } from '@src/lib/zookeeper/simulation/run'
import { collectProjectFiles } from '@src/lib/projectSession/projectFiles'
import {
  fetchMigrationOriginal,
  getMigrationOriginal,
  getRestorableMigrationOriginal,
  KCL_MIGRATION_PROMPT,
} from '@src/lib/zookeeper/kclMigrationRestore'
import {
  activeTextFileSignal,
  flushActiveTextFileWrite,
  hasPendingActiveTextFileWrite,
  openActiveTextFile,
} from '@src/lib/activeTextFile'
import { S } from '@src/machines/utils'
import { Transaction } from '@codemirror/state'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { EditorSave } from '@src/lib/save/registry/contract'
import { buildMinimalDocumentChange } from '@src/lib/minimalDocumentChange'
import type {
  ProjectFileEdit,
  ProjectOperationsService,
} from '@src/lib/projectSession/projectOperations'
import type { ConversationAction } from '@src/lib/zookeeper/registry/contract'
import type { ReasoningModes } from '@src/lib/zookeeper/reasoningModes'
import type { ProjectSessionService } from '@src/registry/contracts/projectSession'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { HomeProjectEntry } from '@src/registry/contracts/homeProjects'
import toast from 'react-hot-toast'
import { NIL as uuidNIL } from 'uuid'
import { waitFor, type SnapshotFrom, type Subscription } from 'xstate'

interface ConversationDetails {
  status?: ConversationStatus
  question?: string
  summary?: string
  updatedAt?: number
  exchangeCount?: number
}

interface PendingTurn extends QuickPromptPreview {
  message: QueuedPrompt
  exchangeCount: number
  sending?: boolean
}

export interface LegacyZookeeperSessionControllerDependencies {
  editReceipts?: EditReceipts
  accountId?: ReadonlySignal<string | undefined>
  canResumeConversation?: (
    id: string,
    token: string,
    signal: AbortSignal
  ) => Promise<boolean>
  reasoningModes?: ReasoningModes
  notifications?: ReadonlySignal<Notifications | undefined>
  apiToken: string
  renderBackgroundThumbnail?: (
    projectPath: string,
    token: string,
    signal: AbortSignal
  ) => Promise<Uint8Array | undefined>
  background?: {
    conversationId: string
    history: readonly string[]
  }
  billing: BillingRegistryService
  conversationStore: ZookeeperConversationStore
  fileOperations: FileOperationsRegistryService
  libraryProjects?: ReadonlySignal<readonly HomeProjectEntry[]>
  kclManager: ModelingEditor
  project: ReadonlySignal<ZDSProject | undefined>
  projectId: string | undefined
  projectReference: Project
  session: Pick<
    ProjectSessionService,
    'refreshProject' | 'openFile' | 'storageFor'
  >
  projectOperations: Pick<ProjectOperationsService, 'applyEdits'>
}

interface ProjectHost {
  isDetached?: () => boolean
  identity: () => object | undefined
  project: () => Project | undefined
  activeEditor: () => ModelingEditor | null | undefined
  documents?: () =>
    | { editors: readonly Editor[]; saving: EditorSave }
    | undefined
  activeFile: () => FileEntry | undefined
  activeSource: () =>
    | { file: FileEntry; code: string; isBinary?: boolean }
    | undefined
}
export type ZookeeperSessionControllerDependencies =
  | LegacyZookeeperSessionControllerDependencies
  | (Omit<
      LegacyZookeeperSessionControllerDependencies,
      'kclManager' | 'project' | 'session' | 'background'
    > & {
      background?: never
      /** Omit to resume the selection or latest chat, use null for a new chat. */
      initialConversationId?: string | null
      /** A prior selection in this opening. Revalidate saved IDs and keep null for a draft. */
      resumeConversationId?: string | null
      activity?: ReturnType<typeof createApplicationActivity>
      clientCommands?: ClientCommandTransport
      projectHost: ProjectHost
      opening?: OpenProjectSession
      refreshOpening: () => Promise<void>
      prepareModelReveal?: (
        requestId: string,
        busy: ReadonlySignal<boolean>
      ) => ZookeeperNewFileRequest['reveal']
      savedRevision: () => string | undefined
    })

export interface QueuedMessage {
  id: string
  text: string
  mode?: MlCopilotModeId
  attachments: File[]
  preparationFailed?: boolean
  migration?: Pick<KclMigrationRequest, 'request_id' | 'project_snapshot'>
}

type FirstPrompt = Pick<QueuedMessage, 'text' | 'mode' | 'attachments'>

interface QueuedPrompt extends QueuedMessage {
  file?: TurnFile
  originTabId?: string
  retryConversationId?: string
  quickConversationId?: string
}

interface TurnFile {
  context: QueuedProjectContext
  source?: Editor['src']
  requestId?: string
}

type QueuedProjectContext = {
  project: Project
  file: FileEntry
  code?: string
  isBinary?: boolean
  path: string
  editor?: ModelingEditor
  fileNames: ModelingEditor['fileNames']
}

function projectContextFor(
  project: ZDSProject,
  editor: ModelingEditor
): QueuedProjectContext {
  return {
    project: project.projectIORefSignal.value,
    file: project.executingFileEntry.value,
    code: editor.codeSignal?.value ?? editor.code,
    path: editor.path,
    editor,
    fileNames: { ...editor.fileNames },
  }
}

interface QuickPromptPreview {
  conversationId: string
  summary: string | undefined
}

export interface ZookeeperSessionController {
  readonly activity?: ReturnType<typeof createApplicationActivity>
  readonly actor: ZookeeperManagerActor
  readonly conversationIds: ReadonlySignal<readonly string[]>
  readonly currentConversationId: ReadonlySignal<string | undefined>
  readonly awaitingHistorySelection: boolean
  /** An explicit choice before history loads, or null for a fresh draft. */
  readonly unsavedSelection?: string | null
  readonly savingResults?: ReadonlySignal<boolean>
  readonly pendingConsent?: ReadonlySignal<boolean>
  readonly originTabId?: string
  readonly quickPromptPreview: ReadonlySignal<QuickPromptPreview | undefined>
  readonly conversationDetails: ReadonlySignal<
    ReadonlyMap<string, ConversationDetails>
  >
  readonly isClearingChat: ReadonlySignal<boolean>
  readonly isResumingInterruptedTurn: ReadonlySignal<boolean>
  readonly projectPath: string
  readonly queue: ReadonlySignal<readonly QueuedMessage[]>
  readonly queuedPromptCounts: ReadonlySignal<ReadonlyMap<string, number>>
  readonly showManualConnect: ReadonlySignal<boolean>
  readonly conversationLookupFailed: ReadonlySignal<boolean>
  cancel(): void
  cancelQueuedQuickPrompt(conversationId: string): boolean
  checkBillingAccess(): void
  startConversation(first?: FirstPrompt): Promise<void>
  openConversation(conversationId: string): Promise<void>
  dispose(): Promise<void>
  reconnect(): void
  rebindEditor(kclManager: ModelingEditor): Promise<void>
  migrateKcl(): void
  restoreMigration(requestId: string): Promise<void>
  removeQueued(id: string): void
  resumeInterruptedTurn(): void
  runConversationAction(
    conversationId: string,
    action: ConversationAction
  ): Error | undefined
  readonly hasPendingWork: ReadonlySignal<boolean>
  activeFilePath?(): string | undefined
  editWarning?(conversationId: string): (() => void) | undefined
  waitForProjectEdits(): Promise<void>
  sendOrQueue(
    prompt: string,
    mode: MlCopilotModeId | undefined,
    attachments: File[]
  ): boolean
  steer(id: string): void
  updateAuthToken(apiToken: string): void
}

/** A socket may already have an ID while the first prompt is still a draft. */
export function hasStartedConversation(controller: ZookeeperSessionController) {
  if (controller.queue?.value.length) return true
  const snapshot = controller.actor.getSnapshot().context
  const id = controller.currentConversationId?.value ?? snapshot.conversationId
  if (!id) return false
  const details = controller.conversationDetails?.value.get(id)
  if (details) return !!details.exchangeCount || details.status === 'working'
  // A selected chat is already bound to its project while replay is loading.
  return (
    !snapshot.conversation ||
    !!snapshot.conversation.exchanges.length ||
    snapshot.awaitingResponse
  )
}

type ZookeeperSnapshot = SnapshotFrom<ZookeeperManagerActor>
const MAX_AUTO_RESUMES_PER_TURN = 5
const runningByBilling = new Map<BillingRegistryService, number>()

function promptResultPreview(reply = '') {
  const text = reply.trim().replace(/\s+/g, ' ')
  if (!text) return 'Your prompt is complete.'
  const limit = 200
  if (text.length <= limit) return text

  const characters: string[] = []
  for (const { segment } of new Intl.Segmenter().segment(text)) {
    if (characters.length === limit) {
      return characters.slice(0, limit - 3).join('') + '...'
    }
    characters.push(segment)
  }
  return text
}

class SessionController implements ZookeeperSessionController {
  readonly actor: ZookeeperManagerActor
  readonly projectPath: string

  private readonly conversationIdsSignal = signal<readonly string[]>([])
  readonly conversationIds: ReadonlySignal<readonly string[]> =
    this.conversationIdsSignal
  private readonly currentConversationIdSignal = signal<string | undefined>(
    undefined
  )
  readonly currentConversationId: ReadonlySignal<string | undefined> =
    this.currentConversationIdSignal
  private readonly liveConversationDetails = signal<
    ReadonlyMap<string, ConversationDetails>
  >(new Map())
  private readonly pendingTurn = signal<PendingTurn>()
  readonly conversationDetails = computed(() => {
    const details = this.liveConversationDetails.value
    const id = this.currentConversationIdSignal.value
    if (!id) return details

    const queue = this.queueSignal.value
    const pending = this.pendingTurn.value
    const isPreparing = pending?.conversationId === id
    const current = details.get(id)
    // The first send can fail before there's any history to list. Keep
    // its original chat reachable for retry while the queue owns it.
    const failed = queue.find((message) => message.preparationFailed)
    if (failed && !isPreparing && current?.status !== 'working')
      return new Map(details).set(id, {
        ...current,
        summary: summarizePrompt(failed.text) ?? 'Attachment',
        status: 'error',
        question: undefined,
      })
    const queued = queue.findLast(
      ({ quickConversationId, preparationFailed }) =>
        !preparationFailed && !quickConversationId
    )
    const summary =
      (queued && summarizePrompt(queued.text)) ??
      (isPreparing ? pending.summary : undefined)
    if (!summary && !isPreparing) return details

    return new Map(details).set(id, {
      ...current,
      summary: summary ?? current?.summary,
      status: isPreparing ? 'working' : current?.status,
      question: isPreparing ? undefined : current?.question,
    })
  })

  private readonly queueSignal = signal<QueuedPrompt[]>([])
  readonly queuedPromptCounts = computed(() => {
    const counts = new Map<string, number>()
    const currentId = this.currentConversationIdSignal.value
    const pendingId = this.pendingTurn.value?.message.id
    for (const message of this.queueSignal.value) {
      const conversationId = message.quickConversationId ?? currentId
      if (
        !conversationId ||
        message.preparationFailed ||
        message.id === pendingId
      )
        continue
      counts.set(conversationId, (counts.get(conversationId) ?? 0) + 1)
    }
    return counts
  })
  private readonly switchingQuickPrompt = signal<QuickPromptPreview>()
  readonly quickPromptPreview = computed(() => {
    const queued = this.queueSignal.value.findLast(
      (message) => message.quickConversationId
    )
    if (queued?.quickConversationId) {
      return {
        conversationId: queued.quickConversationId,
        summary: summarizePrompt(queued.text),
      }
    }
    return this.switchingQuickPrompt.value
  })
  private lastReadyProjectContext: QueuedProjectContext | undefined
  private turnFile?: TurnFile
  readonly queue: ReadonlySignal<readonly QueuedMessage[]> = this.queueSignal

  private readonly isClearingChatSignal = signal(false)
  readonly isClearingChat: ReadonlySignal<boolean> = this.isClearingChatSignal

  private readonly isResumingInterruptedTurnSignal = signal(false)
  private readonly autoResumeAfterDisconnect = signal<{
    conversationId?: string
    requestId: string
    activeFile?: string
    paused?: boolean
  }>()
  // Cancel must stay available during setup, before replay can start.
  readonly isResumingInterruptedTurn = computed(() => {
    const pending = this.autoResumeAfterDisconnect.value
    return (
      (!!pending && !pending.paused) ||
      this.isResumingInterruptedTurnSignal.value
    )
  })

  private readonly showManualConnectSignal = signal(
    typeof navigator !== 'undefined' && navigator.onLine === false
  )
  readonly showManualConnect: ReadonlySignal<boolean> =
    this.showManualConnectSignal

  private apiToken: string
  private active = true
  private projectId: string | undefined
  private projectReference: Project
  private actorSubscription: Subscription | undefined
  private clearSubscription: Subscription | undefined
  private clearOperationGeneration = 0
  private continueCheckInFlight = false
  private continueCheckGeneration = 0
  private disposal: Promise<void> | undefined
  private activeSubmission: { messageId: string } | undefined
  private lastSavedConversationId: string | undefined
  private lookupLoaded = false
  private useHistorySelection = true
  get awaitingHistorySelection() {
    return !this.lookupLoaded && this.useHistorySelection
  }
  get unsavedSelection() {
    if (this.useHistorySelection) return
    if (!this.lookupLoaded || !this.savedConversationId)
      return this.savedConversationId ?? null
  }
  private readonly retryLookup = signal<(() => void) | undefined>()
  readonly conversationLookupFailed = computed(() => !!this.retryLookup.value)
  private readonly persistenceOperations = new Set<Promise<void>>()
  private reconnectAfterLookup = false
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined
  private editRecoveryTimer?: ReturnType<typeof setTimeout>
  private autoResumeAttemptsForTurn = 0
  private readonly resumePageCursors = new Set<string>()
  private replayFetchQueued = false
  private lastEditRecheck?: string
  private liveEditCheck?: { socket: WebSocket; cancel: () => void }
  private resumeInterruptedTurnPending = false
  private requestedResumeId?: string
  private userStoppedTurn = false
  private savedConversationId: string | undefined
  private readonly savingConversationIds = new Map<string, Promise<void>>()
  private steeredId: string | null = null
  private stopProjectEffect: (() => void) | undefined
  private stopFileWriteProgressEffect: (() => void) | undefined
  private readonly lifetime = new AbortController()
  private rebindInFlight: Promise<void> | undefined
  private readonly fileWriteToastId =
    `zookeeper-file-write:${crypto.randomUUID()}`
  private readonly promptRunning = signal(false)
  private restoringMigration = false

  private thumbnailEditPending = false
  private thumbnailRender?: AbortController
  private readonly writingFiles = signal(false)
  private projectWriteRevision = 0
  private readonly editReceipts: EditReceipts
  readonly hasPendingWork = computed(
    () =>
      this.promptRunning.value ||
      this.pendingTurn.value !== undefined ||
      this.queueSignal.value.some(
        ({ preparationFailed }) => !preparationFailed
      ) ||
      this.isResumingInterruptedTurn.value ||
      this.savingResults.value ||
      this.writingFiles.value
  )

  readonly savingResults = computed(
    () =>
      'projectHost' in this.deps &&
      !!this.deps.clientCommands?.savingResults?.value
  )

  private editor?: ModelingEditor
  private legacyHistory?: ZookeeperEditPatchHistory
  private legacyFileRequestProcessor: ZookeeperFileRequestProcessor

  get activity() {
    return 'projectHost' in this.deps ? this.deps.activity : undefined
  }

  get originTabId() {
    if ('projectHost' in this.deps)
      return (
        this.pendingTurn.peek()?.message.originTabId ??
        this.deps.clientCommands?.originTabId?.()
      )
  }

  get pendingConsent() {
    if ('projectHost' in this.deps)
      return this.deps.clientCommands?.pendingConsent
  }

  constructor(private readonly deps: ZookeeperSessionControllerDependencies) {
    this.editReceipts = deps.editReceipts ?? new EditReceipts()
    this.editor =
      'projectHost' in deps
        ? (deps.projectHost.activeEditor() ?? undefined)
        : deps.kclManager
    this.apiToken = deps.apiToken
    this.projectId = deps.projectId
    this.projectPath = deps.projectReference.path
    this.projectReference = deps.projectReference
    if (deps.background || 'projectHost' in deps) {
      const project = deps.projectReference
      this.lastReadyProjectContext = {
        project,
        file: {
          path: project.default_file,
          name: fsZds.basename(project.default_file),
          children: null,
        },
        path: project.default_file,
        editor: 'projectHost' in deps ? undefined : deps.kclManager,
        fileNames: {},
      }
    }
    const clientCommands =
      'projectHost' in deps
        ? deps.clientCommands
        : deps.libraryProjects
          ? {
              ...createProjectReferenceCommands({
                entries: deps.libraryProjects,
                fileOperations: deps.fileOperations,
                getApiToken: () => this.apiToken,
              }),
              accountId: deps.accountId,
              prepareTurn: () =>
                getApplicationInstructions(deps.accountId, deps.fileOperations),
            }
          : undefined
    this.actor = createZookeeperManagerActor(
      deps.apiToken,
      clientCommands,
      this.projectPath,
      deps.reasoningModes,
      {
        has: (id) => this.editReceipts.paths.has(id),
        discarded: (conversationId) => {
          this.editReceipts.warnings.record(this.projectPath, conversationId)
          toast.error(
            `Could not verify the late edits in ${getProjectDisplayName(this.getProject())}. Your saved work was kept.`,
            { id: 'zookeeper-unverified-edits:' + conversationId }
          )
        },
        resume: (previous, files) =>
          this.editReceipts.resume(this.projectPath, previous, files),
        pending: (requestId, edit) =>
          this.legacyFileRequestProcessor.hasBufferedEdit(requestId, edit),
      }
    )
    this.legacyHistory = this.createEditHistory()
    this.legacyFileRequestProcessor = this.createFileRequestProcessor()
    this.startFileWriteProgressEffect()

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
      const project = this.getReadyZdsProject()
      const scoped = this.shellContext()
      const model =
        'projectHost' in deps
          ? (deps.projectHost.activeEditor() ?? undefined)
          : this.editor
      if (
        model !== this.editor &&
        !this.promptRunning.value &&
        !this.writingFiles.value
      )
        void untracked(() => this.rebindEditor(model)).catch(reportRejection)
      if (scoped) this.lastReadyProjectContext = scoped
      else if (project && this.editor) {
        this.lastReadyProjectContext = projectContextFor(project, this.editor)
      }

      untracked(() => {
        const snapshot = this.actor.getSnapshot()
        if (project || scoped)
          this.continueCheck(snapshot, this.resumeInterruptedTurnPending)
        this.flushQueue(snapshot)
      })
    })

    this.handleSnapshot(this.actor.getSnapshot())
  }

  private createEditHistory() {
    const editor = this.editor
    if (!editor) {
      if (!('projectHost' in this.deps)) return
      const host = this.deps.projectHost
      return new ZookeeperEditPatchHistory(
        {
          findEditor: (path) => {
            if (host.isDetached?.()) return
            const documents = host.documents?.()
            const current = documents?.editors.find(
              (item) => item.src.peek() === path
            )
            if (
              !documents ||
              !current ||
              current.binary ||
              current.signal.aborted ||
              current.readOnly.peek()
            )
              return
            const state = documents.saving.state(current).peek()
            if (!state.dirty && !state.saving) return current
          },
        },
        this.deps.fileOperations,
        (path) => !!host.identity() && host.project()?.path === path
      )
    }
    return new ZookeeperEditPatchHistory(
      editor,
      this.deps.fileOperations,
      (path) => {
        if ('projectHost' in this.deps) {
          const current = this.shellContext()
          return current?.editor === editor && current.project.path === path
        }
        return this.getReadyZdsProject()?.projectIORefSignal.value.path === path
      }
    )
  }

  private createFileRequestProcessor(initialLastMessageId?: number) {
    const deps = this.deps
    return new ZookeeperFileRequestProcessor({
      initialLastMessageId,
      editReceipts: this.editReceipts,
      migrationProjectId: this.migrationProjectId(),
      getProject: () => this.getProject(),
      history: this.legacyHistory,
      isEditorCurrent: () => {
        if ('projectHost' in deps)
          return (
            (!this.editor || deps.projectHost.activeEditor() === this.editor) &&
            !!deps.projectHost.identity()
          )
        const project = this.getZdsProject()
        const editor = project?.executingEditor.value
        return (
          project !== undefined &&
          (editor === deps.kclManager ||
            (this.active && (editor === null || editor === undefined)))
        )
      },
      isBackground: () =>
        'projectHost' in deps
          ? !!deps.projectHost.isDetached?.()
          : this.getReadyZdsProject() === undefined,
      isSessionCurrent: () => this.active,
      kclManager: this.editor,
      session: 'projectHost' in deps ? undefined : deps.session,
      refreshOpening: 'projectHost' in deps ? deps.refreshOpening : undefined,
      projectOperations: deps.projectOperations,
      prepareModelReveal:
        'projectHost' in deps
          ? (id) => deps.prepareModelReveal?.(id, this.hasPendingWork)
          : undefined,
      onProjectFilesChanged: () => this.thumbnailRender?.abort(),
      syncSavedEdits:
        'projectHost' in deps
          ? (edits) => this.syncSavedEdits(deps.projectHost, edits)
          : undefined,
      onDetachedThumbnailNeeded:
        'projectHost' in deps
          ? undefined
          : () => {
              this.thumbnailEditPending = true
            },
      onQueueIdle: () => {
        this.projectWriteRevision += 1
        const snapshot = this.actor.getSnapshot()
        this.updatePendingWrites(snapshot)
        this.refreshDetachedThumbnail(snapshot)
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
  }

  // A Home chat can outlive its view. The processor retains the editor that
  // owns this turn's undo history, but new views need the committed text too.
  private syncSavedEdits(host: ProjectHost, edits: readonly ProjectFileEdit[]) {
    if (!host.identity() || host.isDetached?.()) return
    const model = host.activeEditor()
    const documents = host.documents?.()
    batch(() => {
      for (const { path, contents } of edits) {
        if (typeof contents !== 'string') continue
        const editor = documents?.editors.find(
          (item) => item.src.peek() === path
        )
        if (editor && documents) {
          const state = documents.saving.state(editor).peek()
          if (editor.signal.aborted || state.dirty || state.saving) continue
        }
        // Apply through Modeling first so its runtime sees the text before
        // the shared document publishes it. The processor schedules execution
        // for the bound model when this batch is complete.
        if (model?.path === path && model.code !== contents) {
          model.applyProjectCode(contents, 'grouped')
          if (model !== this.editor) model.refreshAfterEdit()
        }
        if (editor && documents) {
          const changes = buildMinimalDocumentChange(
            editor.contents.peek(),
            contents
          )
          if (changes)
            editor.dispatch({
              changes,
              annotations: Transaction.addToHistory.of(false),
            })
          documents.saving.adopt(editor, contents)
        }
      }
    })
  }

  private startFileWriteProgressEffect() {
    this.stopFileWriteProgressEffect = effect(() => {
      const progress = this.legacyFileRequestProcessor.fileWriteProgress.value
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

  async rebindEditor(kclManager: ModelingEditor | undefined): Promise<void> {
    if (!this.active || this.editor === kclManager) {
      return
    }
    if (this.rebindInFlight) {
      await this.rebindInFlight
      // Project hosts resolve the live view after draining, so intermediate
      // switches don't need to resurrect a view that has since closed.
      if ('projectHost' in this.deps) return
      return this.rebindEditor(kclManager)
    }

    const rebind = this.performRebind(kclManager)
    this.rebindInFlight = rebind
    try {
      await rebind
    } finally {
      if (this.rebindInFlight === rebind) {
        this.rebindInFlight = undefined
        if (this.active) {
          const snapshot = this.actor.getSnapshot()
          this.continueCheck(snapshot, this.resumeInterruptedTurnPending)
          this.flushQueue(snapshot)
        }
      }
    }
  }

  private async performRebind(
    kclManager: ModelingEditor | undefined
  ): Promise<void> {
    // The current processor owns any live edits still awaiting history.
    // Returning to the editor must not replace it before those edits queue.
    const canRebind = (snapshot: ZookeeperSnapshot) =>
      !snapshot.context.awaitingResponse &&
      !snapshot.context.waitingForPrompt &&
      !this.legacyFileRequestProcessor.awaitingEditHistory
    if (!canRebind(this.actor.getSnapshot())) {
      await waitFor(this.actor, canRebind, {
        signal: this.lifetime.signal,
        timeout: Infinity,
      }).catch((error: unknown) => {
        if (this.active) return Promise.reject(error)
      })
    }
    if (!this.active) {
      return
    }
    // End-of-stream can arrive before the final storage write. Disposing
    // immediately would invalidate the remaining edits in this turn.
    if (this.legacyFileRequestProcessor.hasPendingRequests) {
      await this.legacyFileRequestProcessor.waitForQueuedRequests()
      if (!this.active) return
    }
    await this.legacyFileRequestProcessor.dispose()
    if (!this.active) {
      return
    }
    this.stopFileWriteProgressEffect?.()
    this.legacyHistory?.finishPending()
    this.legacyHistory?.dispose()
    this.editor =
      'projectHost' in this.deps
        ? (this.deps.projectHost.activeEditor() ?? undefined)
        : kclManager
    this.projectReference =
      this.getZdsProject()?.projectIORefSignal.value ?? this.projectReference
    this.legacyHistory = this.createEditHistory()
    this.legacyFileRequestProcessor = this.createFileRequestProcessor(
      this.actor.getSnapshot().context.lastMessageId
    )
    this.startFileWriteProgressEffect()
  }

  runConversationAction(
    conversationId: string,
    action: ConversationAction
  ): Error | undefined {
    if (this.restoringMigration)
      return new Error(
        'The project is restoring migration files. Try again shortly.'
      )
    if (!this.active || this.isClearingChatSignal.peek())
      return new Error('The conversation is changing. Try again shortly.')

    const snapshot = this.actor.getSnapshot()
    const currentId =
      snapshot.context.conversationId ?? this.savedConversationId
    if (currentId === conversationId) {
      if (action.type === 'resume')
        this.resumeCurrentConversation(conversationId, snapshot)
      else
        this.enqueuePrompt(action.prompt, undefined, [], {
          quickConversationId: conversationId,
        })
      return
    }

    if (!this.conversationIdsSignal.peek().includes(conversationId))
      return new Error('This conversation is not available in the project.')
    if (!this.isReadyForPrompt(snapshot) || this.queueSignal.peek().length)
      return new Error(
        action.type === 'resume'
          ? 'Another conversation in this project is busy.'
          : 'Another conversation in this project is busy. Try again shortly.'
      )

    void this.switchConversation(conversationId, () => {
      if (action.type === 'resume') {
        this.requestedResumeId = conversationId
      } else if (
        this.switchingQuickPrompt.peek()?.conversationId === conversationId
      ) {
        this.enqueuePrompt(action.prompt, undefined, [], {
          quickConversationId: conversationId,
        })
        this.switchingQuickPrompt.value = undefined
      }
    })
    if (action.type === 'prompt') {
      this.switchingQuickPrompt.value = {
        conversationId,
        summary: summarizePrompt(action.prompt),
      }
    }
  }

  cancelQueuedQuickPrompt(conversationId: string): boolean {
    if (this.quickPromptPreview.peek()?.conversationId !== conversationId)
      return false
    const message = this.queueSignal
      .peek()
      .find(({ quickConversationId }) => quickConversationId === conversationId)
    if (message) this.removeQueued(message.id)
    else this.switchingQuickPrompt.value = undefined
    return true
  }

  activeFilePath() {
    return 'projectHost' in this.deps
      ? this.shellContext()?.path
      : this.editor?.path
  }
  editWarning(conversationId: string) {
    const dismiss = this.editReceipts.warnings.forChat(
      this.projectPath,
      conversationId
    )
    if (!dismiss) return
    return () => {
      if (
        !this.active ||
        this.currentConversationIdSignal.peek() !== conversationId
      )
        return
      dismiss()
      this.flushQueue(this.actor.getSnapshot())
    }
  }
  private queuePaused() {
    const id = this.currentConversationIdSignal.peek()
    return !!id && !!this.editReceipts.warnings.forChat(this.projectPath, id)
  }
  waitForProjectEdits() {
    return this.legacyFileRequestProcessor.waitForQueuedRequests()
  }

  sendOrQueue(
    prompt: string,
    mode: MlCopilotModeId | undefined,
    attachments: File[]
  ) {
    return this.enqueuePrompt(prompt, mode, attachments)
  }

  // File collection can outlive the presentation that submitted the prompt.
  // Keep the originating file and tab even while opening a new chat for STEP.
  private promptOrigin(context: QueuedProjectContext | undefined) {
    return {
      originTabId:
        'projectHost' in this.deps
          ? this.deps.clientCommands?.currentTabId?.()
          : undefined,
      file: context && {
        context,
        source: this.detachedFile(context.path)?.source,
      },
    }
  }

  private enqueuePrompt(
    prompt: string,
    mode: MlCopilotModeId | undefined,
    attachments: File[],
    {
      quickConversationId,
      migration,
    }: Pick<QueuedPrompt, 'quickConversationId' | 'migration'> = {}
  ) {
    if (!this.active || this.isClearingChatSignal.peek()) {
      return false
    }

    const project = this.getReadyZdsProject()
    const context =
      project && this.editor
        ? projectContextFor(project, this.editor)
        : this.lastReadyProjectContext
    const message: QueuedPrompt = {
      id: migration?.request_id ?? crypto.randomUUID(),
      text: prompt,
      mode,
      attachments,
      quickConversationId,
      migration,
      ...this.promptOrigin(context),
    }
    const queue = this.queueSignal.peek()
    this.queueSignal.value = [...queue, message]
    const snapshot = this.actor.getSnapshot()
    const conversation = snapshot.context.conversation
    if (
      queue.length === 0 &&
      !this.queuePaused() &&
      !this.pendingTurn.peek() &&
      conversation &&
      this.snapshotConversationState(snapshot, conversation).status !==
        'working'
    ) {
      this.markPendingTurn(snapshot, message)
    }
    this.flushQueue(snapshot)
    return true
  }

  migrateKcl() {
    if (!this.active || this.isClearingChatSignal.peek()) {
      return
    }
    const projectId = this.migrationProjectId()
    if (!projectId) {
      toast.error('Save the project before migrating to KCL 3.0.')
      return
    }
    const requestId = crypto.randomUUID()
    this.enqueuePrompt(KCL_MIGRATION_PROMPT, undefined, [], {
      migration: {
        request_id: requestId,
        project_snapshot: { project_id: projectId, snapshot_id: requestId },
      },
    })
  }

  private migrationProjectId() {
    const project = this.getProject()
    if (project?.cloudProjectId) return `cloud:${project.cloudProjectId}`
    if (project && this.projectId) return `local:${this.projectId}`
  }

  async restoreMigration(requestId: string) {
    if (this.restoringMigration) return
    const project = this.getZdsProject()
    const { conversationId } = this.actor.getSnapshot().context
    const storage =
      'projectHost' in this.deps
        ? undefined
        : this.deps.session.storageFor(this.projectPath)
    const token = this.apiToken
    const isCurrent = () => {
      const snapshot = this.actor.getSnapshot()
      const original = getRestorableMigrationOriginal(
        this.projectPath,
        snapshot.context.conversation?.exchanges.at(-1),
        snapshot.context.migrationOriginals
      )
      return (
        this.active &&
        this.apiToken === token &&
        this.getZdsProject() === project &&
        storage?.writeAvailability.peek().writable === true &&
        snapshot.context.conversationId === conversationId &&
        original?.requestId === requestId &&
        original.projectId === this.migrationProjectId() &&
        !this.isClearingChatSignal.peek() &&
        !this.activeSubmission &&
        this.isReadyForPrompt(snapshot)
      )
    }
    if (!project || !isCurrent()) {
      toast.error(
        'Restore is available when this project and its migration chat are idle.'
      )
      return
    }
    this.restoringMigration = true
    let writing = false
    try {
      const edits = await fetchMigrationOriginal(
        requestId,
        this.projectPath,
        token
      )
      if (!isCurrent()) return
      const editors = [...project.editors.values()]
      const saved = await Promise.all(
        editors.map((editor) => editor.flushWriteToFile())
      )
      if (saved.includes(false)) {
        toast.error('Save your open files before restoring.')
        return
      }
      await flushActiveTextFileWrite()
      if (hasPendingActiveTextFileWrite(this.projectPath)) {
        toast.error(
          'Wait for your open files to finish saving before restoring.'
        )
        return
      }
      if (!isCurrent()) return
      writing = true
      await this.trackPersistence(
        this.deps.projectOperations.applyEdits(this.projectPath, edits)
      )
      if (!isCurrent()) return
      for (const editor of editors) {
        const file = edits.find((edit) => edit.path === editor.path)
        if (file && !editor.hasUnsavedLocalChanges()) {
          editor.synchronizeCurrentEditorAfterDirectGlobalReplay({
            filePath: editor.path,
            nextContent: new TextDecoder().decode(file.contents),
            shouldSyncRust: false,
          })
        }
      }
      const text = activeTextFileSignal.peek()
      if (text && edits.some((edit) => edit.path === text.path)) {
        await openActiveTextFile(this.deps.fileOperations, text.path)
      }
      await project.reloadFilesFromStorage(isCurrent)
      if (isCurrent()) {
        this.actor.send({
          type: ZookeeperManagerTransitions.MigrationRestored,
          requestId,
        })
        toast.success('Original migration files restored.')
      }
    } catch (error) {
      if (writing && isCurrent()) {
        await project.reloadFilesFromStorage(isCurrent).catch(reportRejection)
        toast.error(
          'Restore did not finish. Some files may have changed. You can retry Restore.'
        )
        reportRejection(error)
        return
      }
      trap(
        error instanceof Error
          ? error
          : new Error('Could not restore original files.')
      )
    } finally {
      this.restoringMigration = false
      this.flushQueue(this.actor.getSnapshot())
    }
  }

  removeQueued(id: string) {
    if (this.pendingTurn.peek()?.message.id === id)
      this.pendingTurn.value = undefined
    if (this.activeSubmission?.messageId === id) {
      this.activeSubmission = undefined
    }
    if (this.steeredId === id) {
      this.steeredId = null
    }
    this.queueSignal.value = this.queueSignal
      .peek()
      .filter((message) => message.id !== id)
    this.updateConversationSignals(this.actor.getSnapshot())
    this.flushQueue(this.actor.getSnapshot())
  }

  steer(id: string) {
    const snapshot = this.actor.getSnapshot()
    if (
      !this.active ||
      this.queuePaused() ||
      this.showManualConnect.peek() ||
      !snapshot.matches(ZookeeperManagerStates.Ready) ||
      snapshot.context.abruptlyClosed ||
      this.isResumingInterruptedTurn.peek() ||
      !this.queueSignal.peek().some((message) => message.id === id)
    )
      return
    this.stopPendingResume()
    this.steeredId = id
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
      const pending = this.pendingTurn.peek()
      if (pending) this.removeQueued(pending.message.id)
      this.actor.send({ type: ZookeeperManagerTransitions.Cancel })
    }
  }

  private stopPendingResume() {
    this.requestedResumeId = undefined
    this.userStoppedTurn = true
    // Cancel stops the resume, but a reconnect still has to recognize
    // echoes of the original request while its history is incomplete.
    const pending = this.autoResumeAfterDisconnect.peek()
    if (pending)
      this.autoResumeAfterDisconnect.value = { ...pending, paused: true }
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
    const retry = this.retryLookup.peek()
    if (retry) {
      this.retryLookup.value = undefined
      retry()
      return
    }
    const snapshot = this.actor.getSnapshot()
    const actorConversationId = snapshot.context.conversationId
    if (actorConversationId === undefined && !this.lookupLoaded) {
      this.reconnectAfterLookup = true
      return
    }

    this.reconnectAfterLookup = false
    const conversationId = actorConversationId ?? this.savedConversationId
    if (conversationId === uuidNIL) {
      return
    }

    const interrupted = this.autoResumeAfterDisconnect.peek()
    if (interrupted?.paused && !this.userStoppedTurn)
      this.autoResumeAfterDisconnect.value = {
        ...interrupted,
        paused: false,
      }
    this.actor.send({
      type: ZookeeperManagerTransitions.CacheSetupAndConnect,
      refParentSend: this.actor.send,
      conversationId,
      interruptedRequestId:
        interrupted?.conversationId === conversationId
          ? interrupted?.requestId
          : undefined,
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
    const pending = this.autoResumeAfterDisconnect.peek()
    if (pending && !this.userStoppedTurn) {
      // Resume also has to recover the prompt before collecting its files.
      if (pending.paused) {
        if (snapshot.context.replayNextCursor)
          this.actor.send({ type: ZookeeperManagerTransitions.ReplayPageFetch })
        else {
          this.actor.send({ type: ZookeeperManagerTransitions.AbruptClose })
          this.reconnect()
        }
      }
      return
    }
    // The drawer can request Resume even before the chat has loaded.
    // Never send the current file for a prompt the user hasn't seen yet.
    if (!snapshot.context.conversation?.exchanges.at(-1)?.request) {
      toast.error(
        'Open the chat and click Resume again once the original prompt loads.',
        { id: 'zookeeper-resume-history' }
      )
      return
    }
    if (
      'projectHost' in this.deps &&
      !this.projectInputs(this.lastReadyProjectContext)
    ) {
      toast.error('Open a file in this project before resuming.', {
        id: 'zookeeper-file-required',
      })
      return
    }
    this.rememberTurnFile(undefined, this.interruptedRequestId(snapshot))
    // Manual Resume starts in the selected tab. Automatic reconnects
    // keep the tab that issued the original request.
    const { conversationId, conversation } = snapshot.context
    const request = conversation?.exchanges.at(-1)?.request
    if (
      'projectHost' in this.deps &&
      conversationId &&
      isMlCopilotUserRequest(request) &&
      request.correlation_id
    )
      this.deps.clientCommands?.capturePromptOrigin?.(
        request.correlation_id,
        conversationId
      )
    this.userStoppedTurn = false
    this.resumeInterruptedTurnPending = true
    this.isResumingInterruptedTurnSignal.value = true
    this.continueCheck(snapshot, true)
  }

  private resumeCurrentConversation(
    conversationId: string,
    snapshot: ZookeeperSnapshot
  ) {
    if (snapshot.matches(ZookeeperManagerStates.WaitForContinueCheck)) {
      this.resumeInterruptedTurn()
    } else if (
      snapshot.context.abruptlyClosed ||
      snapshot.context.setupFailed
    ) {
      this.requestedResumeId = conversationId
      this.reconnect()
    } else if (!snapshot.matches(ZookeeperManagerStates.Ready)) {
      this.requestedResumeId = conversationId
    }
  }

  startConversation(first?: FirstPrompt) {
    if (!first) {
      if (this.selectDuringLookup(undefined)) {
        void this.clearActiveConversation()
        return Promise.resolve()
      }
      return this.switchConversation(undefined)
    }
    if (!this.active || !this.projectInputs())
      return Promise.reject(
        new Error('Open a project file to start Zookeeper.')
      )
    if (
      this.isClearingChatSignal.peek() ||
      this.restoringMigration ||
      this.hasPendingWork.peek() ||
      this.queueSignal.peek().length ||
      !this.isReadyForPrompt(this.actor.getSnapshot())
    )
      return Promise.reject(
        new Error('Wait for Zookeeper to finish before starting a new chat.')
      )
    return this.switchConversation(undefined, undefined, {
      ...first,
      id: crypto.randomUUID(),
      ...this.promptOrigin(this.shellContext()),
    })
  }

  private clearActiveConversation() {
    const projectId = this.projectId
    if (!projectId || projectId === uuidNIL) return
    return this.trackPersistence(
      this.deps.conversationStore.clearActiveConversation(projectId)
    ).catch(reportRejection)
  }

  // A visit can select a draft or saved chat after the project mounts but
  // before history arrives. Keep the read and override just its selection.
  private selectDuringLookup(conversationId: string | undefined) {
    if (this.lookupLoaded || !this.active || !('projectHost' in this.deps))
      return false
    // A known chat or draft can switch immediately once history arrives.
    // A missing choice still supersedes any automatic access check.
    const ids = this.conversationIdsSignal.peek()
    if (ids.length && (!conversationId || ids.includes(conversationId)))
      return false
    const checkingAccess = ids.length > 0 && this.useHistorySelection
    this.useHistorySelection = false
    this.savedConversationId = conversationId
    this.currentConversationIdSignal.value = conversationId
    if (checkingAccess)
      this.retryLookup.value = () =>
        this.loadConversationId(this.savedConversationId)
    else if (this.retryLookup.peek()) this.reconnect()
    return true
  }

  openConversation(conversationId: string) {
    if (this.selectDuringLookup(conversationId)) return Promise.resolve()
    if (!this.conversationIdsSignal.peek().includes(conversationId)) {
      if (this.active) {
        toast.error('This chat is unavailable in this project.', {
          id: 'zookeeper-unavailable-chat',
        })
      }
      return Promise.resolve()
    }
    return this.switchConversation(conversationId)
  }

  private async switchConversation(
    conversationId: string | undefined,
    onSwitched?: () => void,
    first?: QueuedPrompt
  ) {
    if (!this.active || this.isClearingChatSignal.peek()) {
      return
    }

    this.thumbnailEditPending = false
    this.isClearingChatSignal.value = true
    this.turnFile = undefined
    this.activeSubmission = undefined
    this.continueCheckGeneration += 1
    this.continueCheckInFlight = false
    this.autoResumeAfterDisconnect.value = undefined
    this.autoResumeAttemptsForTurn = 0
    this.resumeInterruptedTurnPending = false
    this.isResumingInterruptedTurnSignal.value = false
    this.requestedResumeId = undefined
    this.reconnectAfterLookup = false
    this.reconcileReconnect(this.actor.getSnapshot())
    const generation = ++this.clearOperationGeneration
    const isCurrentOperation = () =>
      this.active &&
      this.clearOperationGeneration === generation &&
      this.isClearingChatSignal.peek()
    if (!isCurrentOperation()) {
      return
    }

    this.steeredId = null
    batch(() => {
      this.queueSignal.value = first ? [first] : []
      this.switchingQuickPrompt.value = undefined
      this.pendingTurn.value = undefined
      this.lookupLoaded = true
      this.useHistorySelection = false
      this.retryLookup.value = undefined
      this.savedConversationId = conversationId
      this.lastSavedConversationId = conversationId
      this.currentConversationIdSignal.value = conversationId
    })

    const clearSelection =
      conversationId === undefined ? this.clearActiveConversation() : undefined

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
      this.legacyHistory?.finishPending()
      void Promise.all([
        this.legacyFileRequestProcessor.reset(),
        clearSelection,
      ]).then(() => {
        if (!isCurrentOperation()) {
          return
        }
        this.legacyHistory?.reset()
        this.actor.send({
          type: ZookeeperManagerTransitions.CacheSetupAndConnect,
          refParentSend: this.actor.send,
          conversationId,
        })
        this.isClearingChatSignal.value = false
        this.reconcileReconnect(this.actor.getSnapshot())
        onSwitched?.()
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

    this.thumbnailRender?.abort()
    this.active = false
    this.lifetime.abort()
    this.liveEditCheck?.cancel()
    this.clearOperationGeneration += 1
    this.continueCheckGeneration += 1
    this.clearReconnectTimer()
    clearTimeout(this.editRecoveryTimer)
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

    this.updateBilling(false)
    this.legacyHistory?.finishPending()
    const workerDisposal = this.legacyFileRequestProcessor
      .dispose()
      .finally(() => this.legacyHistory?.dispose())
    this.disposal = Promise.allSettled([
      workerDisposal,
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

  private getZdsProject(): ZDSProject | undefined {
    if ('projectHost' in this.deps) return
    const project = this.deps.project.value
    return project?.projectIORefSignal.value.path === this.projectPath
      ? project
      : undefined
  }

  private getReadyZdsProject(): ZDSProject | undefined {
    const project = this.getZdsProject()
    return project &&
      this.editor &&
      project.executingEditor.value === this.editor &&
      project.executingFileEntry.value.path === this.editor.path
      ? project
      : undefined
  }

  private shellContext(): QueuedProjectContext | undefined {
    if (!('projectHost' in this.deps)) return
    const host = this.deps.projectHost
    const project = host.project()
    const source = host.activeSource()
    const model = host.activeEditor()
    const file = source?.file ?? host.activeFile()
    if (!project || !file || !host.identity()) return
    const editor = model?.path === file.path ? model : undefined
    return {
      project,
      file,
      path: file.path,
      code: source?.code ?? editor?.code,
      isBinary: source?.isBinary,
      editor,
      fileNames: editor?.fileNames ?? {},
    }
  }

  private getProject(): Project {
    return (
      ('projectHost' in this.deps
        ? this.deps.projectHost.project()
        : this.getZdsProject()?.projectIORefSignal.value) ??
      this.projectReference
    )
  }

  private projectInputs(fallback?: QueuedProjectContext) {
    if ('projectHost' in this.deps) {
      const shell = this.shellContext()
      if (shell) return { ...shell, live: undefined, shell: true }
      // Keep the original file identity and resolve its current contents below.
      if (fallback && this.deps.projectHost.isDetached?.())
        return { ...fallback, live: undefined, shell: false }
      return
    }
    const live = this.getReadyZdsProject()
    if (live && this.editor)
      return { ...projectContextFor(live, this.editor), live, shell: false }
    if (fallback && !this.getZdsProject())
      return { ...fallback, live: undefined, shell: false }
  }

  private interruptedRequestId(snapshot: ZookeeperSnapshot) {
    const { conversation, migrationOriginals } = snapshot.context
    const exchange = conversation?.exchanges.at(-1)
    // migrate_kcl sends the migration ID. Its local user message has a
    // separate correlation ID which is absent from the replay.
    if (exchange?.migrationRequestId) return exchange.migrationRequestId
    if (!isMlCopilotUserRequest(exchange?.request)) return
    const request = exchange.request
    if (request.correlation_id || request.content !== KCL_MIGRATION_PROMPT)
      return request.correlation_id
    return getMigrationOriginal(this.projectPath, exchange, migrationOriginals)
      ?.requestId
  }

  private rememberTurnFile(
    context = this.lastReadyProjectContext,
    requestId?: string
  ) {
    if (!context || !('projectHost' in this.deps)) return
    this.turnFile = {
      context,
      source: this.detachedFile(context.path)?.source,
      requestId,
    }
  }

  private trackTurnFile(snapshot: ZookeeperSnapshot) {
    if (!('projectHost' in this.deps)) return
    if (!snapshot.context.awaitingResponse) {
      if (this.isReadyForPrompt(snapshot)) this.turnFile = undefined
      return
    }
    const requestId = this.interruptedRequestId(snapshot)
    if (
      this.turnFile &&
      (!this.turnFile.requestId || this.turnFile.requestId === requestId)
    ) {
      // Local sends capture the file before encoding assigns a request ID.
      this.turnFile.requestId = requestId
      return
    }
    if (snapshot.context.abruptlyClosed) return

    // A live prompt from another client starts its own turn and retry budget.
    // Match its file against this opening, never the previous prompt's draft.
    this.turnFile = undefined
    this.autoResumeAttemptsForTurn = 0
    this.userStoppedTurn = false
    const context = this.lastReadyProjectContext
    if (!context) return
    const request = snapshot.context.conversation?.exchanges.at(-1)?.request
    if (isMlCopilotUserRequest(request) && request.active_file) {
      const applicationProjectDirectory = getParentAbsolutePath(
        context.project.path
      )
      const matches = (currentFileEntry: FileEntry) =>
        activeFileRelativeToProject({
          currentFileEntry,
          applicationProjectDirectory,
        }) === request.active_file
      if (!matches(context.file)) {
        const project = this.deps.opening?.project.peek()
        if (!project) return
        const file = listProjectFiles(project.contents.children).find(matches)
        if (!file) return
        this.rememberTurnFile(
          {
            project: context.project,
            file,
            path: file.path,
            fileNames: {},
            isBinary: !file.path.toLowerCase().endsWith(FILE_EXT),
          },
          requestId
        )
        return
      }
    }
    this.rememberTurnFile(context, requestId)
  }

  private resumeInputs() {
    return this.turnInputs(this.turnFile, true)
  }

  private turnInputs(turn: TurnFile | undefined, allowReplacement: boolean) {
    const current = this.projectInputs(this.lastReadyProjectContext)
    if (!turn || !('projectHost' in this.deps)) return current
    // Follow renames of the sending document, never a second tab's editor.
    // A reply that removes the file can still supply a new entrypoint.
    // An unsent prompt must never silently target a different file.
    const { context } = turn
    const path = turn.source?.peek() ?? context.path
    if (current?.shell && current.path === path) return current
    const project = this.deps.opening?.project.peek()
    const file = project
      ? (listProjectFiles(project.contents.children).find(
          (item) => item.path === path
        ) ?? (allowReplacement ? resolveProjectEntrypoint(project) : undefined))
      : context.file
    if (!file) return
    const retained = this.detachedFile(file.path)
    const sameFile = file.path === context.path
    return {
      ...context,
      live: undefined,
      shell: false,
      file,
      path: file.path,
      editor: undefined,
      code: retained?.draft,
      fileNames: sameFile ? context.fileNames : {},
      isBinary:
        retained?.binary ??
        (sameFile
          ? context.isBinary
          : !file.path.toLowerCase().endsWith(FILE_EXT)),
    }
  }

  private detachedFile(path: string) {
    if ('projectHost' in this.deps) {
      const documents = this.deps.projectHost.documents?.()
      const editor = documents?.editors.find(
        (item) => item.src.peek() === path && !item.signal.aborted
      )
      if (editor && documents) {
        const state = documents.saving.state(editor).peek()
        return {
          source: editor.src,
          binary: !!editor.binary,
          draft:
            !editor.binary && (state.dirty || state.saving)
              ? editor.contents.peek()
              : undefined,
        }
      }
    }
  }

  private async detachedContents(path: string) {
    // A previous response may have changed a clean file in the background.
    return (
      this.detachedFile(path)?.draft ??
      readTextFile(this.deps.fileOperations, path)
    )
  }

  private collectFiles(
    { project, path, fileNames, isBinary }: QueuedProjectContext,
    contents: string,
    options: { kclOnly?: boolean; skipUnreadableFiles?: boolean } = {}
  ) {
    return collectProjectFiles({
      exclude: isSavedResult,
      fileOperations: this.deps.fileOperations,
      selectedFileContents: contents,
      // Only text editors can override the file's stored bytes with a draft.
      selectedFilePath: isBinary ? undefined : path,
      fileNames,
      projectContext: project,
      ...options,
    })
  }

  // An exhausted page lookup can leave a peer's edits waiting for its
  // first live reply. Don't resume an older turn with those edits pending.
  private waitingForEdits(snapshot: ZookeeperSnapshot) {
    return (
      !!snapshot.context.waitingForPrompt ||
      !!snapshot.context.replyTo?.unconfirmedEdits?.length ||
      this.legacyFileRequestProcessor.awaitingEditHistory
    )
  }

  // A clean file can change on disk without a draft or path change.
  private writesSettledAt(revision: number) {
    return (
      !this.waitingForEdits(this.actor.getSnapshot()) &&
      !this.legacyFileRequestProcessor.hasPendingRequests &&
      this.projectWriteRevision === revision
    )
  }

  private async process(
    message: QueuedPrompt,
    isCurrent: () => boolean
  ): Promise<boolean> {
    const { retryConversationId } = message
    const original =
      retryConversationId || message.originTabId ? message.file : undefined
    const context = original
      ? this.turnInputs(original, false)
      : this.projectInputs(message.file?.context)
    if (
      (original && !context) ||
      (retryConversationId &&
        retryConversationId !== this.actor.getSnapshot().context.conversationId)
    )
      return Promise.reject(
        new Error('Open the original chat and file to retry this prompt.')
      )
    if (!context) return false
    const {
      text: prompt,
      mode,
      attachments,
      quickConversationId,
      migration,
    } = message
    const {
      live: zdsProject,
      project,
      file: loaderFile,
      editor: kclManager,
      path: editorPath,
      code: capturedCode,
    } = context
    let editorCode = capturedCode ?? ''
    const selections =
      (zdsProject || context.shell) && kclManager
        ? kclManager.currentSelections
        : null
    const writeRevision = this.projectWriteRevision
    const lastReady = this.lastReadyProjectContext
    const isValidContext = () => {
      if (this.queuePaused() || !this.writesSettledAt(writeRevision))
        return false
      if (original) {
        const latest = this.turnInputs(original, false)
        return (
          latest?.path === editorPath &&
          latest.shell === context.shell &&
          (context.shell || lastReady === this.lastReadyProjectContext) &&
          latest.code === capturedCode &&
          latest.isBinary === context.isBinary &&
          latest.editor === kclManager
        )
      }
      // A retained background chat can finish collecting the inputs captured
      // for its own project, without borrowing the newly active editor.
      if ('projectHost' in this.deps && this.deps.projectHost.isDetached?.())
        return project.path === this.projectPath
      if (context.shell) {
        const current = this.shellContext()
        return (
          current?.path === editorPath &&
          current.code === capturedCode &&
          current.isBinary === context.isBinary &&
          current.editor === kclManager
        )
      }
      if ('projectHost' in this.deps) return !this.deps.projectHost.identity()
      return (
        (zdsProject &&
          this.isProjectEpochCurrent(
            zdsProject,
            loaderFile.path,
            editorPath,
            editorCode
          )) ||
        (!this.getZdsProject() && message.file !== undefined)
      )
    }
    const savedRevision = () => {
      if (
        migration ||
        !project.cloudProjectId ||
        !this.actor.getSnapshot().context.cloudProjectSave
      )
        return
      if ('projectHost' in this.deps) return this.deps.savedRevision()
      if (zdsProject && projectBuffersAreSaved(zdsProject))
        return this.deps.session.storageFor(project.path).savedRevision?.()
    }
    let revision: string | undefined
    let projectFiles: Awaited<ReturnType<typeof collectProjectFiles>>
    let resolveReferences: ResolveSelectionReferences | undefined
    try {
      // Save the chat ID in project.toml before capturing local files or the cloud revision.
      const save = this.saveConversationId(this.actor.getSnapshot(), {
        beforePrompt: true,
      })
      if (save) await save
      if (!this.active || !isCurrent() || !isValidContext()) return false
      revision = savedRevision()
      if (!zdsProject && !context.shell && !context.isBinary) {
        editorCode = await this.detachedContents(editorPath)
      }
      const promptInputs = await Promise.all([
        this.collectFiles(context, editorCode, {
          ...(migration && { skipUnreadableFiles: false }),
          ...(revision && { kclOnly: true }),
        }),
        kclManager?.prepareSelectionReferences(),
      ])
      projectFiles = promptInputs[0]
      if (revision) {
        const textChanged =
          !context.isBinary &&
          (await readTextFile(this.deps.fileOperations, editorPath)) !==
            editorCode
        if (textChanged || savedRevision() !== revision) {
          revision = undefined
          projectFiles = await this.collectFiles(context, editorCode)
        }
      }
      resolveReferences = promptInputs[1]
    } catch (error: unknown) {
      if (!this.active || !isCurrent() || !isValidContext()) {
        return false
      }
      return Promise.reject(error)
    }
    const snapshot = this.actor.getSnapshot()
    if (
      !this.active ||
      !isCurrent() ||
      !isValidContext() ||
      !this.isReadyForPrompt(snapshot)
    ) {
      return false
    }

    if (
      quickConversationId &&
      snapshot.context.conversationId !== quickConversationId
    ) {
      return Promise.reject(
        new Error('The quick prompt conversation has changed.')
      )
    }
    this.markPendingTurn(snapshot, message)
    this.rememberTurnFile(context, message.id)
    this.userStoppedTurn = false
    this.autoResumeAttemptsForTurn = 0
    this.actor.send({
      type: ZookeeperManagerTransitions.MessageSend,
      promptId: migration ? undefined : message.id,
      originTabId: message.originTabId,
      canSend: retryConversationId
        ? isValidContext
        : () => !this.queuePaused() && this.writesSettledAt(writeRevision),
      prompt,
      projectForPromptOutput: project,
      savedCloudRevision: revision,
      applicationProjectDirectory: getParentAbsolutePath(project.path),
      fileSelectedDuringPrompting: {
        entry: loaderFile,
        content: editorCode,
      },
      projectFiles,
      artifactGraph:
        (zdsProject || context.shell) && kclManager
          ? kclManager.artifactGraph
          : new Map(),
      engineApiCallId: kclManager?.engineApiCallId,
      ...(resolveReferences
        ? { selections, resolveReferences }
        : { selections: null }),
      mode,
      additionalFiles: attachments,
      ...(migration ? { migration } : {}),
    })
    return true
  }

  private markPendingTurn(snapshot: ZookeeperSnapshot, message: QueuedPrompt) {
    const { conversationId, conversation } = snapshot.context
    if (!conversationId || !conversation) return
    this.pendingTurn.value = {
      message,
      conversationId,
      exchangeCount: conversation.exchanges.length,
      summary: summarizePrompt(message.text),
    }
    this.updateConversationSignals(snapshot)
  }

  private updateConversationSignals(snapshot: ZookeeperSnapshot) {
    if (this.isClearingChatSignal.peek()) return

    const {
      conversationId: id,
      conversation,
      setupFailed,
      abruptlyClosed,
    } = snapshot.context
    this.currentConversationIdSignal.value =
      id ??
      ('projectHost' in this.deps || !this.lookupLoaded
        ? this.savedConversationId
        : undefined)
    const pending = this.pendingTurn.peek()
    if (pending) {
      const sending = snapshot.matches({
        [ZookeeperManagerStates.Ready]: {
          [ZookeeperManagerStates.Request]:
            ZookeeperManagerTransitions.MessageSend,
        },
      })
      // Another accepted prompt can interrupt encoding. Keep this one at the
      // front of the queue until the peer finishes and its writes drain.
      const peerStarted =
        pending.sending &&
        !sending &&
        snapshot.context.awaitingResponse &&
        this.interruptedRequestId(snapshot) !== pending.message.id
      const failed =
        !snapshot.context.awaitingResponse &&
        snapshot.matches({
          [ZookeeperManagerStates.Ready]: {
            [ZookeeperManagerStates.Request]: S.Await,
          },
        })
      if (
        pending.sending &&
        (abruptlyClosed ||
          peerStarted ||
          (failed &&
            (pending.message.retryConversationId ||
              snapshot.context.promptInputsChanged))) &&
        !setupFailed &&
        id === pending.conversationId
      ) {
        // A blocked resume can interrupt an unsent attachment. Keep the
        // prompt available for explicit retry without sending it on reconnect.
        const manualRetry =
          !!snapshot.context.resumeBlocked ||
          (failed && !snapshot.context.promptInputsChanged)
        const message = {
          ...pending.message,
          retryConversationId: pending.conversationId,
          preparationFailed: manualRetry,
        }
        this.activeSubmission = undefined
        if (this.steeredId === message.id) this.steeredId = null
        this.queueSignal.value = [
          message,
          ...this.queueSignal.peek().filter((item) => item.id !== message.id),
        ]
        this.pendingTurn.value =
          manualRetry || failed || peerStarted
            ? undefined
            : { ...pending, sending: false }
      } else if (sending && !pending.sending) {
        // A retry can reattach to another tab before the socket is ready.
        // Bind it to the file and workspace that started this send.
        const { message, conversationId } = pending
        this.pendingTurn.value = {
          ...pending,
          sending: true,
          message: this.turnFile
            ? {
                ...message,
                originTabId: this.originTabId,
                file: this.turnFile,
                retryConversationId: conversationId,
              }
            : message,
        }
      } else if (
        id !== pending.conversationId ||
        (!sending &&
          conversation &&
          conversation.exchanges.length > pending.exchangeCount) ||
        setupFailed ||
        abruptlyClosed ||
        (pending.sending && !sending)
      ) {
        this.pendingTurn.value = undefined
      }
    }
    if (!id || !conversation) return

    const details = this.liveConversationDetails.peek()
    const previous = details.get(id)
    const { status, question } = this.snapshotConversationState(
      snapshot,
      conversation
    )
    const notifications = this.deps.notifications?.peek()
    if (
      notifications &&
      this.promptRunning.peek() &&
      !snapshot.context.awaitingResponse &&
      !this.userStoppedTurn &&
      snapshot.matches(ZookeeperManagerStates.Ready) &&
      (status === 'complete' || status === 'question' || status === 'error')
    ) {
      const project = getProjectDisplayName(this.getProject())
      const body =
        status === 'error'
          ? 'Your prompt failed. Open the chat for details.'
          : promptResultPreview(conversation.exchanges.at(-1)?.deltasAggregated)
      const options = {
        toast: false,
        push: { desktop: { title: 'Zookeeper', body } },
      }
      if (status === 'question') {
        notifications.info(`Zookeeper requested input in ${project}.`, options)
      } else if (status === 'error') {
        notifications.error(
          `Zookeeper prompt failed in ${project}. Open the chat for details.`,
          options
        )
      } else {
        notifications.success(
          `Zookeeper finished a prompt in ${project}.`,
          options
        )
      }
    }
    const prompt = getConversationPromptSummary(conversation)
    const summary = prompt ?? previous?.summary
    const exchangeCount = conversation.exchanges.length
    if (
      status !== previous?.status ||
      question !== previous.question ||
      summary !== previous.summary ||
      exchangeCount !== previous.exchangeCount
    ) {
      this.liveConversationDetails.value = new Map(details).set(id, {
        status,
        question,
        summary,
        exchangeCount,
        updatedAt: prompt ? Date.now() : previous?.updatedAt,
      })
    }
  }

  private snapshotConversationState(
    snapshot: ZookeeperSnapshot,
    conversation: NonNullable<ZookeeperSnapshot['context']['conversation']>
  ) {
    const state = getConversationState(conversation)
    if (
      state.status === 'working' &&
      (snapshot.context.abruptlyClosed ||
        snapshot.matches(ZookeeperManagerStates.WaitForContinueCheck))
    ) {
      state.status = 'interrupted'
    }
    return state
  }

  private updatePendingWrites(snapshot: ZookeeperSnapshot, waitForPeer = true) {
    if (
      this.liveEditCheck &&
      (this.liveEditCheck.socket !== snapshot.context.ws ||
        snapshot.context.abruptlyClosed ||
        !snapshot.context.waitingForPrompt ||
        !snapshot.context.awaitingResponse ||
        this.userStoppedTurn ||
        snapshot.context.waitingForPrompt.some(
          (frame) => 'response' in frame && isResponseComplete(frame.response)
        ))
    ) {
      this.liveEditCheck.cancel()
      this.liveEditCheck = undefined
    }
    const edits = snapshot.context.replyTo?.unconfirmedEdits
    // Keep the socket long enough for the first delta or edit to arrive.
    // An echo alone must never keep a detached project alive indefinitely.
    const unconfirmed =
      !!edits &&
      (edits.length > 0 ||
        (waitForPeer &&
          !this.userStoppedTurn &&
          !snapshot.context.abruptlyClosed))
    // The writer can finish a previous batch while a new edit is still
    // waiting for its prompt. Both hold the detached project open.
    this.writingFiles.value =
      this.legacyFileRequestProcessor.hasPendingRequests ||
      this.legacyFileRequestProcessor.awaitingEditHistory ||
      !!snapshot.context.setupEdits ||
      ((unconfirmed || !!snapshot.context.waitingForPrompt) &&
        !snapshot.context.setupFailed)

    // History can end midway through a batch of edits. Allow the remaining
    // frames to arrive live, then offer Reconnect if the stream stalls.
    if (
      (!unconfirmed && !this.legacyFileRequestProcessor.awaitingEditHistory) ||
      !snapshot.context.ws ||
      snapshot.context.abruptlyClosed ||
      snapshot.context.replayPageRequestId ||
      (!unconfirmed && snapshot.context.replayPageError)
    ) {
      clearTimeout(this.editRecoveryTimer)
      this.editRecoveryTimer = undefined
    } else if (this.editRecoveryTimer === undefined) {
      this.editRecoveryTimer = setTimeout(() => {
        // A peer may never stream text. Recheck the latest history for
        // its edits before releasing a detached project.
        const current = this.actor.getSnapshot()
        const pending = current.context.replyTo?.unconfirmedEdits
        if (pending?.length) {
          this.actor.send({ type: ZookeeperManagerTransitions.AbruptClose })
          return
        }
        if (pending && !this.legacyFileRequestProcessor.awaitingEditHistory) {
          this.updatePendingWrites(current, false)
          return
        }
        this.showManualConnectSignal.value = true
        this.actor.send({
          type: ZookeeperManagerTransitions.AbruptClose,
          closeReason:
            'Timed out waiting for edits. Reconnect to finish saving them.',
        })
      }, ZOOKEEPER_REPLAY_PAGE_TIMEOUT_MS)
    }
  }

  private handleSnapshot(snapshot: ZookeeperSnapshot) {
    if (!this.active) {
      return
    }
    this.updateConversationSignals(snapshot)
    this.trackTurnFile(snapshot)

    if (snapshot.context.setupFailed) {
      this.requestedResumeId = undefined
      for (const message of this.queueSignal.peek()) {
        if (message.quickConversationId) this.removeQueued(message.id)
      }
      this.autoResumeAfterDisconnect.value = undefined
    } else if (
      snapshot.context.resumeBlocked ||
      (snapshot.context.abruptlyClosed &&
        this.autoResumeAttemptsForTurn >= MAX_AUTO_RESUMES_PER_TURN)
    ) {
      this.autoResumeAfterDisconnect.value = undefined
    } else if (
      snapshot.context.abruptlyClosed &&
      !this.userStoppedTurn &&
      (this.promptRunning.peek() ||
        this.isResumingInterruptedTurnSignal.peek()) &&
      ((this.promptRunning.peek() && this.autoResumeAttemptsForTurn === 0) ||
        snapshot.context.canRetryResume) &&
      hasBeenInterruptedOnLast(snapshot.context.conversation?.exchanges ?? [])
    ) {
      const requestId = this.interruptedRequestId(snapshot)
      const request = snapshot.context.conversation?.exchanges.at(-1)?.request
      if (
        requestId &&
        (!('projectHost' in this.deps) ||
          this.turnFile?.requestId === requestId)
      )
        this.autoResumeAfterDisconnect.value = {
          requestId,
          conversationId: snapshot.context.conversationId,
          activeFile: isMlCopilotUserRequest(request)
            ? request.active_file
            : undefined,
        }
    }

    this.handleLegacyContentUpdates(snapshot)
    this.updatePendingWrites(snapshot)
    this.refreshDetachedThumbnail(snapshot)
    this.updateBilling(snapshot.context.awaitingResponse)
    void this.saveConversationId(snapshot)?.catch(reportRejection)
    if (snapshot.matches(ZookeeperManagerStates.Ready))
      this.requestedResumeId = undefined
    else if (
      this.requestedResumeId &&
      snapshot.context.conversationId === this.requestedResumeId &&
      snapshot.matches(ZookeeperManagerStates.WaitForContinueCheck)
    ) {
      this.requestedResumeId = undefined
      this.resumeInterruptedTurn()
    }
    this.continueCheck(snapshot)
    this.tryConnectWhenIdle(snapshot)
    this.reconcileReconnect(snapshot)
    this.flushQueue(snapshot)
  }

  private refreshDetachedThumbnail(snapshot: ZookeeperSnapshot) {
    if (
      !this.thumbnailEditPending ||
      this.legacyFileRequestProcessor.hasPendingRequests
    )
      return
    if (snapshot.context.lastMessageType === 'error') {
      this.thumbnailEditPending = false
      return
    }
    if (
      snapshot.context.awaitingResponse ||
      snapshot.context.lastMessageType !== 'end_of_stream'
    )
      return
    this.thumbnailEditPending = false
    const deps = this.deps
    if ('projectHost' in deps || !deps.renderBackgroundThumbnail) return

    this.thumbnailRender?.abort()
    const job = new AbortController()
    this.thumbnailRender = job
    const finish = beginProjectThumbnailGeneration(this.projectPath)
    void deps
      .renderBackgroundThumbnail(this.projectPath, this.apiToken, job.signal)
      .then(async (bytes) => {
        if (!bytes || job.signal.aborted) return
        await deps.session.storageFor(this.projectPath).writeThumbnail(bytes)
      })
      .catch((error: unknown) => {
        if (!job.signal.aborted)
          console.warn(
            'Could not refresh the Zookeeper project thumbnail.',
            error
          )
      })
      .finally(() => {
        finish()
        if (this.thumbnailRender === job) this.thumbnailRender = undefined
      })
  }

  /** Remove this path with registry/legacy after the Zookeeper tool rollout. */
  private handleLegacyContentUpdates(snapshot: ZookeeperSnapshot) {
    try {
      this.legacyHistory?.handleActorSnapshot(snapshot)
    } catch (error: unknown) {
      console.error('Failed to update Zookeeper history.', error)
    }
    try {
      this.legacyFileRequestProcessor.handleActorSnapshot(snapshot)
    } catch (error: unknown) {
      console.error('Failed to process Zookeeper file updates.', error)
    }
  }

  private updateBilling(isPromptRunning: boolean) {
    if (isPromptRunning === this.promptRunning.peek()) {
      return
    }

    this.promptRunning.value = isPromptRunning
    const { billing } = this.deps
    const previous = runningByBilling.get(billing) ?? 0
    const running = previous + (isPromptRunning ? 1 : -1)
    if (running) runningByBilling.set(billing, running)
    else runningByBilling.delete(billing)
    zookeeperPromptRunningSignal.value = runningByBilling.size > 0
    if (!previous) billing.send({ type: BillingTransition.UsageStarted })
    else if (!running) {
      billing.send({ type: BillingTransition.UsageEnded })
      billing.send({ type: BillingTransition.Update, apiToken: this.apiToken })
    }
  }

  private saveConversationId(
    snapshot: ZookeeperSnapshot,
    { beforePrompt = false }: { beforePrompt?: boolean } = {}
  ) {
    const projectId = this.projectId
    const conversationId = snapshot.context.conversationId
    // The server allocates an ID on connect, even for a never-sent first draft.
    if (
      'projectHost' in this.deps &&
      !beforePrompt &&
      !snapshot.context.conversation?.exchanges.length
    )
      return
    if (
      this.isClearingChatSignal.peek() ||
      projectId === undefined ||
      projectId === uuidNIL ||
      conversationId === undefined ||
      conversationId === this.lastSavedConversationId
    ) {
      return
    }

    const pending = this.savingConversationIds.get(conversationId)
    if (pending) return pending
    const operation = this.deps.conversationStore
      .saveProjectConversationId({ projectId, conversationId })
      .then(() => {
        this.lastSavedConversationId = conversationId
        if (!this.conversationIdsSignal.peek().includes(conversationId)) {
          this.conversationIdsSignal.value = [
            ...this.conversationIdsSignal.peek(),
            conversationId,
          ]
        }
      })
      .finally(() => this.savingConversationIds.delete(conversationId))
    this.savingConversationIds.set(conversationId, operation)
    return this.trackPersistence(operation)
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

  private loadConversationId(requested?: string) {
    this.lookupLoaded = false
    const initial =
      requested ??
      ('projectHost' in this.deps ? this.deps.initialConversationId : undefined)
    // On Back the retained chat already owns the follow-up draft. History
    // still validates that selection before the socket is allowed to connect.
    const retained =
      'projectHost' in this.deps ? this.deps.resumeConversationId : undefined
    this.savedConversationId =
      (initial === undefined ? retained : initial) ?? undefined
    this.useHistorySelection = initial === undefined && retained !== null
    this.lastSavedConversationId =
      this.actor.getSnapshot().context.conversationId

    const finish = (conversationId: string | undefined) => {
      if (!this.active || this.lookupLoaded) {
        return
      }
      this.lookupLoaded = true
      if (this.useHistorySelection) this.savedConversationId = conversationId
      if ('projectHost' in this.deps)
        this.currentConversationIdSignal.value =
          this.actor.getSnapshot().context.conversationId ??
          this.savedConversationId
      if (this.reconnectAfterLookup) {
        this.reconnect()
        return
      }
      this.tryConnectWhenIdle(this.actor.getSnapshot())
    }

    const readHistory = () => {
      const projectId = this.projectId
      if (!projectId || projectId === uuidNIL) {
        // A path alone can't prove that a saved chat belongs to this project.
        // Retry against the same opening once its settings provide an ID.
        if (this.savedConversationId && 'projectHost' in this.deps) {
          const host = this.deps.projectHost
          this.retryLookup.value = () => {
            const project = host.project()
            if (project) {
              // Detached edits use the retained project after a switch.
              this.projectReference = project
              this.projectId = project.projectId
            }
            readHistory()
          }
        } else finish(undefined)
        return
      }
      void this.trackPersistence(
        this.deps.conversationStore.readHistory(projectId).then(
          ({ ids, resumeId }) => applyHistory(ids, resumeId),
          (error: unknown) => {
            if (!this.active || this.lookupLoaded) return
            reportRejection(error)
            // A failed read can mean a different project now owns this path.
            if (this.savedConversationId) this.retryLookup.value = readHistory
            else finish(undefined)
          }
        )
      )
    }

    const applyHistory = (
      ids: readonly string[],
      resumeId: string | undefined
    ) => {
      if (!this.active || this.lookupLoaded) return
      this.conversationIdsSignal.value = ids
      // Like openConversation after loading, require the requested chat to
      // belong to this project. Keep its draft keyed to the choice on retry.
      if (
        !this.useHistorySelection &&
        this.savedConversationId &&
        !ids.includes(this.savedConversationId)
      ) {
        this.retryLookup.value = readHistory
        return
      }
      // Only a retained opening can supply a prior selection. A fresh reload
      // still honors the project's New Chat preference.
      const id = retained && ids.includes(retained) ? retained : resumeId
      const check = this.deps.canResumeConversation
      if (
        !check ||
        !id ||
        id === uuidNIL ||
        !this.useHistorySelection ||
        this.deps.background
      ) {
        finish(id)
        return
      }
      const verify = async () => {
        const token = this.apiToken
        try {
          const owned = await check(id, token, this.lifetime.signal)
          if (!this.useHistorySelection) return
          if (token === this.apiToken) {
            finish(owned ? id : undefined)
            return
          }
        } catch (error) {
          if (!this.active || this.lookupLoaded || !this.useHistorySelection) {
            return
          }
          reportRejection(error)
        }
        if (!this.active || this.lookupLoaded) {
          return
        }
        // Only a completed lookup can rule out a saved conversation.
        this.savedConversationId = id
        this.currentConversationIdSignal.value = id
        this.reconnectAfterLookup = false
        this.retryLookup.value = () => void verify()
      }
      void verify()
    }
    if (this.deps.background && this.projectId && this.projectId !== uuidNIL) {
      applyHistory(
        this.deps.background.history,
        this.deps.background.conversationId
      )
      return
    }
    readHistory()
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
      snapshot.context.abruptlyClosed
    ) {
      return
    }

    this.actor.send({
      type: ZookeeperManagerTransitions.CacheSetupAndConnect,
      refParentSend: this.actor.send,
      conversationId: this.savedConversationId,
    })
  }

  // An older page cannot confirm a brand new run. For a sustained local
  // reply, check the newest saved page once without interrupting the stream.
  private checkLiveEdits(snapshot: ZookeeperSnapshot) {
    const { conversationId, ws, submittedFiles, conversation } =
      snapshot.context
    const current = conversation?.exchanges.at(-1)
    if (
      this.liveEditCheck ||
      ws?.readyState !== WebSocket.OPEN ||
      snapshot.context.abruptlyClosed ||
      !conversationId ||
      !submittedFiles ||
      !current?.liveProgress ||
      !isMlCopilotUserRequest(current.request) ||
      current.request.correlation_id !== submittedFiles.requestId ||
      current.request.project_id !== submittedFiles.projectId ||
      current.responses.some(editRunId) ||
      current.compactedEditRuns?.size ||
      this.userStoppedTurn ||
      !snapshot.context.awaitingResponse
    )
      return
    const abort = new AbortController()
    const timer = setTimeout(() => {
      void readLatestReplayPage(this.apiToken, conversationId, abort.signal)
        .then((messages) => {
          if (!messages || abort.signal.aborted) return
          const exchanges: Exchange[] = []
          appendReplayMessages(exchanges, messages)
          const latest = exchanges.at(-1)
          if (latest)
            this.actor.send({
              type: ZookeeperManagerTransitions.CheckLiveEdits,
              webSocket: ws,
              latest,
            })
        })
        .catch(() => {
          // A failed preview leaves completion-time verification in place.
        })
    }, 500)
    this.liveEditCheck = {
      socket: ws,
      cancel: () => {
        clearTimeout(timer)
        abort.abort()
      },
    }
  }

  private continueCheck(
    snapshot: ZookeeperSnapshot,
    resumeInterruptedTurn = false
  ) {
    if (!this.active || this.isClearingChatSignal.peek()) {
      return
    }
    const checking = snapshot.matches(
      ZookeeperManagerStates.WaitForContinueCheck
    )
    if (!checking) {
      // A newer live prompt can take over while history is loading.
      if (snapshot.matches(ZookeeperManagerStates.Ready))
        this.autoResumeAfterDisconnect.value = undefined
      if (this.continueCheckInFlight) {
        this.continueCheckGeneration += 1
      }
      this.continueCheckInFlight = false
      this.resumeInterruptedTurnPending = false
      // ContinueCheck still has to encode the files and send the resume.
      // A detached project must keep its connection until that work settles.
      if (!snapshot.matches(ZookeeperManagerStates.ContinueCheck))
        this.isResumingInterruptedTurnSignal.value = false
      // A newer prompt moves to Ready, but a previous turn may still
      // need more pages before its buffered edits can be verified.
      if (
        !snapshot.matches(ZookeeperManagerStates.Ready) ||
        (!this.legacyFileRequestProcessor.needsOlderEditPage &&
          !snapshot.context.waitingForPrompt)
      ) {
        this.resumePageCursors.clear()
        this.replayFetchQueued = false
        return
      }
    }
    const exchanges = snapshot.context.conversation?.exchanges ?? []
    const interrupted = hasBeenInterruptedOnLast(exchanges)
    const previous = this.autoResumeAfterDisconnect.peek()
    const { replayNextCursor, replayPageRequestId, replayPageError } =
      snapshot.context
    if (replayPageRequestId || replayPageError) this.replayFetchQueued = false
    const waitingForEdit = this.waitingForEdits(snapshot)
    const needsPage =
      !!snapshot.context.waitingForPrompt ||
      !exchanges.at(-1)?.request ||
      this.legacyFileRequestProcessor.needsOlderEditPage
    // Check one older page for an unfamiliar edit, plus one more if
    // that page starts partway through a reply. Then verify the newest
    // page instead of downloading the whole chat for every new run.
    const batch = snapshot.context.waitingForPrompt
    const current = exchanges.at(-1)?.request
    // A prompt alone can be a delayed echo. While an answer is pending,
    // only a new edit can supersede its buffered completion.
    const last = batch?.findLast((frame) =>
      'request' in frame
        ? !snapshot.context.awaitingResponse
        : isResponseComplete(frame.response) || editRunId(frame.response)
    )
    // A completed or interrupted reply has no terminal frame left to
    // wait for. Check a second page, then release the queue safely.
    // An older prompt can arrive on its own while Resume is waiting.
    // There may never be an edit or completion to restart the lookup.
    const late =
      !snapshot.context.awaitingResponse &&
      last &&
      ('request' in last || !isResponseComplete(last.response)) &&
      ((checking && current && !previous) ||
        batch?.some((frame) => 'request' in frame && frame.duringEncoding) ||
        (!interrupted &&
          batch?.every(
            (frame) =>
              'response' in frame ||
              (isMlCopilotUserRequest(current) &&
                !!current.correlation_id &&
                frame.request.correlation_id === current.correlation_id)
          )))
    const checkedPreviousPage =
      batch &&
      current &&
      replayNextCursor &&
      !replayPageRequestId &&
      !this.replayFetchQueued &&
      this.resumePageCursors.size >= (late || !exchanges[0]?.request ? 2 : 1)
    if (
      (interrupted || waitingForEdit) &&
      needsPage &&
      (replayPageError || checkedPreviousPage)
    ) {
      if (late && batch) {
        this.actor.send({
          type: ZookeeperManagerTransitions.DiscardLateEdits,
          batch,
        })
        return
      }
      // Recheck the newest page once after the buffered reply finishes.
      // Our own prompt may already be visible, with no echo in the batch.
      // Reconnect keeps the edits until history confirms their ownership.
      if (last && 'response' in last && editRunId(last.response))
        this.checkLiveEdits(snapshot)
      if (
        current &&
        batch &&
        last &&
        'response' in last &&
        isResponseComplete(last.response)
      ) {
        // A trailing prompt must neither claim this edit nor identify the
        // preceding exchange. Let the fresh transcript identify that prompt.
        const completed = batch.slice(0, batch.lastIndexOf(last) + 1)
        const prompt = completed.findLast((frame) => 'request' in frame)
        const promptId =
          prompt?.request.correlation_id ??
          (isMlCopilotUserRequest(current) ? current.correlation_id : undefined)
        // A replayed migration has no prompt ID. Its run ID can bound
        // reconnects, but ownership still requires the exact replayed edit.
        const edit = completed.findLast(
          (frame) => 'response' in frame && editRunId(frame.response)
        )
        const runId =
          edit && 'response' in edit ? editRunId(edit.response) : undefined
        const key = promptId ?? runId
        if (key && key !== this.lastEditRecheck) {
          this.lastEditRecheck = key
          this.legacyFileRequestProcessor.recheckLatestEdits(
            snapshot,
            completed,
            promptId
          )
          this.actor.send({
            type: ZookeeperManagerTransitions.AbruptClose,
            completedEdit: { promptId, runId, response: last.response },
          })
          this.reconnect()
          return
        }
        // The newest page still doesn't contain this completed batch.
        // Don't leave it blocking the queue with no lookup or timer left.
        this.actor.send({
          type: ZookeeperManagerTransitions.DiscardLateEdits,
          batch,
        })
        return
      }
      if (previous && !previous.paused)
        this.autoResumeAfterDisconnect.value = {
          ...previous,
          paused: true,
        }
      return
    }
    // Recover the prompt even if the previous controller was disposed.
    // Fetching history alone never authorizes an automatic resume.
    if (
      (!previous ||
        previous.conversationId === snapshot.context.conversationId) &&
      (interrupted || !exchanges.length || waitingForEdit) &&
      needsPage &&
      replayNextCursor &&
      !replayPageError &&
      snapshot.context.ws?.readyState === WebSocket.OPEN
    ) {
      if (replayPageRequestId) {
        if (previous?.paused && !this.userStoppedTurn)
          this.autoResumeAfterDisconnect.value = {
            ...previous,
            paused: false,
          }
        return
      }
      // The actor processes buffered live frames before our queued fetch.
      // An absent prompt is not a mismatch until the page actually arrives.
      if (this.replayFetchQueued) return
      if (!this.resumePageCursors.has(replayNextCursor)) {
        if (previous && !this.userStoppedTurn && !this.resumePageCursors.size)
          this.autoResumeAttemptsForTurn += 1
        this.resumePageCursors.add(replayNextCursor)
        this.replayFetchQueued = true
        this.actor.send({ type: ZookeeperManagerTransitions.ReplayPageFetch })
        return
      }
    }
    if (!checking || waitingForEdit) return
    if (interrupted && previous && this.userStoppedTurn) {
      this.autoResumeAfterDisconnect.value = undefined
      return
    }
    if (interrupted && previous) {
      // Another client can advance the same conversation while offline.
      // Only a positively identified replay can reuse the outgoing files.
      const replay = exchanges.at(-1)?.request
      if (
        previous.requestId !== this.interruptedRequestId(snapshot) ||
        previous.conversationId !== snapshot.context.conversationId ||
        // Two migrations can share a project and prompt text. A replay
        // without a correlation ID must agree on the original entrypoint.
        (isMlCopilotUserRequest(replay) &&
          !replay.correlation_id &&
          previous.activeFile !== replay.active_file)
      ) {
        this.autoResumeAfterDisconnect.value = undefined
        this.turnFile = undefined
        snapshot.context.clientCommands?.endTurn?.()
        return
      }
      if (!this.resumePageCursors.size) this.autoResumeAttemptsForTurn += 1
      this.resumeInterruptedTurnPending = true
      this.isResumingInterruptedTurnSignal.value = true
      this.autoResumeAfterDisconnect.value = undefined
    }
    // Completion can arrive while files for a resume are being collected.
    // Entering ContinueCheck below invalidates that collection and lets the
    // manager go straight to Ready without a second Continue on the wire.
    if (
      (interrupted && this.continueCheckInFlight) ||
      this.legacyFileRequestProcessor.hasPendingRequests
    ) {
      return
    }

    if (!interrupted) {
      this.autoResumeAfterDisconnect.value = undefined
      const project = this.getProject()
      this.actor.send({
        type: ZookeeperManagerStates.ContinueCheck,
        projectName: project.name,
        projectId: zookeeperProjectId(project),
        projectFiles: [],
      })
      return
    }
    if (!resumeInterruptedTurn && !this.resumeInterruptedTurnPending) {
      this.isResumingInterruptedTurnSignal.value = false
      return
    }

    const context = this.resumeInputs()
    if (!context) {
      // An interrupted turn may have lost its file while disconnected.
      // Selecting a different file must not start a pending resume.
      if ('projectHost' in this.deps) {
        this.resumeInterruptedTurnPending = false
        this.isResumingInterruptedTurnSignal.value = false
      }
      return
    }
    const { live: zdsProject, project, file, path, editor } = context
    const lastReady = this.lastReadyProjectContext
    const writeRevision = this.projectWriteRevision
    const request = snapshot.context.conversation?.exchanges.at(-1)?.request
    const sameRequest = () => {
      const current = this.actor.getSnapshot().context
      const exchanges = current.conversation?.exchanges ?? []
      return (
        current.conversationId === snapshot.context.conversationId &&
        exchanges.at(-1)?.request === request &&
        hasBeenInterruptedOnLast(exchanges)
      )
    }
    const isCurrentProject = () => {
      if (!this.writesSettledAt(writeRevision)) return false
      if ('projectHost' in this.deps) {
        // A tab can reattach, rename its file or change its draft while the
        // project walk is in flight. Never pair that walk with a stale editor.
        const latest = this.resumeInputs()
        return (
          latest?.path === path &&
          latest.shell === context.shell &&
          // A quick return and departure can save edits back to disk.
          (context.shell || lastReady === this.lastReadyProjectContext) &&
          latest.isBinary === context.isBinary &&
          latest.code === context.code
        )
      }
      return zdsProject
        ? this.isProjectEpochCurrent(
            zdsProject,
            file.path,
            path,
            context.code ?? ''
          )
        : this.getZdsProject() === undefined
    }
    this.continueCheckInFlight = true
    const generation = ++this.continueCheckGeneration
    this.isResumingInterruptedTurnSignal.value = true
    const files =
      zdsProject || context.shell || context.isBinary
        ? this.collectFiles(context, context.code ?? '')
        : this.detachedContents(path).then((code) =>
            this.collectFiles(context, code)
          )
    void files
      .then((projectFiles) => {
        if (
          !this.active ||
          this.continueCheckGeneration !== generation ||
          !this.actor
            .getSnapshot()
            .matches(ZookeeperManagerStates.WaitForContinueCheck)
        ) {
          return
        }
        if (!sameRequest()) {
          this.resumeInterruptedTurnPending = false
          return
        }
        if (!isCurrentProject()) return
        this.resumeInterruptedTurnPending = false
        this.actor.send({
          type: ZookeeperManagerStates.ContinueCheck,
          canContinue: () => {
            if (!sameRequest()) return false
            if (isCurrentProject()) return true
            // The manager will return to WaitForContinueCheck without sending.
            this.resumeInterruptedTurnPending = true
            return false
          },
          projectName: project.name,
          projectId: zookeeperProjectId(project),
          migrationProjectId: this.migrationProjectId(),
          projectFiles,
          engineApiCallId:
            zdsProject || context.shell ? editor?.engineApiCallId : undefined,
          activeFile: activeFileRelativeToProject({
            currentFileEntry: file,
            applicationProjectDirectory: getParentAbsolutePath(project.path),
          }),
        })
      })
      .catch((error: unknown) => {
        if (!this.active || this.continueCheckGeneration !== generation) {
          return
        }
        if (!isCurrentProject()) return
        this.resumeInterruptedTurnPending = false
        this.continueCheckInFlight = false
        reportRejection(error)
      })
      .finally(() => {
        if (this.continueCheckGeneration === generation) {
          this.continueCheckInFlight = false
          if (
            this.resumeInterruptedTurnPending &&
            ('projectHost' in this.deps ||
              this.getReadyZdsProject() !== undefined)
          ) {
            this.continueCheck(this.actor.getSnapshot(), true)
          } else this.isResumingInterruptedTurnSignal.value = false
        }
      })
  }

  private isReadyForPrompt(snapshot: ZookeeperSnapshot) {
    return (
      !this.rebindInFlight &&
      !this.waitingForEdits(snapshot) &&
      !this.legacyFileRequestProcessor.hasPendingRequests &&
      snapshot.matches({
        [ZookeeperManagerStates.Ready]: {
          [ZookeeperManagerStates.Request]: S.Await,
        },
      }) &&
      !snapshot.context.awaitingResponse
    )
  }

  private isProjectEpochCurrent(
    project: ZDSProject,
    filePath: string,
    editorPath: string,
    editorCode: string
  ) {
    return (
      this.getReadyZdsProject() === project &&
      this.editor?.path === editorPath &&
      this.editor.code === editorCode &&
      project.executingFileEntry.value.path === filePath
    )
  }

  private flushQueue(snapshot: ZookeeperSnapshot) {
    if (
      !this.active ||
      this.restoringMigration ||
      !this.isReadyForPrompt(snapshot) ||
      this.isClearingChatSignal.peek() ||
      this.activeSubmission !== undefined ||
      this.queueSignal.peek().length === 0 ||
      this.queuePaused()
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
    if (
      (next.retryConversationId || next.originTabId) &&
      next.preparationFailed &&
      steeredIndex === -1
    )
      return
    if (!next.retryConversationId && !this.projectInputs(next.file?.context))
      return
    const submission = {
      messageId: next.id,
    }
    this.activeSubmission = submission
    let processingFailed = false

    void this.process(
      next,
      () =>
        this.activeSubmission === submission &&
        !this.isClearingChatSignal.peek() &&
        this.queueSignal.peek().some((message) => message.id === next.id)
    )
      .then((result) => {
        if (!result || this.activeSubmission !== submission) {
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
        if (this.steeredId === next.id) this.steeredId = null
        if (next.quickConversationId) this.removeQueued(next.id)
        else {
          this.queueSignal.value = this.queueSignal
            .peek()
            .map((message) =>
              message.id === next.id
                ? { ...message, preparationFailed: true }
                : message
            )
        }
        if (this.pendingTurn.peek()?.message.id === next.id) {
          this.pendingTurn.value = undefined
          this.updateConversationSignals(this.actor.getSnapshot())
        }
        trap(
          error instanceof Error
            ? error
            : new Error('Could not prepare the prompt.', { cause: error })
        )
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
