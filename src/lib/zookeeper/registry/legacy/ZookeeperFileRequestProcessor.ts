import { getRelativePathIfContained } from '@src/lib/paths'
import { isRecord } from '@src/lib/utils'
import {
  ProjectEditConflict,
  type ProjectFileEdit,
  type ProjectOperationsService,
} from '@src/lib/projectSession/projectOperations'
import type { ProjectSessionService } from '@src/registry/contracts/projectSession'
import { signal, type ReadonlySignal } from '@preact/signals-core'
import type { MlCopilotServerMessage, MlToolResult } from '@kittycad/lib'
import type { ZookeeperFileEditEditor } from '@src/lib/zookeeper/editorCapabilities'
import { isCodeTheSame } from '@src/lib/codeEditor'
import fsZds from '@src/lib/fs-zds'
import type { FileEntry, Project } from '@src/lib/project'
import { getProjectDisplayName } from '@src/lib/projectDisplayName'
import { UnsavedEditorChanges } from '@src/lib/zookeeper/openingEdits'
import type { ZookeeperEditPatchHistory } from '@src/lib/zookeeper/registry/legacy/ZookeeperEditPatchHistory'
import {
  editOrdinal,
  editOverlap,
  editReceiptId,
  isResponseComplete,
  laterEdits,
  liveTurns,
  retainedSubmission,
  zookeeperProjectMatch,
  type LaterEdit,
  type ZookeeperManagerActor,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import { EditReceipts } from '@src/lib/zookeeper/registry/editReceipts'
import { zookeeperProjectId } from '@src/lib/zookeeper/zookeeperPromptRequest'
import {
  getZookeeperChangedFilePreviousCode,
  getZookeeperEditPatchFromToolOutput,
  isSuccessfulKclEdit,
  normalizeZookeeperPatchPath,
} from '@src/lib/zookeeper/zookeeperEditPatch'
import isEqual from 'react-fast-compare'
import toast from 'react-hot-toast'
import { normalizeKCLFileDeletePath } from '@src/lib/projectSession/projectFiles'
import {
  prepareZookeeperNewFileRequest,
  type BulkFileWriteProgress,
} from '@src/lib/zookeeper/projectFiles'

interface ZookeeperFileRequestProcessorDependencies {
  editReceipts?: EditReceipts
  migrationProjectId?: string
  initialLastMessageId?: number
  history?: ZookeeperEditPatchHistory
  getProject: () => Project | undefined
  isEditorCurrent: () => boolean
  isBackground: () => boolean
  isSessionCurrent: () => boolean
  kclManager?: ZookeeperFileEditEditor
  projectOperations: Pick<ProjectOperationsService, 'applyEdits'>
  refreshOpening?: () => Promise<void>
  session?: Pick<ProjectSessionService, 'refreshProject'> &
    Partial<Pick<ProjectSessionService, 'openFile'>>
  prepareModelReveal?: (requestId: string) => ZookeeperNewFileRequest['reveal']
  onEditApplied: (response: MlCopilotServerMessage) => void
  onQueueIdle?: () => void
  onProjectFilesChanged?: () => void
  syncSavedEdits?: (edits: readonly ProjectFileEdit[]) => void
  onDetachedThumbnailNeeded?: () => void
}

// A skipped creation may already be on disk. A confirmed deletion
// requires the file to remain absent, even if a cumulative diff names it.
const skippedCreation = Symbol('skipped creation')
type PreviousWrites = Map<string, string | null | typeof skippedCreation>

export type ZookeeperNewFileRequest = {
  conversationId?: string
  editId?: string
  verification?: {
    laterEdits: readonly LaterEdit[]
    retry: (response: MlCopilotServerMessage, exchangeId: number) => void
    previousWrites: (root: string) => PreviousWrites
    submitted?: Record<string, number[]>
    // The local snapshot identifies writes even if replay lags the socket.
    retainedSubmission?: Record<string, number[]>
    batch?: RecoveryBatch
    failed?: Map<string, FailedWrite>
  }
  // This only ensures the order of the edits received; there is no guarantee the server is sending us edits in-order.
  orderedId: number
  toolOutput: MlToolResult
  projectNameCurrentlyOpened: string
  fileFocusedOnInEditor?: FileEntry
  exchangeId: number
  reveal?: (edits: readonly ProjectFileEdit[]) => void
}

type ZookeeperSnapshot = ReturnType<ZookeeperManagerActor['getSnapshot']>
type RecoveryBatch = Map<
  string,
  { before: readonly (string | null)[]; after: string | null }
>
type FailedWrite = {
  before: string | null
  after: string | null
}
type BufferedMessages = NonNullable<
  ZookeeperSnapshot['context']['waitingForPrompt']
>

type InterruptedTurn = {
  requestId?: string
  rechecking?: boolean
  beforeRequestId?: string
  liveRequest?: Extract<
    BufferedMessages[number],
    { request: unknown }
  >['request']
  edits: MlCopilotServerMessage[]
}

type QueuedZookeeperFileRequest = {
  request: ZookeeperNewFileRequest
  run: () => Promise<void>
  completed: Promise<void>
}

/** Applies live edit_kcl_code patches to local projects in the order they arrive. */
export class ZookeeperFileRequestProcessor {
  // Only edits received live but never submitted to the writer can be
  // recovered. Replaying a conversation alone must never change files.
  private interrupted?: {
    conversationId: string
    turns: InterruptedTurn[]
    needsOlderPage: boolean
  }
  private readonly recoveredEdits = new WeakSet<MlCopilotServerMessage>()
  private readonly editReceipts: EditReceipts
  private readonly receivedBatches = new WeakSet<BufferedMessages>()
  // A subsequent patch in a peer's run can build on a failed local write.
  // The request object changes on every new prompt and socket replay.
  private failedWrites?: {
    request: object
    run: string
    files: Map<string, FailedWrite>
  }

  get needsOlderEditPage() {
    return !!this.interrupted?.needsOlderPage
  }

  get awaitingEditHistory() {
    return !!this.interrupted
  }

  hasBufferedEdit(
    requestId: string | undefined,
    response: MlCopilotServerMessage
  ) {
    return !!this.interrupted?.turns.some(
      (turn) =>
        (!turn.requestId || turn.requestId === requestId) &&
        turn.edits.some((edit) => edit !== response && isEqual(edit, response))
    )
  }

  private disposed = false
  private generation = 0
  private lastMessageId: number | undefined
  // IDs stay monotonic when reset() replaces the conversation.
  private nextOrderedId = 0
  private activeOrderedId: number | undefined
  private activeRequest: QueuedZookeeperFileRequest | undefined
  private queue: QueuedZookeeperFileRequest[] = []
  private processingQueue = false
  private pendingRequestCount = 0
  private readonly fileWriteProgressSignal = signal<
    BulkFileWriteProgress | undefined
  >(undefined)
  readonly fileWriteProgress: ReadonlySignal<
    BulkFileWriteProgress | undefined
  > = this.fileWriteProgressSignal

  get hasPendingRequests() {
    return this.pendingRequestCount > 0
  }

  constructor(
    private readonly deps: ZookeeperFileRequestProcessorDependencies
  ) {
    this.lastMessageId = deps.initialLastMessageId
    this.editReceipts = deps.editReceipts ?? new EditReceipts()
  }

  dispose() {
    if (!this.disposed) {
      this.disposed = true
      this.fileWriteProgressSignal.value = undefined
    }
    return this.waitForQueuedRequests()
  }

  reset() {
    if (this.disposed) {
      return this.waitForQueuedRequests()
    }
    const previous = this.waitForQueuedRequests()
    this.generation += 1
    this.interrupted = undefined
    this.failedWrites = undefined
    this.fileWriteProgressSignal.value = undefined
    this.lastMessageId = undefined
    return previous
  }

  handleActorSnapshot(snapshot: ZookeeperSnapshot) {
    if (this.disposed) return
    const { lastMessageId, lastMessageType, conversation } = snapshot.context
    const live =
      lastMessageId !== this.lastMessageId && lastMessageType === 'tool_output'
        ? conversation?.exchanges.at(-1)?.responses.at(-1)
        : undefined
    this.lastMessageId = lastMessageId
    this.recoverInterruptedEdits(snapshot)
    if (!live || this.recoveredEdits.has(live)) return
    // A newer turn can start before history identifies the older writes.
    // Keep its edits behind them, even if the socket drops again.
    const request = conversation?.exchanges.at(-1)?.request
    if (
      this.interrupted &&
      request?.type === 'user' &&
      'tool_output' in live &&
      isSuccessfulKclEdit(live.tool_output.result)
    ) {
      this.interrupted.turns.push({
        requestId: request.correlation_id,
        liveRequest: request,
        edits: [live],
      })
      return
    }
    this.applyEdit(snapshot, live)
  }

  private rememberInterruptedEdits(
    conversationId: string,
    batch: BufferedMessages,
    recheck?: { promptId?: string; completed: BufferedMessages }
  ) {
    if (this.receivedBatches.has(batch)) return
    this.receivedBatches.add(batch)
    // The close event delivers the original batch again. Deduplicate it
    // by identity, but only use frames through the verified turn boundary.
    const messages = recheck?.completed ?? batch
    const pending = this.interrupted?.turns ?? []
    let previous = pending.at(-1)
    for (const { user, edits, end } of liveTurns(messages)) {
      if (!edits.length) continue
      const following = messages[end]
      const next: InterruptedTurn = {
        requestId:
          user?.request.correlation_id ??
          (following ? undefined : recheck?.promptId),
        rechecking: !!recheck,
        liveRequest: user?.request,
        beforeRequestId:
          !user && following && 'request' in following
            ? following.request.correlation_id
            : undefined,
        edits,
      }
      // Only the first group can overlap the tail of a prior connection.
      if (
        previous &&
        (!next.requestId || previous.requestId === next.requestId)
      )
        edits.splice(0, editOverlap(previous.edits, edits))
      previous = undefined
      if (edits.length) pending.push(next)
    }
    if (pending.length)
      this.interrupted = {
        conversationId,
        turns: pending,
        needsOlderPage: false,
      }
  }

  recheckLatestEdits(
    snapshot: ZookeeperSnapshot,
    completed: BufferedMessages,
    promptId?: string
  ) {
    const { conversationId, waitingForPrompt } = snapshot.context
    if (conversationId && waitingForPrompt && this.localProject())
      this.rememberInterruptedEdits(conversationId, waitingForPrompt, {
        promptId,
        completed,
      })
  }

  private reportUnverified(conversationId: string) {
    const project = this.localProject()
    if (!project) return
    this.editReceipts.warnings.record(project.path, conversationId)
    toast.error(
      `Could not verify the interrupted edits in ${getProjectDisplayName(project)}. Check the project files before continuing.`,
      { id: 'zookeeper-unverified-edits:' + conversationId }
    )
  }

  private recoverInterruptedEdits(snapshot: ZookeeperSnapshot) {
    const {
      conversationId,
      waitingForPrompt,
      replayedEdits,
      abruptlyClosed,
      accessDeniedCode,
      conversation,
      replayPageError,
      replayNextCursor,
    } = snapshot.context
    // Exhausting the automatic attempts still allows a manual reconnect.
    // Never carry an edit across a change of conversation or denied access.
    if (!conversationId || accessDeniedCode) {
      if (this.interrupted && accessDeniedCode)
        toast.error('Access denied. The interrupted edits could not be saved.')
      this.interrupted = undefined
      return
    }
    if (this.interrupted?.conversationId !== conversationId)
      this.interrupted = undefined
    if (replayedEdits && this.localProject())
      this.rememberInterruptedEdits(conversationId, replayedEdits)
    if (
      (abruptlyClosed || !conversation) &&
      waitingForPrompt &&
      this.localProject()
    )
      this.rememberInterruptedEdits(conversationId, waitingForPrompt)
    if (!this.interrupted || abruptlyClosed || !conversation) return

    const { turns } = this.interrupted
    // Several turns buffered on separate sockets can share a starting
    // snapshot. Track only writes made while draining this exact batch.
    const batch: RecoveryBatch = new Map()
    const { exchanges } = conversation
    this.interrupted.needsOlderPage = false
    while (turns.length) {
      const turn = turns[0]
      const { requestId, liveRequest, beforeRequestId, edits } = turn
      if (this.recoveredEdits.has(edits[0])) {
        edits.shift()
        if (!edits.length) turns.shift()
        continue
      }
      const index = beforeRequestId
        ? exchanges.findIndex(
            ({ request }) =>
              request?.type === 'user' &&
              request.correlation_id === beforeRequestId
          ) - 1
        : exchanges.findLastIndex(({ request, responses }) =>
            requestId
              ? request?.type === 'user' && request.correlation_id === requestId
              : responses.some((response) => isEqual(response, edits[0]))
          )
      const exchange = exchanges[index]
      // A newer prompt can push the whole turn off the refreshed page,
      // or leave just its last response at the start of that page.
      if (
        !exchange?.request &&
        (replayNextCursor || replayPageError) &&
        (requestId ||
          beforeRequestId ||
          exchange ||
          !turn.rechecking ||
          !exchanges.at(-1)?.request)
      ) {
        this.interrupted.needsOlderPage = true
        return
      }
      if (!exchange?.request) {
        const latest = exchanges.at(-1)
        // After the last page, a different active prompt cannot complete
        // this batch. Waiting for it here would also prevent its own resume.
        const latestId =
          latest?.request?.type === 'user'
            ? latest.request.correlation_id
            : undefined
        if (
          latest?.request &&
          !latest.responses.some(isResponseComplete) &&
          (!requestId || !latestId || requestId === latestId)
        )
          return
        turns.shift()
        this.reportUnverified(conversationId)
        continue
      }

      // Exact replay references have an unambiguous transcript order.
      // Keep other live frames pending until matched individually so
      // an intentional A, B, A sequence retains both occurrences of A.
      if (
        edits.length > 1 &&
        edits.every((edit) => exchange.responses.includes(edit))
      )
        edits.sort(
          (a, b) =>
            exchange.responses.indexOf(a) - exchange.responses.indexOf(b)
        )
      while (edits.length) {
        const edit = edits[0]
        const response = exchange.responses.includes(edit)
          ? edit
          : exchange.responses.find(
              (candidate) =>
                !this.recoveredEdits.has(candidate) && isEqual(candidate, edit)
            )
        if (!response) {
          // A delayed edit from another project must not hide a later
          // verified edit in this completed reply.
          if (
            exchange === exchanges.at(-1) &&
            !exchange.responses.some(isResponseComplete)
          )
            break
          edits.shift()
          this.reportUnverified(conversationId)
          continue
        }
        edits.shift()
        if (this.recoveredEdits.has(response)) continue
        this.recoveredEdits.add(response)
        this.applyEdit(snapshot, response, index, liveRequest, batch)
      }
      if (edits.length) {
        if (exchange.request.type === 'user')
          turn.requestId ??= exchange.request.correlation_id
        return
      }
      turns.shift()
    }
    this.interrupted = undefined
  }

  // Diffs can be cumulative within a run. Another prompt or run may
  // have started from a manual save, so never reuse its starting point.
  private previousWrites(
    { context }: ZookeeperSnapshot,
    exchangeId: number,
    response: MlCopilotServerMessage,
    root: string,
    start: number
  ) {
    const saved: PreviousWrites = new Map()
    const exchange = context.conversation?.exchanges[exchangeId]
    if (!exchange || !('tool_output' in response)) return saved
    const run = getZookeeperEditPatchFromToolOutput(
      response.tool_output.result
    )?.run_id
    if (!run) return saved
    let ordinal = 0
    for (const item of exchange.responses) {
      while (exchange.compactedEditPositions?.has(ordinal)) {
        const creation = exchange.compactedCreations?.get(ordinal)
        const id = exchange.compactedEditPositions.get(ordinal++)
        if (ordinal <= start) continue
        if (creation?.run !== run || !id) continue
        const written = this.editReceipts.paths.get(id)
        for (const file of creation.paths) {
          const path = fsZds.join(root, normalizeZookeeperPatchPath(file))
          if (written && !written.includes(path) && !saved.has(path))
            saved.set(path, skippedCreation)
        }
      }
      if (item === response) break
      if (
        !('tool_output' in item) ||
        !isSuccessfulKclEdit(item.tool_output.result)
      )
        continue
      const id = editReceiptId(
        context.conversationId,
        exchange,
        item,
        ordinal++
      )
      if (ordinal <= start) continue
      const result = item.tool_output.result
      const patch = getZookeeperEditPatchFromToolOutput(result)
      if (patch?.run_id !== run) continue
      // A newer version can supersede an unapplied creation. Its full
      // output can still create the file without writing a stale version.
      for (const file of patch.changed_files ?? []) {
        const path = fsZds.join(root, normalizeZookeeperPatchPath(file.path))
        if (file.status === 'created' && !saved.has(path))
          saved.set(path, skippedCreation)
      }
      const paths = id && this.editReceipts.paths.get(id)
      if (!paths?.length) continue
      for (const [file, contents] of Object.entries(result.outputs ?? {})) {
        const path = fsZds.join(root, normalizeZookeeperPatchPath(file))
        if (paths.includes(path)) saved.set(path, contents)
      }
      for (const file of patch.changed_files ?? []) {
        if (file.status !== 'deleted') continue
        const path = fsZds.join(root, normalizeZookeeperPatchPath(file.path))
        if (paths.includes(path)) saved.set(path, null)
      }
    }
    return saved
  }

  private applyEdit(
    snapshot: ZookeeperSnapshot,
    lastResponse: MlCopilotServerMessage,
    exchangeId = (snapshot.context.conversation?.exchanges.length ?? 0) - 1,
    liveRequest?: InterruptedTurn['liveRequest'],
    batch?: RecoveryBatch
  ) {
    const exchange = snapshot.context.conversation?.exchanges[exchangeId]
    if (!exchange) return
    if (!('tool_output' in lastResponse)) {
      return
    }

    const project = this.deps.getProject()
    if (!project) return
    const projectId = zookeeperProjectId(project)
    const requestId =
      exchange.request?.type === 'user' && !exchange.migrationRequestId
        ? exchange.request.correlation_id
        : undefined
    const submission = retainedSubmission(
      snapshot.context,
      requestId,
      projectId
    )
    const match = zookeeperProjectMatch(
      exchange,
      projectId,
      project.name,
      this.deps.migrationProjectId
    )
    const liveMatch = zookeeperProjectMatch(
      { request: liveRequest },
      projectId,
      project.name,
      this.deps.migrationProjectId
    )
    // History can omit project_id. Only borrow it from the exact prompt,
    // never from a previous turn on the same connection.
    const confirmed =
      match === 'confirmed' ||
      !!submission ||
      (liveMatch === 'confirmed' &&
        requestId &&
        liveRequest?.correlation_id === requestId)
    if (
      match === 'mismatch' ||
      liveMatch === 'mismatch' ||
      (batch && !confirmed)
    ) {
      if (
        batch &&
        snapshot.context.conversationId &&
        exchange.request?.type === 'user' &&
        !exchange.request.project_id
      )
        this.reportUnverified(snapshot.context.conversationId)
      return
    }
    if (
      !confirmed &&
      snapshot.context.projectNameCurrentlyOpened !== project.name
    )
      return
    const reveal = requestId
      ? this.deps.prepareModelReveal?.(requestId)
      : undefined
    const result = lastResponse.tool_output.result
    if (project.cloudProjectId) {
      if (!reveal || !this.deps.isSessionCurrent() || this.deps.isBackground())
        return
      const edit = committedCloudModel(project, result)
      if (edit) reveal([edit])
      return
    }
    const editId = editReceiptId(
      snapshot.context.conversationId,
      exchange,
      lastResponse
    )
    if (editId && this.editReceipts.paths.get(editId) !== undefined) return
    const earlier = submission?.earlier?.[editOrdinal(exchange, lastResponse)]
    const start = earlier?.start ?? submission?.earlier?.length ?? 0
    const run = getZookeeperEditPatchFromToolOutput(result)?.run_id
    if (
      run &&
      exchange.request &&
      (this.failedWrites?.request !== exchange.request ||
        this.failedWrites.run !== run)
    ) {
      this.failedWrites = { request: exchange.request, run, files: new Map() }
    }
    this.nextOrderedId += 1
    this.enqueue(
      {
        orderedId: this.nextOrderedId,
        conversationId: snapshot.context.conversationId,
        editId,
        verification: {
          batch,
          failed:
            run && exchange.request ? this.failedWrites?.files : undefined,
          submitted:
            !batch && exchange.request?.type === 'user'
              ? exchange.request.current_files
              : undefined,
          retainedSubmission: earlier?.files ?? submission?.files,
          previousWrites: (root) =>
            this.previousWrites(
              snapshot,
              exchangeId,
              lastResponse,
              root,
              start
            ),
          // Snapshot later positions before the transcript can be compacted.
          laterEdits: batch
            ? Array.from(
                laterEdits(
                  snapshot.context,
                  exchangeId,
                  lastResponse,
                  projectId,
                  project.name,
                  this.deps.migrationProjectId
                )
              )
            : [],
          retry: (response, index) => {
            this.recoveredEdits.add(response)
            this.applyEdit(
              snapshot,
              response,
              index,
              index === exchangeId ? liveRequest : undefined,
              batch
            )
          },
        },
        toolOutput: result,
        projectNameCurrentlyOpened: project.name,
        fileFocusedOnInEditor: snapshot.context.fileFocusedOnInEditor,
        exchangeId,
        reveal,
      },
      () => this.deps.onEditApplied(lastResponse),
      () => this.recoveredEdits.delete(lastResponse)
    )
  }

  async waitForQueuedRequests() {
    // Saving a predecessor can unblock another already received edit.
    // A reset must never wait for the next conversation's work.
    const generation = this.generation
    while (
      generation === this.generation &&
      (this.activeRequest || this.queue.length)
    ) {
      const requests = this.activeRequest
        ? [this.activeRequest, ...this.queue]
        : [...this.queue]
      await Promise.all(requests.map((request) => request.completed))
    }
  }

  private async processQueue() {
    if (this.processingQueue) {
      return
    }
    this.processingQueue = true
    try {
      while (this.queue.length > 0) {
        const queuedEdit = this.queue.shift()
        if (!queuedEdit) {
          break
        }
        this.activeRequest = queuedEdit
        this.activeOrderedId = queuedEdit.request.orderedId
        try {
          await queuedEdit.run()
        } catch (error: unknown) {
          console.error('Failed to process Zookeeper file request.', error)
        } finally {
          this.activeRequest = undefined
          if (this.activeOrderedId === queuedEdit.request.orderedId) {
            this.activeOrderedId = undefined
          }
          this.pendingRequestCount -= 1
          if (!this.hasPendingRequests) {
            this.fileWriteProgressSignal.value = undefined
            this.deps.onQueueIdle?.()
          }
        }
      }
    } finally {
      this.processingQueue = false
    }
  }

  private refreshModel(editor: ZookeeperFileEditEditor) {
    if (editor.refreshAfterEdit() === 'exited-sketch') {
      this.deps.onDetachedThumbnailNeeded?.()
      return
    }
    if (editor.path !== this.deps.getProject()?.default_file) {
      this.deps.onDetachedThumbnailNeeded?.()
    }
  }

  private localProject() {
    const project = this.deps.getProject()
    return project?.cloudProjectId ? undefined : project
  }

  /** Queues an edit whose orderedId was assigned when it was received. */
  enqueue(
    request: ZookeeperNewFileRequest,
    onApplied: () => void,
    onFailed?: () => void
  ) {
    // Re-ordering of the queue happens at the end of this function
    if (this.disposed) {
      return
    }
    const project = this.localProject()
    if (!project) return
    const { kclManager, projectOperations, session } = this.deps
    const requestGeneration = this.generation
    const requestProjectPath = project.path
    const requestProjectIsCurrent = () =>
      this.localProject()?.path === requestProjectPath
    const requestIsCurrent = () =>
      !this.disposed &&
      this.generation === requestGeneration &&
      this.deps.isSessionCurrent() &&
      requestProjectIsCurrent()
    const activeFilePath =
      request.fileFocusedOnInEditor?.path ??
      kclManager?.path ??
      project.default_file ??
      ''
    const payload = prepareZookeeperNewFileRequest({
      ...request,
      fallbackFilePath: activeFilePath,
    })

    if (!payload) {
      return
    }
    if (payload.files.length === 0 && payload.filesToDelete.length === 0) {
      onApplied()
      return
    }

    const { verification } = request
    const warnSkipped = () => {
      if (request.conversationId && requestIsCurrent())
        this.editReceipts.warnings.record(
          requestProjectPath,
          request.conversationId,
          request.editId
        )
    }

    if (this.deps.isEditorCurrent()) kclManager?.clearModelSelection()

    const activeRelativePath =
      requestProjectPath && activeFilePath
        ? normalizeKCLFileDeletePath(
            fsZds.relative(requestProjectPath, activeFilePath)
          )
        : ''
    const shouldRecordHistory = Boolean(
      requestProjectPath &&
        !this.deps.isBackground() &&
        payload.zookeeperEditPatch?.changed_files?.length
    )
    if (shouldRecordHistory && requestProjectPath) {
      this.deps.history?.reserve({
        activeFilePath,
        exchangeId: request.exchangeId,
        projectPath: requestProjectPath,
      })
    }

    const fileCount = payload.files.length
    this.pendingRequestCount += 1
    const previousProgress = this.fileWriteProgressSignal.peek()
    this.fileWriteProgressSignal.value = {
      written: previousProgress?.written ?? 0,
      total: (previousProgress?.total ?? 0) + payload.files.length,
    }
    let writtenCount = 0
    const updateWriteProgress = (written: number) => {
      if (!requestIsCurrent()) return
      const progress = this.fileWriteProgressSignal.peek()
      if (!progress) return
      const nextWritten = Math.min(fileCount, Math.max(writtenCount, written))
      if (nextWritten === writtenCount) return
      this.fileWriteProgressSignal.value = {
        ...progress,
        written: progress.written + nextWritten - writtenCount,
      }
      writtenCount = nextWritten
    }

    const { promise: completed, resolve: finish } =
      Promise.withResolvers<undefined>()
    // Reserve the replay position now. A reconnect may redeliver the edit
    // while it is queued or before its disk write settles.
    const writeErrorId = request.editId
      ? 'zookeeper-write-error:' + requestProjectPath + ':' + request.editId
      : undefined
    const retry = request.editId && this.editReceipts.paths.has(request.editId)
    if (request.editId) this.editReceipts.paths.set(request.editId, [])
    this.queue.push({
      request,
      completed,
      run: async () => {
        let dispatched = false
        let committed = false
        let releaseWrite: (() => void) | undefined
        const canFinish = () =>
          dispatched
            ? requestProjectIsCurrent() &&
              (this.deps.isEditorCurrent() || this.deps.isBackground())
            : requestIsCurrent()
        const cancelHistory = () => {
          if (shouldRecordHistory)
            this.deps.history?.cancel({ exchangeId: request.exchangeId })
        }
        try {
          if (!requestIsCurrent() || !requestProjectPath) {
            cancelHistory()
            return
          }
          if (verification?.laterEdits.length) {
            const superseded = this.editReceipts.supersededPaths(
              requestProjectPath,
              payload,
              request.editId,
              verification.laterEdits,
              verification.retry
            )
            const keep = (path: string) =>
              !superseded.has(
                fsZds.join(
                  requestProjectPath,
                  normalizeZookeeperPatchPath(path)
                )
              )
            payload.files = payload.files.filter((file) =>
              keep(file.requestedFileName)
            )
            payload.filesToDelete = payload.filesToDelete.filter((file) =>
              keep(file.requestedFileName)
            )
            const patch = payload.zookeeperEditPatch
            if (patch?.changed_files)
              patch.changed_files = patch.changed_files.filter((file) =>
                keep(file.path)
              )
            if (!payload.files.length && !payload.filesToDelete.length) {
              committed = true
              cancelHistory()
              updateWriteProgress(fileCount)
              onApplied()
              return
            }
          }
          const activeFileDeleted =
            activeRelativePath.length > 0 &&
            payload.filesToDelete.some(
              (file) =>
                normalizeKCLFileDeletePath(file.requestedFileName) ===
                activeRelativePath
            )
          const activeFileOutput = payload.files.find(
            (file) =>
              normalizeKCLFileDeletePath(file.requestedFileName) ===
              activeRelativePath
          )
          const editorPath = kclManager?.path
          const editorCode = kclManager?.code
          if (shouldRecordHistory && payload.zookeeperEditPatch) {
            await this.deps.history?.begin({
              activeFilePath,
              exchangeId: request.exchangeId,
              patch: payload.zookeeperEditPatch,
              projectPath: requestProjectPath,
              reserved: true,
            })
          }
          if (!requestIsCurrent()) {
            cancelHistory()
            return
          }
          dispatched = true
          if (
            kclManager &&
            !this.deps.isBackground() &&
            this.deps.isEditorCurrent()
          ) {
            releaseWrite = kclManager.deferFileReload('project-write')
          }
          const edits = [
            ...payload.files.map((file) => ({
              path: fsZds.join(requestProjectPath, file.requestedFileName),
              contents: file.requestedCode,
            })),
            ...payload.filesToDelete.map((file) => ({
              path: fsZds.join(requestProjectPath, file.requestedFileName),
              contents: null,
            })),
          ]
          const checked: Array<
            ProjectFileEdit & {
              contents: string | null
              expectedContents: (string | null)[]
            }
          > = []
          const submission = verification?.retainedSubmission
          const run = payload.zookeeperEditPatch?.run_id
          const written =
            submission && run
              ? this.editReceipts.submittedWrites.get(submission)
              : undefined
          if (verification) {
            // A user can autosave after sending the prompt, even if they
            // return before the live edit arrives. Compare inside the same
            // write lock for live, background and recovered edits.
            const previous = verification.previousWrites(requestProjectPath)
            const changes = new Map(
              payload.zookeeperEditPatch?.changed_files?.map((file) => [
                fsZds.join(
                  requestProjectPath,
                  normalizeZookeeperPatchPath(file.path)
                ),
                file,
              ])
            )
            for (const edit of edits) {
              const file = changes.get(edit.path)
              const saved = written?.get(edit.path)
              // Without an explicit baseline, use the latest acknowledged
              // version for this submission, even across tool runs. The
              // original bytes could now represent a manual restore.
              let prior = previous.get(edit.path)
              const missingBaseline =
                (file?.status === 'modified' && !file.diff) ||
                (file?.status === 'deleted' && file.previous_contents == null)
              if (
                saved &&
                (missingBaseline || (prior === undefined && saved.run === run))
              )
                prior = saved.contents
              let original = prior === skippedCreation ? undefined : prior
              if (original === undefined && file)
                original =
                  file.status === 'created'
                    ? null
                    : getZookeeperChangedFilePreviousCode(
                        file,
                        edit.contents ?? ''
                      )
              if (original === undefined) original = saved?.contents
              const expectedContents: (string | null)[] = []
              if (prior === skippedCreation && original !== null)
                expectedContents.push(null)
              if (original !== undefined) expectedContents.push(original)
              if (request.editId && original !== undefined)
                expectedContents.push(
                  ...this.editReceipts.previousVersions(
                    request.editId,
                    edit.path,
                    original
                  )
                )
              if (!expectedContents.length && file) {
                const submitted =
                  verification.retainedSubmission ?? verification.submitted
                const bytes =
                  submitted?.[normalizeZookeeperPatchPath(file.path)]
                if (bytes)
                  expectedContents.push(
                    new TextDecoder().decode(Uint8Array.from(bytes))
                  )
              }
              const earlier = verification.batch?.get(edit.path)
              if (
                earlier &&
                file?.status === 'modified' &&
                expectedContents.some((value) => earlier.before.includes(value))
              )
                expectedContents.push(earlier.after)
              // Successful cumulative writes belong only to this prompt
              // and run, as checked by previousWrites above.
              const priorLive = verification.failed?.get(edit.path)
              if (
                !verification.batch &&
                !verification.submitted &&
                priorLive &&
                file?.status === 'modified' &&
                expectedContents.includes(priorLive.after)
              )
                expectedContents.push(priorLive.before)
              if (!expectedContents.length) {
                cancelHistory()
                warnSkipped()
                toast.error(
                  `Could not verify the original file in ${getProjectDisplayName(project)}. Your saved work was kept.`
                )
                return
              }
              checked.push({ ...edit, expectedContents })
            }
          }
          for (const edit of checked) verification?.failed?.delete(edit.path)
          await projectOperations
            .applyEdits(
              requestProjectPath,
              verification ? checked : edits,
              ({ written }) => updateWriteProgress(written)
            )
            .catch((error: unknown) => {
              if (!(error instanceof ProjectEditConflict))
                for (const edit of checked)
                  verification?.failed?.set(edit.path, {
                    before: edit.expectedContents[0],
                    after: edit.contents,
                  })
              return Promise.reject(error)
            })
          committed = true
          if (submission && run) {
            const versions =
              written ??
              new Map<string, { run: string; contents: string | null }>()
            for (const edit of checked)
              versions.set(edit.path, { run, contents: edit.contents })
            this.editReceipts.submittedWrites.set(submission, versions)
          }
          for (const edit of checked)
            verification?.batch?.set(edit.path, {
              before: edit.expectedContents,
              after: edit.contents,
            })
          if (request.editId)
            this.editReceipts.paths.set(
              request.editId,
              edits.map((edit) => edit.path)
            )
          updateWriteProgress(fileCount)
          const modelPath = kclManager?.path
          const currentFile = edits.find((edit) => edit.path === modelPath)
          const canPublish = requestIsCurrent()
          const isLiveEditor = () =>
            this.deps.isEditorCurrent() && !this.deps.isBackground()
          // Publish before history can flush or a project refresh can replace
          // the Modeling view that received this edit.
          if (canPublish) {
            this.deps.onProjectFilesChanged?.()
            if (this.deps.syncSavedEdits) {
              this.deps.syncSavedEdits(edits)
            } else if (
              kclManager &&
              isLiveEditor() &&
              project.name === payload.requestedProjectName &&
              currentFile &&
              currentFile.contents !== null &&
              (modelPath === editorPath
                ? kclManager.code === editorCode
                : !kclManager.hasUnsavedLocalChanges())
            ) {
              kclManager.applyProjectCode(
                currentFile.contents,
                shouldRecordHistory ? 'grouped' : 'reset'
              )
            }
          }
          // Changes to imports also need a render when the entrypoint is unchanged.
          const renderCode = currentFile
            ? currentFile.contents
            : kclManager?.code
          const refreshModel = canPublish && isLiveEditor()
          try {
            // A retained opening still needs its tree updated after the view detaches.
            if (this.deps.refreshOpening) await this.deps.refreshOpening()
            if (!canFinish()) {
              cancelHistory()
              return
            }
            if (shouldRecordHistory && payload.zookeeperEditPatch) {
              if (this.deps.isBackground()) {
                cancelHistory()
              } else {
                await this.deps.history?.complete({
                  activeFileDeleted,
                  activeFilePath,
                  activeFileRequestedCode: activeFileOutput?.requestedCode,
                  currentFilePath:
                    currentFile?.contents === null
                      ? undefined
                      : currentFile?.path,
                  currentFileRequestedCode: currentFile?.contents ?? undefined,
                  exchangeId: request.exchangeId,
                  requestIsCurrent: canFinish,
                  patch: payload.zookeeperEditPatch,
                  projectPath: requestProjectPath,
                })
              }
            }
            if (!requestIsCurrent() || !canFinish()) return
            if (this.deps.isBackground()) {
              this.deps.onDetachedThumbnailNeeded?.()
              onApplied()
              return
            }
            await session?.refreshProject()
            if (!requestIsCurrent() || !canFinish()) return
            if (
              kclManager &&
              edits.some(
                (edit) =>
                  edit.path === kclManager.path && edit.contents === null
              )
            ) {
              await session?.openFile?.(
                project.default_file ??
                  fsZds.join(requestProjectPath, 'main.kcl'),
                { projectPath: requestProjectPath }
              )
            }
          } finally {
            // A failed refresh or a chat reset cannot undo a published edit.
            // Still render it if this view owns exactly that file and text.
            if (
              refreshModel &&
              kclManager &&
              typeof renderCode === 'string' &&
              this.deps.isSessionCurrent() &&
              requestProjectIsCurrent() &&
              isLiveEditor() &&
              kclManager.path === modelPath &&
              isCodeTheSame(kclManager.code, renderCode)
            ) {
              this.refreshModel(kclManager)
            }
          }
          if (requestIsCurrent() && canFinish()) {
            onApplied()
            request.reveal?.(edits)
          }
        } catch (error) {
          cancelHistory()
          if (!committed) warnSkipped()
          if (error instanceof UnsavedEditorChanges) {
            toast.error(
              `Zookeeper couldn't update ${getProjectDisplayName(project)} because it has unsaved edits. Save your changes and ask Zookeeper to try again.`,
              { id: 'zookeeper-unsaved-edits:' + requestProjectPath }
            )
            return
          }
          if (error instanceof ProjectEditConflict) {
            const id = request.editId
            const notice = toast.error(
              `The file in ${getProjectDisplayName(project)} changed since this reply. Your saved work was kept.`,
              { id: id ? this.editReceipts.conflicts.get(id) : undefined }
            )
            if (id && verification?.batch && requestIsCurrent())
              this.editReceipts.conflicts.set(id, notice)
            return
          }
          // A refresh can fail after the edit has already reached disk.
          if (!committed && requestIsCurrent())
            toast.error(
              `Zookeeper couldn't save all changes to ${getProjectDisplayName(project)}. Check the project files and try again.`,
              { id: writeErrorId }
            )
          console.error('Failed to apply Zookeeper file edits.', error)
        } finally {
          if (committed && request.editId) {
            if (request.conversationId)
              this.editReceipts.warnings.saved(
                requestProjectPath,
                request.conversationId,
                request.editId
              )
            if (retry && writeErrorId) toast.dismiss(writeErrorId)
            const notice = this.editReceipts.committed(request.editId)
            if (notice) toast.dismiss(notice)
          }
          if (!committed) {
            if (request.editId)
              this.editReceipts.paths.set(request.editId, undefined)
            // A retry on this socket can reuse the same replay object.
            onFailed?.()
          }
          releaseWrite?.()
          finish(undefined)
        }
      },
    })
    // Reorder waiting edits on arrival. The active edit finishes before the
    // worker takes the next request from this sorted queue.
    this.queue.sort(
      (left, right) => left.request.orderedId - right.request.orderedId
    )
    void this.processQueue().catch((error: unknown) => {
      console.error('Failed to process Zookeeper file queue.', error)
    })
  }
}

function committedCloudModel(
  project: Project,
  result: unknown
): ProjectFileEdit | undefined {
  if (
    !isRecord(result) ||
    result.type !== 'project_write_file' ||
    result.ok !== true ||
    result.project_id !== `cloud:${project.cloudProjectId}` ||
    !isRecord(result.output) ||
    result.output.id !== project.cloudProjectId ||
    typeof result.output.path !== 'string' ||
    typeof result.output.contents !== 'string' ||
    result.output.encoding !== 'utf-8'
  )
    return

  const path = fsZds.resolve(project.path, result.output.path)
  if (!getRelativePathIfContained(project.path, path)) return
  return { path, contents: result.output.contents }
}
