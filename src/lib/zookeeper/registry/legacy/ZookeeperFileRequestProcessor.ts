import { getRelativePathIfContained } from '@src/lib/paths'
import { isRecord } from '@src/lib/utils'
import type { OpeningEdits } from '@src/lib/zookeeper/openingEdits'
import type { ProjectFileEdit } from '@src/lib/projectSession/projectOperations'
import type { ProjectSessionService } from '@src/registry/contracts/projectSession'
import { signal, type ReadonlySignal } from '@preact/signals-core'
import type { MlCopilotServerMessage, MlToolResult } from '@kittycad/lib'
import type { ZookeeperFileEditEditor } from '@src/lib/zookeeper/editorCapabilities'
import { isCodeTheSame } from '@src/lib/codeEditor'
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
  history?: ZookeeperEditPatchHistory
  getProject: () => Project | undefined
  isEditorCurrent: () => boolean
  isBackground: () => boolean
  isSessionCurrent: () => boolean
  kclManager?: ZookeeperFileEditEditor
  projectOperations: OpeningEdits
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

type QueuedZookeeperFileRequest = {
  request: ZookeeperNewFileRequest
  run: () => Promise<void>
  completed: Promise<void>
}

/** Applies live edit_kcl_code patches to local projects in the order they arrive. */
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

    if (snapshot.context.lastMessageType !== 'tool_output') {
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

    const projectName = snapshot.context.projectNameCurrentlyOpened
    if (!projectName) {
      return
    }

    const requestId =
      lastExchange.request?.type === 'user' && !lastExchange.migrationRequestId
        ? lastExchange.request.correlation_id
        : undefined
    const reveal = requestId
      ? this.deps.prepareModelReveal?.(requestId)
      : undefined
    const result = lastResponse.tool_output.result
    const project = this.deps.getProject()
    if (project?.cloudProjectId) {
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
        (!this.deps.isBackground() || !!projectOperations.recordExchange) &&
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
          const progress = ({ written }: BulkFileWriteProgress) =>
            updateWriteProgress(written)
          if (
            shouldRecordHistory &&
            projectOperations.recordExchange &&
            this.deps.history
          ) {
            await projectOperations.applyEdits(
              requestProjectPath,
              edits,
              progress,
              this.deps.history.captureWrite(request.exchangeId, edits)
            )
          } else {
            await projectOperations.applyEdits(
              requestProjectPath,
              edits,
              progress
            )
          }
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
              if (
                this.deps.isBackground() &&
                !projectOperations.recordExchange
              ) {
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
