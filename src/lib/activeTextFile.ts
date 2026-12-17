import { incrementMapCounter } from '@src/lib/utils'
import { signal } from '@preact/signals-core'
import toast from 'react-hot-toast'

import {
  EDITOR_SAVE_DEBOUNCE_MS,
  MAX_EDITOR_TEXT_FILE_BYTES,
} from '@src/lib/constants'
import { isPathNotFoundError } from '@src/lib/desktop'
import fsZds from '@src/lib/fs-zds'
import { decodeTextFile } from '@src/lib/textFiles'
import { isErr, reportRejection } from '@src/lib/trap'
import { reportFileOperationError } from '@src/lib/fileSystem/operationErrors'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

/**
 * A non-KCL text file (e.g. Markdown or plain text) opened for editing in the
 * code pane. This lives entirely outside the KCL execution pipeline
 * (`KclManager`) so that opening/editing these files never triggers execution,
 * LSP, or WASM project loading.
 *
 * Note: the live edit buffer is intentionally NOT stored on this signal. Only
 * load state and the initially-loaded text are held here, so keystrokes don't
 * change the signal identity and force the editor to be recreated. The pending
 * write buffer below carries the live text instead.
 */
export type ActiveTextFile = {
  path: string
  name: string
  approvedBytes?: number
} & (
  | {
      text: string
      status: 'ready'
    }
  | {
      text: ''
      status: 'loading'
    }
  | {
      text: ''
      status: 'too-large'
      size: number
    }
  | {
      text: ''
      status: 'error'
      error: string
    }
)

export const activeTextFileSignal = signal<ActiveTextFile | null>(null)

/**
 * Guards the async read in `openActiveTextFile` against races: if a newer open
 * (or a clear) happens while an older read is in flight, the older read's result
 * is discarded.
 */
let latestOpenRequestId = 0

/** Signals document edits without replacing the code editor's opening text. */
export const activeTextFileEdit = signal<{ path: string } | null>(null)

/**
 * The most recent unsaved edit, carrying its own path so a flush always writes
 * to the correct file even if the active file changes before the timer fires.
 */
let pendingWrite: {
  fileOperations: FileOperationsRegistryService
  path: string
  text: string
} | null = null
const outgoingWrites = new Map<
  string,
  { text: string; promise: Promise<void> }
>()
const fileGenerations = new Map<string, number>()
let pendingWriteTimeout: ReturnType<typeof setTimeout> | undefined

export function getActiveTextFileDraft(path: string): string | undefined {
  return pendingWrite?.path === path
    ? pendingWrite.text
    : outgoingWrites.get(path)?.text
}

/** Include debounced and failed writes when deciding whether a remote refresh is safe. */
export function hasPendingActiveTextFileWrite(projectPath: string): boolean {
  const belongs = (path: string) =>
    path.startsWith(`${projectPath}/`) || path.startsWith(`${projectPath}\\`)
  return (
    Boolean(pendingWrite && belongs(pendingWrite.path)) ||
    [...outgoingWrites.keys()].some(belongs)
  )
}

async function performWrite(
  fileOperations: FileOperationsRegistryService,
  path: string,
  text: string
): Promise<void> {
  const generation = fileGenerations.get(path) ?? 0
  const previous = outgoingWrites.get(path)
  const write = { text, promise: Promise.resolve() }
  outgoingWrites.set(path, write)
  write.promise = (async () => {
    await previous?.promise.catch(() => undefined)
    if ((fileGenerations.get(path) ?? 0) !== generation) return
    await fileOperations.writeFile(path, text)
  })()
  try {
    await write.promise
    if (outgoingWrites.get(path) === write) outgoingWrites.delete(path)
  } catch (error) {
    if ((fileGenerations.get(path) ?? 0) !== generation) return
    // The file may have been deleted/moved out from under us (e.g. via the
    // file tree). Don't recreate it or surface a scary error in that case.
    if (isPathNotFoundError(error)) {
      return
    }
    reportFileOperationError({
      error,
      operation: 'save_text_file',
      risk: 'write',
      source: 'ActiveTextFile',
      extra: {
        phase: 'write',
        contentLength: text.length,
      },
    })
    // Surface (but never throw) so a transient auto-save failure can't turn into
    // an unhandled rejection.
    reportRejection(error)
  }
}

/** Replace text buffers when a cloud conflict is resolved in favor of storage. */
export function adoptStorageTextSnapshot(
  root: string,
  files: ReadonlyMap<string, Uint8Array>
) {
  const belongs = (path: string) =>
    path.startsWith(`${root}/`) || path.startsWith(`${root}\\`)
  const active = activeTextFileSignal.peek()
  const paths = new Set([
    ...outgoingWrites.keys(),
    ...(pendingWrite ? [pendingWrite.path] : []),
    ...(active ? [active.path] : []),
  ])
  const discardedEdits = [...paths].some((path) => {
    if (!belongs(path)) return false
    const draft = getActiveTextFileDraft(path)
    if (draft === undefined) return false
    const submitted = new TextEncoder().encode(draft)
    const remote = files.get(path)
    return (
      remote === undefined ||
      submitted.length !== remote.length ||
      submitted.some((byte, index) => byte !== remote[index])
    )
  })
  if (discardedEdits)
    toast.error(
      'This project changed in the cloud. The latest cloud version replaced your unsaved edits.',
      { id: 'cloud-project-conflict' }
    )
  for (const path of paths)
    if (belongs(path)) {
      incrementMapCounter(fileGenerations, path)
      outgoingWrites.delete(path)
    }
  if (pendingWrite && belongs(pendingWrite.path)) {
    clearTimeout(pendingWriteTimeout)
    pendingWriteTimeout = undefined
    pendingWrite = null
  }
  if (!active || !belongs(active.path)) return
  latestOpenRequestId += 1
  const contents = files.get(active.path)
  if (!contents) {
    activeTextFileSignal.value = null
    return
  }
  if (
    contents.byteLength > (active.approvedBytes ?? MAX_EDITOR_TEXT_FILE_BYTES)
  ) {
    return setActiveTextFileTooLarge(
      active.path,
      active.name,
      contents.byteLength
    )
  }
  const text = decodeTextFile(contents)
  if (isErr(text)) {
    setActiveTextFileError(active.path, active.name, text.message)
    return
  }
  activeTextFileSignal.value = {
    ...active,
    status: 'ready',
    text,
  }
}

