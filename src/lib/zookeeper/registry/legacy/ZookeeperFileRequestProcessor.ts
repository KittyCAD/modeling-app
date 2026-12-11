import type { ProjectOperationsService } from '@src/lib/projectSession/projectOperations'
import type { ProjectSessionService } from '@src/registry/contracts/projectSession'
import { signal, type ReadonlySignal } from '@preact/signals-core'
import type { MlCopilotServerMessage, MlToolResult } from '@kittycad/lib'
import type { ZookeeperFileEditEditor } from '@src/lib/zookeeper/editorCapabilities'
import fsZds from '@src/lib/fs-zds'
import type { FileEntry, Project } from '@src/lib/project'
import type { ZookeeperEditPatchHistory } from '@src/lib/zookeeper/registry/legacy/ZookeeperEditPatchHistory'
import type { ZookeeperManagerActor } from '@src/lib/zookeeper/zookeeperManagerMachine'
import { normalizeKCLFileDeletePath } from '@src/lib/projectSession/projectFiles'
import {
  prepareZookeeperNewFileRequest,
  type BulkFileWriteProgress,
} from '@src/lib/zookeeper/projectFiles'

interface ZookeeperFileRequestProcessorDependencies {
  initialLastMessageId?: number
  history: ZookeeperEditPatchHistory
  getProject: () => Project | undefined
  isEditorCurrent: () => boolean
  isBackground: () => boolean
  isSessionCurrent: () => boolean
  kclManager: ZookeeperFileEditEditor
  projectOperations: Pick<ProjectOperationsService, 'applyEdits'>
  session: Pick<ProjectSessionService, 'refreshProject' | 'openFile'>
  onEditApplied: (response: MlCopilotServerMessage) => void
  onQueueIdle?: () => void
  canUpdateLocalThumbnail?: () => boolean
  onProjectFilesChanged?: () => void
  onDetachedThumbnailNeeded?: () => void
}

export type ZookeeperNewFileRequest = {
  // This only ensures the order of the edits received; there is no guarantee the server is sending us edits in-order.
  orderedId: number
  toolOutput: MlToolResult
  projectNameCurrentlyOpened: string
  fileFocusedOnInEditor?: FileEntry
  exchangeId: number
}

type QueuedZookeeperFileRequest = {
  request: ZookeeperNewFileRequest
  run: () => Promise<void>
  completed: Promise<void>
}

const editorWriteCounts = new WeakMap<ZookeeperFileEditEditor, number>()

function beginEditorWrite(editor: ZookeeperFileEditEditor) {
  editorWriteCounts.set(editor, (editorWriteCounts.get(editor) ?? 0) + 1)
  editor.zookeeperManagerMachineBulkManipulatingFileSystem = true
}

function endEditorWrite(editor: ZookeeperFileEditEditor) {
  const remaining = (editorWriteCounts.get(editor) ?? 1) - 1
  if (remaining > 0) editorWriteCounts.set(editor, remaining)
  else {
    editorWriteCounts.delete(editor)
    editor.zookeeperManagerMachineBulkManipulatingFileSystem = false
  }
}

/**
 * Temporary client-side handling for legacy edit_kcl_code/text_to_cad replies.
 * Works for local and cloud projects until Zookeeper writes through project_*
 * tools everywhere. Those tools are handled separately by cloud refresh; this
 * queue must never apply their results as file contents.
 */
