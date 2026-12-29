import type { ExchangeRecorder } from '@src/lib/zookeeper/exchangeHistory'
import type { ProjectFileEdit } from '@src/lib/projectSession/projectOperations'
import { isolateHistory } from '@codemirror/commands'
import type { Editor } from '@src/lib/editors/registry/contract'
import { committedInteractiveEdit } from '@src/lib/editors/historyReplay'
import { readTextFile } from '@src/lib/fileSystem/readTextFile'
import type { EditorState } from '@codemirror/state'
import type { ZookeeperHistoryEditor } from '@src/lib/zookeeper/editorCapabilities'
import { isCodeTheSame } from '@src/lib/codeEditor'
import { FileNotFound } from '@src/lib/fileSystem/fileOperations'
import fsZds from '@src/lib/fs-zds'
import {
  type ZookeeperSnapshotFileReplay,
  zookeeperEditPatchHistoryEvent,
} from '@src/lib/zookeeper/editorPlugin'
import {
  mergeZookeeperEditPatches,
  normalizeZookeeperPatchPath,
  type ZookeeperEditPatch,
  type ZookeeperEditPatchFile,
} from '@src/lib/zookeeper/zookeeperEditPatch'
import {
  isResponseComplete,
  type ZookeeperManagerActor,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import { normalizeKCLFileDeletePath } from '@src/lib/projectSession/projectFiles'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import { applyPatch, parsePatch, reversePatch } from 'diff'

type BeginZookeeperHistoryWriteProps = {
  activeFilePath?: string
  exchangeId: number
  patch: ZookeeperEditPatch
  projectPath: string
  reserved?: boolean
}

type ReserveZookeeperHistoryWriteProps = {
  activeFilePath?: string
  exchangeId: number
  projectPath: string
}

type CancelZookeeperHistoryWriteProps = {
  exchangeId: number
}

type CompleteZookeeperHistoryWriteProps = {
  activeFileDeleted: boolean
  activeFilePath?: string
  activeFileRequestedCode?: string
  currentFilePath?: string
  currentFileRequestedCode?: string
  exchangeId: number
  requestIsCurrent: () => boolean
  patch: ZookeeperEditPatch
  projectPath: string
}

type ZookeeperManagerSnapshot = ReturnType<ZookeeperManagerActor['getSnapshot']>

export class ZookeeperEditPatchHistory {
  private readonly pendingByExchange = new Map<
    number,
    PendingZookeeperHistory
  >()
  private lastMessageId: number | undefined
  private disposed = false

  constructor(
    private readonly target:
      | ZookeeperHistoryEditor
      | { findEditor: (path: string) => Editor | undefined }
      | { recordExchange: ExchangeRecorder },
    private readonly fileOperations: Pick<
      FileOperationsRegistryService,
      'readFile'
    >,
    private readonly isProjectCurrent: (path: string) => boolean = () => true
  ) {}

  reserve({
    activeFilePath,
    exchangeId,
    projectPath,
  }: ReserveZookeeperHistoryWriteProps) {
    if (this.disposed) {
      return
    }

    const pending =
      this.pendingByExchange.get(exchangeId) ?? createPendingZookeeperHistory()
    pending.outstandingWrites += 1
    pending.projectPath ??= projectPath
    this.captureActiveEditorState(pending, activeFilePath)
    this.pendingByExchange.set(exchangeId, pending)
    this.markRecording()
  }

  async begin({
    activeFilePath,
    exchangeId,
    patch,
    projectPath,
    reserved,
  }: BeginZookeeperHistoryWriteProps) {
    if (this.disposed) {
      return
    }

    const pending =
      this.pendingByExchange.get(exchangeId) ?? createPendingZookeeperHistory()
    if (reserved && !this.pendingByExchange.has(exchangeId)) {
      return
    }
    if (!reserved) {
      pending.outstandingWrites += 1
    }
    pending.projectPath ??= projectPath
    this.captureActiveEditorState(pending, activeFilePath)
    this.pendingByExchange.set(exchangeId, pending)
    this.markRecording()
    if ('recordExchange' in this.target) return
    if ('findEditor' in this.target) {
      // A saved manual edit between tool calls must not be undone with the turn.
      const previous =
        pending.activeFileRequestedCode ?? pending.document?.before
      if (
        pending.document &&
        previous !== undefined &&
        !isCodeTheSame(pending.document.editor.contents.peek(), previous)
      )
        pending.document = null
      return
    }
    if (!pending.snapshotCaptureFailed) {
      pending.snapshotFilesBeforeCurrentWrite = cloneZookeeperSnapshotFiles(
        pending.snapshotFilesByRelativePath
      )

      try {
        await captureZookeeperSnapshotPreviousContents({
          fileOperations: this.fileOperations,
          kclManager: this.target,
          patch,
          pending,
          projectPath,
        })
      } catch (error: unknown) {
        console.error('Failed to capture Zookeeper history snapshots.', error)
        invalidateZookeeperSnapshotFiles(pending)
      }
    }
  }

  /** Group the actual writes, including files omitted from the final streamed patch. */
  captureWrite(exchangeId: number, edits: readonly ProjectFileEdit[]) {
    return async () => {
      const pending = this.pendingByExchange.get(exchangeId)
      if (
        !pending ||
        !pending.projectPath ||
        !('recordExchange' in this.target)
      )
        return Promise.reject(
          new Error('The Zookeeper exchange closed before its write.')
        )
      pending.snapshotFilesBeforeCurrentWrite = cloneZookeeperSnapshotFiles(
        pending.snapshotFilesByRelativePath
      )
      pending.position ??= this.target.recordExchange.position()
      for (const { path, contents } of edits) {
        const relativePath = fsZds.relative(pending.projectPath, path)
        const previous = pending.snapshotFilesByRelativePath.get(relativePath)
        const current = await this.target.recordExchange.read(path)
        if (previous && previous.nextContent !== current)
          return Promise.reject(
            new Error('A file changed between Zookeeper edits: ' + relativePath)
          )
        pending.snapshotFilesByRelativePath.set(relativePath, {
          relativePath,
          absolutePath: path,
          previousContent: previous ? previous.previousContent : current,
          nextContent:
            contents instanceof Uint8Array
              ? new TextDecoder('utf-8', { fatal: true }).decode(contents)
              : contents,
        })
      }
    }
  }

  cancel({ exchangeId }: CancelZookeeperHistoryWriteProps) {
    if (this.disposed) {
      return
    }

    const pending = this.pendingByExchange.get(exchangeId)
    if (!pending) {
      this.releaseHistoryIfIdle()
      return
    }

    restoreZookeeperSnapshotFilesBeforeCurrentWrite(pending)
    pending.outstandingWrites = Math.max(0, pending.outstandingWrites - 1)
    if (
      pending.outstandingWrites === 0 &&
      !pending.patch?.changed_files?.length
    ) {
      this.pendingByExchange.delete(exchangeId)
    } else {
      this.pendingByExchange.set(exchangeId, pending)
      this.tryFlush(exchangeId)
    }

    this.releaseHistoryIfIdle()
  }

  async complete({
    activeFileDeleted,
    activeFilePath,
    activeFileRequestedCode,
    currentFilePath,
    currentFileRequestedCode,
    exchangeId,
    requestIsCurrent,
    patch,
    projectPath,
  }: CompleteZookeeperHistoryWriteProps) {
    if (this.disposed) {
      return
    }

    const pending = this.pendingByExchange.get(exchangeId)
    if (!pending) {
      return
    }
    if (!requestIsCurrent()) {
      this.cancel({ exchangeId })
      return
    }

    if ('path' in this.target && !pending.snapshotCaptureFailed) {
      try {
        await captureZookeeperSnapshotNextContents({
          fileOperations: this.fileOperations,
          patch,
          pending,
          projectPath,
        })
      } catch (error: unknown) {
        console.error('Failed to capture Zookeeper history snapshots.', error)
        invalidateZookeeperSnapshotFiles(pending)
      }
    }

    if (this.disposed) {
      return
    }
    if (!requestIsCurrent()) {
      this.cancel({ exchangeId })
      return
    }

    pending.projectPath = projectPath
    pending.activeFilePath ??= activeFilePath
    pending.activeFileDeleted = pending.activeFileDeleted || activeFileDeleted
    pending.activeFileRequestedCode =
      activeFileRequestedCode ?? pending.activeFileRequestedCode
    pending.currentFilePath = currentFilePath ?? pending.currentFilePath
    pending.currentFileRequestedCode =
      currentFileRequestedCode ?? pending.currentFileRequestedCode
    pending.patch = pending.patch
      ? mergeZookeeperEditPatches(pending.patch, patch)
      : patch
    pending.snapshotFilesBeforeCurrentWrite = undefined

    pending.outstandingWrites = Math.max(0, pending.outstandingWrites - 1)
    this.pendingByExchange.set(exchangeId, pending)
    this.tryFlush(exchangeId)
  }

  handleActorSnapshot(snapshot: ZookeeperManagerSnapshot) {
    if (this.disposed) {
      return
    }
    const isNewMessage = snapshot.context.lastMessageId !== this.lastMessageId
    this.lastMessageId = snapshot.context.lastMessageId

    const exchanges = snapshot.context.conversation?.exchanges ?? []
    const latestResponses = exchanges[exchanges.length - 1]?.responses ?? []
    const latestResponse = latestResponses[latestResponses.length - 1]
    if (latestResponse !== undefined && 'error' in latestResponse) {
      this.finishPending()
      return
    }
    const liveTerminalExchange =
      isNewMessage &&
      (snapshot.context.lastMessageType === 'end_of_stream' ||
        snapshot.context.lastMessageType === 'error')
        ? exchanges.length - 1
        : -1

    for (const [exchangeId, pending] of this.pendingByExchange) {
      const responses = exchanges[exchangeId]?.responses ?? []
      const lastResponse = responses[responses.length - 1]
      if (
        exchangeId !== liveTerminalExchange &&
        (lastResponse === undefined || !isResponseComplete(lastResponse))
      ) {
        continue
      }

      pending.streamEnded = true
      this.pendingByExchange.set(exchangeId, pending)
      this.tryFlush(exchangeId)
    }
  }

  finishPending() {
    if (this.disposed) {
      return
    }

    for (const [exchangeId, pending] of this.pendingByExchange) {
      pending.streamEnded = true
      this.pendingByExchange.set(exchangeId, pending)
      try {
        this.tryFlush(exchangeId)
      } catch (error: unknown) {
        console.error('Failed to finish Zookeeper history.', error)
      }
    }
  }

  reset() {
    if (this.disposed) {
      return
    }

    this.pendingByExchange.clear()
    this.lastMessageId = undefined
    this.releaseHistoryIfIdle()
  }

  dispose() {
    if (this.disposed) {
      return
    }

    this.disposed = true
    this.pendingByExchange.clear()
    this.releaseHistoryIfIdle()
  }

  private captureActiveEditorState(
    pending: PendingZookeeperHistory,
    activeFilePath: string | undefined
  ) {
    if ('recordExchange' in this.target) return
    if ('findEditor' in this.target) {
      if (!activeFilePath || pending.document !== undefined) return
      const editor = this.target.findEditor(activeFilePath)
      pending.document = editor
        ? { editor, before: editor.contents.peek() }
        : null
      return
    }
    if (
      !pending.activeEditorState &&
      activeFilePath &&
      activeFilePath === this.target.path
    ) {
      pending.activeEditorState = this.target.captureEditorHistoryState()
    }
  }

  private releaseHistory?: () => void

  private markRecording() {
    if ('path' in this.target)
      this.releaseHistory ??= this.target.deferFileReload('history')
  }

  private releaseHistoryIfIdle() {
    if (this.pendingByExchange.size !== 0) return
    this.releaseHistory?.()
    this.releaseHistory = undefined
  }

  private tryFlush(exchangeId: number) {
    if (this.disposed) {
      return
    }

    const pending = this.pendingByExchange.get(exchangeId)
    if (!pending?.streamEnded || pending.outstandingWrites > 0) {
      return
    }

    if (!pending.projectPath || !pending.patch?.changed_files?.length) {
      this.pendingByExchange.delete(exchangeId)
      this.releaseHistoryIfIdle()
      return
    }

    this.pendingByExchange.delete(exchangeId)
    try {
      if (!this.isProjectCurrent(pending.projectPath)) return
      if ('recordExchange' in this.target) {
        this.target.recordExchange.commit(
          getReadyZookeeperSnapshotFiles(pending),
          pending.position
        )
        return
      }
      if (!pending.activeFilePath) return
      this.record({
        document: pending.document,
        activeFileDeleted: pending.activeFileDeleted,
        activeFilePath: pending.activeFilePath,
        activeEditorState: pending.activeEditorState,
        activeFileRequestedCode: pending.activeFileRequestedCode,
        currentFilePath: pending.currentFilePath,
        currentFileRequestedCode: pending.currentFileRequestedCode,
        patch: pending.patch,
        projectPath: pending.projectPath,
        snapshotFiles: getReadyZookeeperSnapshotFiles(pending),
      })
    } finally {
      this.releaseHistoryIfIdle()
    }
  }

  private record(pending: ReadyPendingZookeeperHistory) {
    const {
      codeChangeFilePath,
      codeChangeRelativePath,
      codeChangeRequestedCode,
      patchChangesCodeChangeFile,
    } = getZookeeperCodeChangeTarget(pending)

    if ('recordExchange' in this.target) return
    if ('findEditor' in this.target) {
      // A Code-only workspace has no Modeling history owner. Commit the
      // already-applied text once the entire exchange has settled.
      const { document, patch } = pending
      if (
        !document ||
        !codeChangeFilePath ||
        !patchChangesCodeChangeFile ||
        codeChangeRequestedCode === undefined ||
        patch.changed_files?.length !== 1 ||
        patch.changed_files[0].status !== 'modified' ||
        this.target.findEditor(codeChangeFilePath) !== document.editor
      )
        return
      const { editor, before } = document
      const after = editor.contents.peek()
      if (
        isCodeTheSame(before, after) ||
        !isCodeTheSame(after, codeChangeRequestedCode)
      )
        return
      editor.dispatch({
        effects: committedInteractiveEdit.of({ before, after }),
        annotations: isolateHistory.of('full'),
      })
      return
    }

    if (
      codeChangeFilePath &&
      patchChangesCodeChangeFile &&
      codeChangeRequestedCode !== undefined &&
      this.target.path === codeChangeFilePath
    ) {
      // The write publishes its output before completing history. A later
      // edit can arrive while the remaining files or the reply are pending.
      if (!isCodeTheSame(this.target.code, codeChangeRequestedCode)) return
      const codeChangePreviousCode =
        getZookeeperSnapshotPreviousCode(
          pending.snapshotFiles,
          codeChangeRelativePath
        ) ??
        getZookeeperPatchPreviousCode(
          pending.patch,
          codeChangeRelativePath,
          codeChangeRequestedCode
        )
      // A project refresh can reload the active editor before history is
      // recorded. Restore the captured state so this edit joins its undo stack.
      if (
        pending.activeEditorState &&
        pending.activeFilePath === codeChangeFilePath &&
        codeChangePreviousCode !== undefined &&
        isCodeTheSame(
          pending.activeEditorState.doc.toString(),
          codeChangePreviousCode
        )
      ) {
        this.target.restoreEditorHistoryState(pending.activeEditorState)
      }
      this.target.addGlobalHistoryEventWithCodeChange(
        zookeeperEditPatchHistoryEvent({
          projectPath: pending.projectPath,
          patch: pending.patch,
          activeFilePath: pending.activeFilePath,
          snapshotFiles: pending.snapshotFiles,
        }),
        codeChangeRequestedCode,
        codeChangePreviousCode
      )
      return
    }

    this.target.addGlobalHistoryEvent(
      zookeeperEditPatchHistoryEvent({
        projectPath: pending.projectPath,
        patch: pending.patch,
        activeFilePath: pending.activeFilePath,
        snapshotFiles: pending.snapshotFiles,
      })
    )
  }
}

function getZookeeperPatchPreviousCode(
  patch: ZookeeperEditPatch,
  relativePath: string | undefined,
  currentCode: string
): string | undefined {
  if (relativePath === undefined) {
    return
  }

  const changedFile = patch.changed_files?.find(
    (file) => normalizeKCLFileDeletePath(file.path) === relativePath
  )
  if (changedFile === undefined) {
    return
  }

  return getZookeeperChangedFilePreviousCode(changedFile, currentCode)
}

function getZookeeperChangedFilePreviousCode(
  changedFile: ZookeeperEditPatchFile,
  currentCode: string
): string | undefined {
  if (changedFile.status === 'deleted') {
    return changedFile.previous_contents ?? undefined
  }
  if (changedFile.status === 'created') {
    return ''
  }
  if (!changedFile.diff) {
    return
  }

  const parsedPatch = parsePatch(changedFile.diff)[0]
  if (!parsedPatch) {
    return
  }

  const previousCode = applyPatch(currentCode, reversePatch(parsedPatch), {
    fuzzFactor: 0,
  })
  return previousCode === false ? undefined : previousCode
}

function getZookeeperCodeChangeTarget({
  activeFileDeleted,
  activeFilePath,
  activeFileRequestedCode,
  currentFilePath,
  currentFileRequestedCode,
  patch,
  projectPath,
}: ReadyPendingZookeeperHistory) {
  const fallbackFilePath = activeFileDeleted ? undefined : activeFilePath
  const fallbackRequestedCode = activeFileDeleted
    ? undefined
    : activeFileRequestedCode
  const codeChangeFilePath = currentFilePath ?? fallbackFilePath
  const codeChangeRequestedCode =
    currentFileRequestedCode ?? fallbackRequestedCode
  const codeChangeRelativePath = codeChangeFilePath
    ? normalizeKCLFileDeletePath(
        fsZds.relative(projectPath, codeChangeFilePath)
      )
    : undefined
  const patchChangesCodeChangeFile = Boolean(
    codeChangeRelativePath &&
      patch.changed_files?.some(
        (file) =>
          normalizeKCLFileDeletePath(file.path) === codeChangeRelativePath
      )
  )

  return {
    codeChangeFilePath,
    codeChangeRelativePath,
    codeChangeRequestedCode,
    patchChangesCodeChangeFile,
  }
}

function getZookeeperSnapshotPreviousCode(
  snapshotFiles: readonly ZookeeperSnapshotFileReplay[],
  relativePath: string | undefined
) {
  if (relativePath === undefined) {
    return
  }

  const snapshotFile = snapshotFiles.find(
    (file) => normalizeKCLFileDeletePath(file.relativePath) === relativePath
  )
  if (snapshotFile === undefined) {
    return
  }

  return snapshotFile.previousContent ?? ''
}

async function captureZookeeperSnapshotPreviousContents({
  fileOperations,
  kclManager,
  patch,
  pending,
  projectPath,
}: {
  fileOperations: Pick<FileOperationsRegistryService, 'readFile'>
  kclManager: ZookeeperHistoryEditor
  patch: ZookeeperEditPatch
  pending: PendingZookeeperHistory
  projectPath: string
}) {
  for (const changedFile of patch.changed_files ?? []) {
    const snapshotPath = getZookeeperSnapshotPath(projectPath, changedFile.path)
    if (snapshotPath instanceof Error) {
      return Promise.reject(snapshotPath)
    }
    if (pending.snapshotFilesByRelativePath.has(snapshotPath.relativePath)) {
      continue
    }

    const previousContent =
      snapshotPath.absolutePath === kclManager.path
        ? kclManager.code
        : await readZookeeperSnapshotFileIfExists(
            fileOperations,
            snapshotPath.absolutePath
          )
    pending.snapshotFilesByRelativePath.set(snapshotPath.relativePath, {
      ...snapshotPath,
      previousContent,
    })
  }
}

async function captureZookeeperSnapshotNextContents({
  fileOperations,
  patch,
  pending,
  projectPath,
}: {
  fileOperations: Pick<FileOperationsRegistryService, 'readFile'>
  patch: ZookeeperEditPatch
  pending: PendingZookeeperHistory
  projectPath: string
}) {
  for (const changedFile of patch.changed_files ?? []) {
    const snapshotPath = getZookeeperSnapshotPath(projectPath, changedFile.path)
    if (snapshotPath instanceof Error) {
      return Promise.reject(snapshotPath)
    }
    const snapshotFile = pending.snapshotFilesByRelativePath.get(
      snapshotPath.relativePath
    ) ?? {
      ...snapshotPath,
      previousContent: null,
    }

    snapshotFile.nextContent = await readZookeeperSnapshotFileIfExists(
      fileOperations,
      snapshotPath.absolutePath
    )
    pending.snapshotFilesByRelativePath.set(
      snapshotPath.relativePath,
      snapshotFile
    )
  }
}

function getReadyZookeeperSnapshotFiles(
  pending: PendingZookeeperHistory
): ZookeeperSnapshotFileReplay[] {
  if (pending.snapshotCaptureFailed) {
    return []
  }

  const snapshotFiles: ZookeeperSnapshotFileReplay[] = []

  for (const snapshotFile of pending.snapshotFilesByRelativePath.values()) {
    if (snapshotFile.nextContent === undefined) {
      return []
    }

    snapshotFiles.push({
      relativePath: snapshotFile.relativePath,
      absolutePath: snapshotFile.absolutePath,
      previousContent: snapshotFile.previousContent,
      nextContent: snapshotFile.nextContent,
    })
  }

  return snapshotFiles
}

function getZookeeperSnapshotPath(projectPath: string, relativePath: string) {
  const normalizedPath = normalizeZookeeperPatchPath(relativePath)
  const pathSeparator = '/'
  const pathParts = normalizedPath.split(pathSeparator)
  const safePathParts = pathParts.filter(
    (part) => part.length > 0 && part !== '.'
  )

  if (
    pathParts.some((part) => part === '..') ||
    safePathParts.length === 0 ||
    normalizedPath.startsWith('/') ||
    /^[A-Za-z]:/.test(normalizedPath)
  ) {
    return new Error(
      `Cannot record Zookeeper history for unsafe path "${relativePath}".`
    )
  }

  return {
    relativePath: normalizedPath,
    absolutePath: fsZds.join(projectPath, ...safePathParts),
  }
}

async function readZookeeperSnapshotFileIfExists(
  fileOperations: Pick<FileOperationsRegistryService, 'readFile'>,
  path: string
) {
  try {
    return await readTextFile(fileOperations, path)
  } catch (error: unknown) {
    if (error instanceof FileNotFound) {
      return null
    }
    return Promise.reject(error)
  }
}

type PendingZookeeperSnapshotFile = {
  relativePath: string
  absolutePath: string
  previousContent: string | null
  nextContent?: string | null
}

type PendingZookeeperHistory = {
  position?: number
  document?: { editor: Editor; before: string } | null
  activeFileDeleted: boolean
  activeEditorState?: EditorState
  activeFilePath?: string
  activeFileRequestedCode?: string
  currentFilePath?: string
  currentFileRequestedCode?: string
  outstandingWrites: number
  patch?: ZookeeperEditPatch
  projectPath?: string
  snapshotFilesByRelativePath: Map<string, PendingZookeeperSnapshotFile>
  snapshotFilesBeforeCurrentWrite?: Map<string, PendingZookeeperSnapshotFile>
  snapshotCaptureFailed: boolean
  streamEnded: boolean
}

type ReadyPendingZookeeperHistory = {
  document?: PendingZookeeperHistory['document']
  activeFileDeleted: boolean
  activeEditorState?: EditorState
  activeFilePath: string
  activeFileRequestedCode?: string
  currentFilePath?: string
  currentFileRequestedCode?: string
  patch: ZookeeperEditPatch
  projectPath: string
  snapshotFiles: readonly ZookeeperSnapshotFileReplay[]
}

function createPendingZookeeperHistory(): PendingZookeeperHistory {
  return {
    activeFileDeleted: false,
    outstandingWrites: 0,
    snapshotCaptureFailed: false,
    snapshotFilesByRelativePath: new Map(),
    streamEnded: false,
  }
}

function cloneZookeeperSnapshotFiles(
  snapshotFiles: ReadonlyMap<string, PendingZookeeperSnapshotFile>
) {
  return new Map(
    Array.from(snapshotFiles, ([relativePath, snapshotFile]) => [
      relativePath,
      { ...snapshotFile },
    ])
  )
}

function restoreZookeeperSnapshotFilesBeforeCurrentWrite(
  pending: PendingZookeeperHistory
) {
  if (pending.snapshotFilesBeforeCurrentWrite) {
    pending.snapshotFilesByRelativePath = cloneZookeeperSnapshotFiles(
      pending.snapshotFilesBeforeCurrentWrite
    )
  }
}

function invalidateZookeeperSnapshotFiles(pending: PendingZookeeperHistory) {
  pending.snapshotCaptureFailed = true
  pending.snapshotFilesByRelativePath.clear()
  pending.snapshotFilesBeforeCurrentWrite = undefined
}
