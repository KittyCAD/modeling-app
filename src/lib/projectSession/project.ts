import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { ExecutingEditor } from '@src/registry/contracts/projectSession'
import { type ReadonlySignal, type Signal } from '@preact/signals-core'
import type { ModelingEditor } from '@src/lib/kcl/modeling/document'
import type { FileEntry, Project } from '@src/lib/project'

/** Read contract for remaining legacy project observers. Only Plankton opens projects. */
export interface ZDSProject {
  readonly projectIORefSignal: Signal<Project>
  readonly files: Array<{ path: string }>
  readonly path: string
  readonly name: string
  readonly editors: Map<Signal<string>, ProjectBuffer>
  readonly executingEditor: ReadonlySignal<ProjectExecution | null | undefined>
  readonly executingFileEntry: ReadonlySignal<FileEntry>
  readonly executingPath: string | null
  readonly executingPathSignal: ReadonlySignal<Signal<string> | null>
  reloadFilesFromStorage(current: () => boolean): Promise<void>
  prepareForSketchInsertion(): Promise<void>
  close(): void
}

interface ProjectBuffer {
  readonly codeSignal: ReadonlySignal<string>
  path: string
  readonly writingPromise: ReadonlySignal<Promise<unknown> | null>
  hasUnsavedLocalChanges(): boolean
  getPendingFileCode(path: string): string | undefined
  flushWriteToFile(options?: {
    suppressConflictToast?: boolean
  }): Promise<boolean>
  synchronizeCurrentEditorAfterDirectGlobalReplay(edit: {
    filePath: string
    nextContent: string
    shouldSyncRust: boolean
  }): void
}
interface ProjectExecution
  extends Omit<ModelingEditor, 'path'>,
    Pick<ProjectBuffer, 'path' | 'flushWriteToFile'>,
    Pick<EventTarget, 'dispatchEvent'> {
  readonly execution: ExecutingEditor
  readonly wasmInstancePromise: Promise<ModuleType>
  readonly modelLoadSettled?: Promise<unknown>
  adoptStorageSnapshot(root: string, contents: string | undefined): void
  stopExecutionForProjectSwitch(): Promise<void>
}