export class ZookeeperFileRequestProcessor {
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
    this.fileWriteProgressSignal.value = undefined
    this.lastMessageId = undefined
    return this.waitForQueuedRequests()
  }

  handleActorSnapshot(
    snapshot: ReturnType<ZookeeperManagerActor['getSnapshot']>
  ) {
    if (
      this.disposed ||
      snapshot.context.lastMessageId === this.lastMessageId
    ) {
      return
    }
    this.lastMessageId = snapshot.context.lastMessageId

    if (snapshot.context.lastMessageType === 'delta') {
      return
    }

    const exchanges = snapshot.context.conversation?.exchanges ?? []
    const lastExchange = exchanges.at(-1)
    if (!lastExchange) {
      return
    }
    const lastResponse = lastExchange.responses?.at(-1)
    if (!lastResponse || !('tool_output' in lastResponse)) {
      return
    }

    const result = lastResponse.tool_output.result
    if (result.type !== 'edit_kcl_code' && result.type !== 'text_to_cad') {
      return
    }
    const projectName = snapshot.context.projectNameCurrentlyOpened
    if (!projectName) {
      return
    }

    this.nextOrderedId += 1
    this.enqueue(
      {
        orderedId: this.nextOrderedId,
        toolOutput: lastResponse.tool_output.result,
        projectNameCurrentlyOpened: projectName,
        fileFocusedOnInEditor: snapshot.context.fileFocusedOnInEditor,
        exchangeId: exchanges.length - 1,
      },
      () => this.deps.onEditApplied(lastResponse)
    )

    if (this.deps.isEditorCurrent()) {
      this.deps.kclManager.engineCommandManager.modelingSend({
        type: 'Set selection',
        data: { selection: {}, selectionType: 'singleCodeCursor' },
      })
    }
  }

  private async waitForQueuedRequests() {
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

  /** Queues an edit whose orderedId was assigned when it was received. */
  enqueue(request: ZookeeperNewFileRequest, onApplied: () => void) {
    // Re-ordering of the queue happens at the end of this function
    if (this.disposed) {
      return
    }
    const project = this.deps.getProject()
    const { kclManager, projectOperations, session } = this.deps
    const requestGeneration = this.generation
    const requestProjectPath = project?.path
    const requestProjectIsCurrent = () =>
      this.deps.getProject()?.path === requestProjectPath
    const requestIsCurrent = () =>
      !this.disposed &&
      this.generation === requestGeneration &&
      this.deps.isSessionCurrent() &&
      requestProjectIsCurrent()
    const activeFilePath =
      request.fileFocusedOnInEditor?.path ?? kclManager.path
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
    const shouldRefreshActiveEditor = Boolean(
      !activeFileDeleted &&
        activeFileOutput &&
        project?.name === payload.requestedProjectName &&
        activeFilePath === kclManager.path
    )
    if (shouldRecordHistory && requestProjectPath) {
      this.deps.history.reserve({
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
        let ownsEditorWrite = false
        const canFinish = () =>
          dispatched
            ? requestProjectIsCurrent() &&
              (this.deps.isEditorCurrent() || this.deps.isBackground())
            : requestIsCurrent()
        const cancelHistory = () => {
          if (shouldRecordHistory)
            this.deps.history.cancel({ exchangeId: request.exchangeId })
        }
        try {
          if (!requestIsCurrent() || !requestProjectPath) {
            cancelHistory()
            return
          }
          if (shouldRecordHistory && payload.zookeeperEditPatch) {
            await this.deps.history.begin({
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
          if (!this.deps.isBackground() && this.deps.isEditorCurrent()) {
            beginEditorWrite(kclManager)
            ownsEditorWrite = true
          }
          await projectOperations.applyEdits(
            requestProjectPath,
            [
              ...payload.files.map((file) => ({
                path: fsZds.join(requestProjectPath, file.requestedFileName),
                contents: file.requestedCode,
              })),
              ...payload.filesToDelete.map((file) => ({
                path: fsZds.join(requestProjectPath, file.requestedFileName),
                contents: null,
              })),
            ],
            ({ written }) => updateWriteProgress(written)
          )
          updateWriteProgress(payload.files.length)
          if (requestProjectIsCurrent()) this.deps.onProjectFilesChanged?.()
          if (!canFinish()) {
            cancelHistory()
            return
          }
          if (shouldRecordHistory && payload.zookeeperEditPatch) {
            const currentRelative = kclManager.path
              ? normalizeKCLFileDeletePath(
                  fsZds.relative(requestProjectPath, kclManager.path)
                )
              : ''
            const currentFile = payload.files.find(
              (file) =>
                normalizeKCLFileDeletePath(file.requestedFileName) ===
                currentRelative
            )
            if (this.deps.isBackground()) {
              cancelHistory()
            } else {
              await this.deps.history.complete({
                activeFileDeleted,
                activeFilePath,
                activeFileRequestedCode: activeFileOutput?.requestedCode,
                currentFilePath: currentFile ? kclManager.path : undefined,
                currentFileRequestedCode: currentFile?.requestedCode,
                exchangeId: request.exchangeId,
                requestIsCurrent: canFinish,
                patch: payload.zookeeperEditPatch,
                projectPath: requestProjectPath,
              })
            }
          }
          if (!requestIsCurrent() || !canFinish()) return
          if (this.deps.isBackground()) {
            if (this.deps.canUpdateLocalThumbnail?.())
              this.deps.onDetachedThumbnailNeeded?.()
            onApplied()
            return
          }
          await session.refreshProject()
          if (!requestIsCurrent() || !canFinish()) return
          if (
            shouldRefreshActiveEditor &&
            activeFileOutput &&
            kclManager.path === activeFilePath &&
            kclManager.code !== activeFileOutput.requestedCode
          ) {
            kclManager.updateCodeEditor(activeFileOutput.requestedCode, {
              shouldAddToHistory: false,
              shouldClearHistory: !shouldRecordHistory,
              shouldExecute: false,
              shouldResetCamera: true,
              shouldWriteToDisk: !shouldRecordHistory,
            })
          }
          if (activeFileDeleted && kclManager.path === activeFilePath) {
            await session.openFile(
              fsZds.join(
                requestProjectPath,
                payload.requestedFileNameWithExtension || 'main.kcl'
              ),
              { projectPath: requestProjectPath }
            )
          }
          if (requestIsCurrent() && canFinish()) {
            const modeling = kclManager.modelingState
            const localThumbnail = this.deps.canUpdateLocalThumbnail?.()
            if (modeling?.matches('sketchSolveMode')) {
              kclManager.engineCommandManager.modelingSend({
                type: 'Exit sketch',
              })
              if (localThumbnail) this.deps.onDetachedThumbnailNeeded?.()
            } else if (localThumbnail) {
              kclManager.scheduleCurrentCodeExecution(
                !modeling?.matches('Sketch'),
                { updateThumbnail: true }
              )
              if (kclManager.path !== this.deps.getProject()?.default_file)
                this.deps.onDetachedThumbnailNeeded?.()
            } else {
              kclManager.scheduleCurrentCodeExecution(
                !modeling?.matches('Sketch')
              )
            }
            onApplied()
          }
        } catch (error) {
          cancelHistory()
          console.error('Failed to apply Zookeeper file edits.', error)
        } finally {
          if (ownsEditorWrite) endEditorWrite(kclManager)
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
