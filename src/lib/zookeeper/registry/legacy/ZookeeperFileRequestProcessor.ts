import { getRelativePathIfContained } from '@src/lib/paths'
import { isRecord } from '@src/lib/utils'
import type {
  ProjectFileEdit,
  ProjectOperationsService,
} from '@src/lib/projectSession/projectOperations'
import type { ProjectSessionService } from '@src/registry/contracts/projectSession'
import { signal, type ReadonlySignal } from '@preact/signals-core'
import type { MlCopilotServerMessage, MlToolResult } from '@kittycad/lib'
import type { ZookeeperFileEditEditor } from '@src/lib/zookeeper/editorCapabilities'
import { isCodeTheSame } from '@src/lib/codeEditor'
import fsZds from '@src/lib/fs-zds'
import type { FileEntry, Project } from '@src/lib/project'
import type { ZookeeperEditPatchHistory } from '@src/lib/zookeeper/registry/legacy/ZookeeperEditPatchHistory'
import {
  isResponseComplete,
  type ZookeeperManagerActor,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import { zookeeperProjectId } from '@src/lib/zookeeper/zookeeperPromptRequest'
import { isSuccessfulKclEdit } from '@src/lib/zookeeper/zookeeperEditPatch'
import isEqual from 'react-fast-compare'
import toast from 'react-hot-toast'
import { normalizeKCLFileDeletePath } from '@src/lib/projectSession/projectFiles'
import {
  prepareZookeeperNewFileRequest,
  type BulkFileWriteProgress,
} from '@src/lib/zookeeper/projectFiles'

interface ZookeeperFileRequestProcessorDependencies {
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

export type ZookeeperNewFileRequest = {
  // This only ensures the order of the edits received; there is no guarantee the server is sending us edits in-order.
  orderedId: number
  toolOutput: MlToolResult
  projectNameCurrentlyOpened: string
  fileFocusedOnInEditor?: FileEntry
  exchangeId: number
  reveal?: (edits: readonly ProjectFileEdit[]) => void
}

type ZookeeperSnapshot = ReturnType<ZookeeperManagerActor['getSnapshot']>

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
    edits: MlCopilotServerMessage[]
  }
  private readonly recoveredEdits = new WeakSet<MlCopilotServerMessage>()

  get awaitingEditHistory() {
    return !!this.interrupted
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
    this.generation += 1
    this.interrupted = undefined
    this.fileWriteProgressSignal.value = undefined
    this.lastMessageId = undefined
    return this.waitForQueuedRequests()
  }

  handleActorSnapshot(snapshot: ZookeeperSnapshot) {
    if (this.disposed) return
    const { lastMessageId, lastMessageType, conversation } = snapshot.context
    const live =
      lastMessageId !== this.lastMessageId && lastMessageType === 'tool_output'
        ? conversation?.exchanges.at(-1)?.responses.at(-1)
        : undefined
    this.lastMessageId = lastMessageId
    for (const response of this.recoverInterruptedEdits(snapshot)) {
      this.recoveredEdits.add(response)
      this.applyEdit(snapshot, response)
    }
    if (!live) return
    // Setup can deliver the same edit in history and again live. Only
    // compare against edits we recovered in this particular exchange.
    const responses = conversation?.exchanges.at(-1)?.responses
    if (
      responses?.some(
        (response) =>
          this.recoveredEdits.has(response) && isEqual(response, live)
      )
    )
      return
    this.applyEdit(snapshot, live)
  }

  private recoverInterruptedEdits(
    snapshot: ZookeeperSnapshot
  ): MlCopilotServerMessage[] {
    const {
      conversationId,
      waitingForPrompt,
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
      return []
    }
    if (this.interrupted?.conversationId !== conversationId)
      this.interrupted = undefined
    if (abruptlyClosed && waitingForPrompt && this.localProject()) {
      // Another drop can interrupt recovery after only a suffix of the
      // original edits was delivered again. Keep the original order.
      const edits = this.interrupted?.edits ?? []
      for (const message of waitingForPrompt) {
        if (
          'response' in message &&
          'tool_output' in message.response &&
          isSuccessfulKclEdit(message.response.tool_output.result) &&
          !edits.some((edit) => isEqual(edit, message.response))
        )
          edits.push(message.response)
      }
      if (edits.length) this.interrupted = { conversationId, edits }
    }
    if (!this.interrupted || abruptlyClosed || !conversation) return []
    const last = conversation.exchanges.at(-1)
    if (!last?.request && (replayNextCursor || replayPageError)) return []

    // Another client may have advanced the conversation. Verify the edits
    // in order on the same turn before trusting the replayed project ID.
    const { edits } = this.interrupted
    const confirmed: MlCopilotServerMessage[] = []
    if (last?.request) {
      for (const response of last.responses) {
        if (isEqual(response, edits[confirmed.length])) confirmed.push(response)
        if (confirmed.length === edits.length) break
      }
      // The replay may confirm a prefix and live frames supply the rest.
      // Consume only the verified prefix, exactly once, in delivery order.
      edits.splice(0, confirmed.length)
      if (edits.length && !last.responses.some(isResponseComplete))
        return confirmed
    }
    this.interrupted = undefined
    if (edits.length) {
      toast.error(
        'Could not verify the interrupted edits. Check your project before continuing.'
      )
    }
    return confirmed
  }

  private applyEdit(
    snapshot: ZookeeperSnapshot,
    lastResponse: MlCopilotServerMessage
  ) {
    const exchanges = snapshot.context.conversation?.exchanges ?? []
    const lastExchange = exchanges.at(-1)
    if (!lastExchange) {
      return
    }
    if (!('tool_output' in lastResponse)) {
      return
    }

    const project = this.deps.getProject()
    if (!project) return
    // A peer can send edits before the first local prompt or during replay.
    // A retained project name alone cannot authorize a different project's edit.
    const projectId =
      lastExchange.request?.type === 'user'
        ? lastExchange.request.project_id
        : undefined
    if (projectId !== undefined && projectId !== zookeeperProjectId(project))
      return
    const projectName = projectId
      ? project.name
      : snapshot.context.projectNameCurrentlyOpened
    if (!projectName) return
    const requestId =
      lastExchange.request?.type === 'user' && !lastExchange.migrationRequestId
        ? lastExchange.request.correlation_id
        : undefined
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
    this.nextOrderedId += 1
    this.enqueue(
      {
        orderedId: this.nextOrderedId,
        toolOutput: result,
        projectNameCurrentlyOpened: projectName,
        fileFocusedOnInEditor: snapshot.context.fileFocusedOnInEditor,
        exchangeId: exchanges.length - 1,
        reveal,
      },
      () => this.deps.onEditApplied(lastResponse)
    )
  }

  async waitForQueuedRequests() {
    const requests = this.activeRequest
      ? [this.activeRequest, ...this.queue]
      : [...this.queue]
    await Promise.all(requests.map((request) => request.completed))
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
  enqueue(request: ZookeeperNewFileRequest, onApplied: () => void) {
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

    if (this.deps.isEditorCurrent()) kclManager?.clearModelSelection()

    const activeRelativePath =
      requestProjectPath && activeFilePath
        ? normalizeKCLFileDeletePath(
            fsZds.relative(requestProjectPath, activeFilePath)
          )
        : ''
    const activeFileDeleted =
      activeRelativePath.length > 0 &&
      payload.filesToDelete.some(
        (file) =>
          normalizeKCLFileDeletePath(file.requestedFileName) ===
          activeRelativePath
      )
    const shouldRecordHistory = Boolean(
      requestProjectPath &&
        !this.deps.isBackground() &&
        payload.zookeeperEditPatch?.changed_files?.length
    )
    const activeFileOutput = payload.files.find(
      (file) =>
        normalizeKCLFileDeletePath(file.requestedFileName) ===
        activeRelativePath
    )
    if (shouldRecordHistory && requestProjectPath) {
      this.deps.history?.reserve({
        activeFilePath,
        exchangeId: request.exchangeId,
        projectPath: requestProjectPath,
      })
    }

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
      const nextWritten = Math.min(
        payload.files.length,
        Math.max(writtenCount, written)
      )
      if (nextWritten === writtenCount) return
      this.fileWriteProgressSignal.value = {
        ...progress,
        written: progress.written + nextWritten - writtenCount,
      }
      writtenCount = nextWritten
    }

    const { promise: completed, resolve: finish } =
      Promise.withResolvers<undefined>()
    this.queue.push({
      request,
      completed,
      run: async () => {
        let dispatched = false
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
          await projectOperations.applyEdits(
            requestProjectPath,
            edits,
            ({ written }) => updateWriteProgress(written)
          )
          updateWriteProgress(payload.files.length)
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
          console.error('Failed to apply Zookeeper file edits.', error)
        } finally {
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
