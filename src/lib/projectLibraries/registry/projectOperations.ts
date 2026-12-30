import type { ReadonlySignal } from '@preact/signals-core'
import type { ProjectLibrary } from '@src/lib/projectLibraries'
import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'
import type { ProjectAddress } from '@src/lib/projectSession/address'
export type ProjectLibraryOpenResult = {
  address: ProjectAddress
  defaultFile: string
  localProjectPath?: string
}
export type ProjectRenameOptions = {
  notify?: boolean
}
export interface ProjectCopyTarget {
  library: ProjectLibrary
  sourceLibrary: ProjectLibrary
}
export type PendingProjectAction =
  | 'Opening'
  | 'Renaming'
  | 'Deleting'
  | 'Duplicating'
  | 'Separating'
/** The project-facing subset of Project Libraries used by cards and commands. */
export interface LibraryProjectOperations {
  readonly pendingActions: ReadonlySignal<
    ReadonlyMap<string, PendingProjectAction>
  >
  canOpen: (project: ProjectCatalogEntry) => boolean
  canRename: (project: ProjectCatalogEntry) => boolean
  canDelete: (project: ProjectCatalogEntry) => boolean
  canDuplicateToLibrary: (project: ProjectCatalogEntry) => boolean
  canSeparateProjectCopies: (project: ProjectCatalogEntry) => boolean
  open: (
    project: ProjectCatalogEntry
  ) => Promise<ProjectLibraryOpenResult | undefined>
  rename: (
    project: ProjectCatalogEntry,
    requestedName: string,
    options?: ProjectRenameOptions
  ) => Promise<void>
  delete: (project: ProjectCatalogEntry) => Promise<void>
  getDuplicateToLibraryTargets: (
    project: ProjectCatalogEntry
  ) => readonly ProjectCopyTarget[]
  duplicateToLibrary: (
    project: ProjectCatalogEntry,
    targetLibraryId: string,
    options?: {
      title?: string
    }
  ) => Promise<ProjectLibraryOpenResult | undefined>
  separateProjectCopies: (
    project: ProjectCatalogEntry,
    keepProjectPath?: string
  ) => Promise<void>
}
