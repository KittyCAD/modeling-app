import type { ProjectAddress } from '@src/lib/projectSession/address'
import { inputs, observeService } from '@src/registry/inputs'
import type { ReadonlySignal } from '@preact/signals-core'
import { service } from 'plankton'
import type { ProjectLibrary } from '@src/lib/projectLibraries'
import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'
export type HomeProjectOpenResult = {
  address: ProjectAddress
  defaultFile: string
  localProjectPath?: string
}
export type HomeProjectRenameOptions = {
  notify?: boolean
}
export interface HomeProjectDuplicateToLibraryTarget {
  library: ProjectLibrary
  sourceLibrary: ProjectLibrary
}
export type HomeProjectAction =
  | 'Opening'
  | 'Renaming'
  | 'Deleting'
  | 'Duplicating'
  | 'Separating'
export interface HomeProjectActionsService {
  readonly pendingActions: ReadonlySignal<
    ReadonlyMap<string, HomeProjectAction>
  >
  /** Keep a remote thumbnail current only while its card is in view. */
  watchRemoteThumbnail: (remoteProjectId: string) => (() => void) | undefined
  canOpen: (project: ProjectCatalogEntry) => boolean
  canDuplicate: (project: ProjectCatalogEntry) => boolean
  canRename: (project: ProjectCatalogEntry) => boolean
  canDelete: (project: ProjectCatalogEntry) => boolean
  canDuplicateToLibrary: (project: ProjectCatalogEntry) => boolean
  canReviewDuplicateRealizations: (project: ProjectCatalogEntry) => boolean
  canSeparateProjectCopies: (project: ProjectCatalogEntry) => boolean
  open: (
    project: ProjectCatalogEntry
  ) => Promise<HomeProjectOpenResult | undefined>
  duplicate: (project: ProjectCatalogEntry) => Promise<void>
  rename: (
    project: ProjectCatalogEntry,
    requestedName: string,
    options?: HomeProjectRenameOptions
  ) => Promise<void>
  delete: (project: ProjectCatalogEntry) => Promise<void>
  getDuplicateToLibraryTargets: (
    project: ProjectCatalogEntry
  ) => readonly HomeProjectDuplicateToLibraryTarget[]
  duplicateToLibrary: (
    project: ProjectCatalogEntry,
    targetLibraryId: string,
    options?: {
      title?: string
    }
  ) => Promise<HomeProjectOpenResult | undefined>
  deleteDuplicateRealizations: (
    project: ProjectCatalogEntry,
    duplicateProjectPaths: readonly string[]
  ) => Promise<void>
  separateProjectCopies: (
    project: ProjectCatalogEntry,
    keepProjectPath?: string
  ) => Promise<void>
}
export const homeProjectActionsService = service<HomeProjectActionsService>(
  'home-project-actions'
)
export const observations = inputs({
  homeProjectActionsService: observeService(homeProjectActionsService),
})
