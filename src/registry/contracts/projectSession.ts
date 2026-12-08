import { inputs, observeService } from '@src/registry/inputs'
import type { ReadonlySignal, Signal } from '@preact/signals-core'
import type { Project } from '@src/lib/project'
import type { ZDSProject } from '@src/lib/projectSession'
import type {
  ProjectDeletion,
  ProjectStorage,
} from '@src/lib/projectSession/storage'
import type { TextFileIO } from '@src/lib/projectSession/textFileIO'
import { contract, service } from 'plankton'
export interface ExecutingEditorUpdateOptions {
  shouldExecute?: boolean
  shouldResetCamera?: boolean
  shouldWriteToDisk?: boolean
  shouldAddToHistory?: boolean
  shouldClearHistory?: boolean
}

/** Narrow execution and status capabilities of the session's current editor. */
export interface ExecutingEditor {
  readonly code: ReadonlySignal<string>
  readonly hasEditsSinceLastExecution: ReadonlySignal<boolean>
  readonly hasPendingOnlineExecution?: ReadonlySignal<boolean>
  readonly isExecuting: ReadonlySignal<boolean>
  /** Null before the first execution; retains the final duration afterward. */
  readonly executionElapsedMs: ReadonlySignal<number | null>
  readonly selectionStatusLabel: ReadonlySignal<string>
  readonly showExperimentalFeaturesStatusBarItem: ReadonlySignal<boolean>
  getPendingCommandCount(): number
  executeCode(code?: string): Promise<void>
  updateCode(code: string, options?: ExecutingEditorUpdateOptions): void
}

/**
 * Owns the currently opened project session.
 *
 * This is the registry replacement target for `App.project`,
 * `App.projectSignal`, and the selected project-library id. The legacy App
 * fields delegate to this service while call sites are migrated.
 */
export interface ProjectSessionService {
  storageFor: (path: string) => ProjectStorage
  /** Retry persistence and reconcile saved contents only with the owning editor. */
  retrySave: () => Promise<Error | undefined>
  /** Flush edits and capture backing-owned undo history before deleting an entry. */
  deleteEntry: (path: string) => Promise<ProjectDeletion | Error | undefined>
  /** Adopt an authoritative storage snapshot without applying it to a replacement session. */
  applyStorageSnapshot: (
    root: string,
    files: readonly {
      relativePath: string
      data: Uint8Array
    }[]
  ) => Promise<void> | undefined
  /** Keep derived thumbnail persistence behind continued editor activity. */
  editorChanged: (path: string) => void
  /** Stage cloud thumbnails for the next save; write directory thumbnails immediately. */
  writeThumbnail: (projectPath: string, bytes: Uint8Array) => Promise<void>
  /** Reload the captured project's tree; stale results never replace another session. */
  refreshProject: () => Promise<Project | undefined>
  /** Navigate through the router and resolve when its loader completes. */
  openFile: (
    path: string,
    options?: {
      projectPath?: string
      subRoute?: string
      clearProjectId?: boolean
    }
  ) => Promise<void>
  /** Flush an affected editor, rename on storage, then update its owned path. */
  rename: (source: string, destination: string) => Promise<void>
  readonly textFileIO: TextFileIO
  /** The current editor capability; absent when the session has no executing editor. */
  readonly executingEditor: ReadonlySignal<ExecutingEditor | undefined>
  readonly project: Signal<ZDSProject | undefined>
  readonly currentProjectLibraryId: Signal<string | undefined>
  getProject: () => ZDSProject | undefined
  setProject: (project: ZDSProject | undefined) => void
  clearProject: () => void
  getCurrentProjectLibraryId: () => string | undefined
  setCurrentProjectLibraryId: (libraryId: string | undefined) => void
}
export const projectSessionContract = contract({
  projectSession: service<ProjectSessionService>('project-session'),
})
export const { projectSession } = projectSessionContract

export const observations = inputs({
  projectSession: observeService(projectSession),
})