/**
 * Flush any pending debounced write immediately. Used before switching to a
 * different file (or clearing) so edits typed within the debounce window aren't
 * lost. Writes to the pending write's own path, not the currently-active file.
 */
export async function flushActiveTextFileWrite(): Promise<void> {
  if (pendingWriteTimeout !== undefined) {
    clearTimeout(pendingWriteTimeout)
    pendingWriteTimeout = undefined
  }
  const write = pendingWrite
  pendingWrite = null
  if (write) {
    await performWrite(write.fileOperations, write.path, write.text)
  }
}

/** Wait for the selected source's saves before reading it for import. */
export async function flushActiveTextFileWritesForPath(
  path: string
): Promise<void> {
  while (pendingWrite?.path === path || outgoingWrites.has(path)) {
    if (pendingWrite?.path === path) {
      await flushActiveTextFileWrite()
    } else {
      await outgoingWrites.get(path)?.promise
    }
  }
}

/**
 * Schedule a debounced write of the active text file's latest contents. Called
 * by the editor on every document change. Ignores writes whose path is no
 * longer the active file.
 */
export function scheduleActiveTextFileWrite(
  fileOperations: FileOperationsRegistryService,
  path: string,
  text: string
): void {
  // `peek()` avoids creating a signal subscription from a non-reactive context.
  const activeFile = activeTextFileSignal.peek()
  if (activeFile?.path !== path || activeFile.status !== 'ready') {
    return
  }
  activeTextFileEdit.value = { path }
  pendingWrite = { fileOperations, path, text }
  if (pendingWriteTimeout !== undefined) {
    clearTimeout(pendingWriteTimeout)
  }
  pendingWriteTimeout = setTimeout(() => {
    pendingWriteTimeout = undefined
    const write = pendingWrite
    pendingWrite = null
    if (write) {
      void performWrite(write.fileOperations, write.path, write.text)
    }
  }, EDITOR_SAVE_DEBOUNCE_MS)
}

/** Clear the active text file, persisting any pending edits first. */
export function clearActiveTextFile(): void {
  // Fire-and-forget so this stays synchronous for React cleanup callers.
  void flushActiveTextFileWrite()
  latestOpenRequestId += 1
  activeTextFileSignal.value = null
}

/**
 * Open a text file for editing in the code pane. Persists any pending edits to
 * the previously-open file first, then reads the requested file from disk.
 */
export async function openActiveTextFile(
  fileOperations: FileOperationsRegistryService,
  path: string,
  options?: { approvedBytes: number }
): Promise<void> {
  const requestId = ++latestOpenRequestId
  // The outgoing write owns its path and buffer; display the next file immediately.
  void flushActiveTextFileWrite()
  if (requestId !== latestOpenRequestId) return

  const name = fsZds.basename(path)
  const active = activeTextFileSignal.peek()
  const approvedBytes =
    options?.approvedBytes ??
    (active?.path === path ? active.approvedBytes : undefined)
  const maxBytes = approvedBytes ?? MAX_EDITOR_TEXT_FILE_BYTES
  const selection = {
    path,
    name,
    ...(approvedBytes !== undefined && { approvedBytes }),
  }

  activeTextFileSignal.value = {
    ...selection,
    text: '',
    status: 'loading',
  }

  try {
    const stat = await fileOperations.stat(path)
    if (requestId !== latestOpenRequestId) return
    if (stat.size > maxBytes) {
      return setActiveTextFileTooLarge(path, name, stat.size)
    }

    const outgoing = outgoingWrites.get(path)
    const bytes = await fileOperations.readFile(path)
    if (requestId !== latestOpenRequestId) {
      return
    }
    // Recheck the snapshot in case the file grew after stat.
    if (bytes.byteLength > maxBytes) {
      return setActiveTextFileTooLarge(path, name, bytes.byteLength)
    }

    const text = decodeTextFile(bytes)
    if (isErr(text)) {
      return setActiveTextFileError(path, name, text.message)
    }
    activeTextFileSignal.value = {
      ...selection,
      text: outgoingWrites.get(path)?.text ?? outgoing?.text ?? text,
      status: 'ready',
    }
  } catch (error) {
    if (requestId !== latestOpenRequestId) {
      return
    }
    setActiveTextFileError(
      path,
      name,
      error instanceof Error ? error.message : String(error)
    )
  }
}

function setActiveTextFileTooLarge(
  path: string,
  name: string,
  size: number
): void {
  activeTextFileSignal.value = {
    path,
    name,
    text: '',
    status: 'too-large',
    size,
  }
}

function setActiveTextFileError(
  path: string,
  name: string,
  error: string
): void {
  activeTextFileSignal.value = {
    path,
    name,
    text: '',
    status: 'error',
    error,
  }
}
