import type { ProjectAddress } from '@src/lib/projectSession/address'
import { inputs, observeService, observe } from '@src/registry/inputs'
import type { ReadonlySignal } from '@preact/signals-core'
import { contract, service, Facet } from 'plankton'
import type { ProjectLibrary } from '@src/lib/projectLibraries'
import { uniqueStrings } from '@src/lib/stringUtils'
import { isArray } from '@src/lib/utils'
type CloudProjectDuplicateRisk =
  | 'exact'
  | 'divergent'
  | 'pending'
  | 'conflicted'
  | 'unreadable'
  | 'tombstoned'
  | 'sync-excluded'
  | 'no-sync-base'
  | 'unknown'
export type HomeProjectSource = 'local' | 'remote'
export type HomeProjectStatus =
  | 'local'
  | 'cloud-only'
  | 'syncing'
  | 'synced'
  | 'conflicted'
export type HomeProjectThumbnail =
  | {
      type: 'local'
      path: string
    }
  | {
      type: 'remote'
      url: string
    }
export type HomeProjectSyncFailure = {
  message: string
  at?: string
  kind?: string
}
export interface HomeProjectDuplicateRealization {
  remoteProjectId: string
  canonicalProjectPath?: string
  localProjectPath: string
  localProjectName?: string
  title?: string
  libraryIds: readonly string[]
  libraryTitles: readonly string[]
  duplicateRisk: CloudProjectDuplicateRisk
  autoCleanupEligible: boolean
}

/**
 * Home project view model: UI-ready card data derived from project-library
 * realizations and cloudSync relationships. Home entries are presentation
 * models only; Home must not infer cloud identity, merge providers by cloud ID,
 * or manufacture a combined local/remote source.
 */
export interface HomeProjectEntry {
  id: string
  source: HomeProjectSource
  status: HomeProjectStatus
  libraryIds?: readonly string[]
  name: string
  title?: string
  /** Storage address supplied by the provider, including projects not yet opened. */
  projectPath?: string
  /** Read provider-owned metadata even when project files are not mounted. */
  readProjectSettings?: () => Promise<{ contents: string; revision?: string }>
  /** Immutable content revision for matching saved settings. Absent for mutable working copies. */
  projectSettingsRevision?: string
  /** Settings file in the mounted project, when it differs from project.toml. */
  projectSettingsPath?: string
  /** Watch a provider's thumbnail while the card is visible. */
  watchThumbnail?: () => () => void
  changeLibrary?: () => void
  localProjectPath?: string
  localProjectName?: string
  remoteProjectId?: string
  /**
   * Delete confirmation wording is derived from explicit action semantics rather
   * than from library identity. A local cloud relationship may either delete only
   * its local realization or delete the backing remote project as well.
   */
  deleteRemoteOnDelete?: boolean
  modified?: number
  defaultFile?: string
  defaultWorkspace?: string
  kclFileCount?: number
  directoryCount?: number
  readWriteAccess: boolean
  thumbnail?: HomeProjectThumbnail
  conflict?: unknown
  syncFailure?: HomeProjectSyncFailure
  cloudRelationshipId?: string
  duplicateRealizations?: readonly HomeProjectDuplicateRealization[]
  /** Other local folders discovered with this project's project.toml ID. */
  duplicateProjectIdPaths?: readonly string[]
}
export type HomeProjectEntryContribution = Omit<
  HomeProjectEntry,
  'id' | 'libraryIds'
> & {
  id?: string
  libraryId?: string
  libraryIds?: readonly string[]
}
export type HomeProjectEntryContributionGroup =
  | HomeProjectEntryContribution
  | readonly HomeProjectEntryContribution[]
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
  canOpen: (project: HomeProjectEntry) => boolean
  canDuplicate: (project: HomeProjectEntry) => boolean
  canRename: (project: HomeProjectEntry) => boolean
  canDelete: (project: HomeProjectEntry) => boolean
  canDuplicateToLibrary: (project: HomeProjectEntry) => boolean
  canReviewDuplicateRealizations: (project: HomeProjectEntry) => boolean
  canSeparateProjectCopies: (project: HomeProjectEntry) => boolean
  open: (
    project: HomeProjectEntry
  ) => Promise<HomeProjectOpenResult | undefined>
  duplicate: (project: HomeProjectEntry) => Promise<void>
  rename: (
    project: HomeProjectEntry,
    requestedName: string,
    options?: HomeProjectRenameOptions
  ) => Promise<void>
  delete: (project: HomeProjectEntry) => Promise<void>
  getDuplicateToLibraryTargets: (
    project: HomeProjectEntry
  ) => readonly HomeProjectDuplicateToLibraryTarget[]
  duplicateToLibrary: (
    project: HomeProjectEntry,
    targetLibraryId: string,
    options?: {
      title?: string
    }
  ) => Promise<HomeProjectOpenResult | undefined>
  deleteDuplicateRealizations: (
    project: HomeProjectEntry,
    duplicateProjectPaths: readonly string[]
  ) => Promise<void>
  separateProjectCopies: (
    project: HomeProjectEntry,
    keepProjectPath?: string
  ) => Promise<void>
}
function contributionStableId(entry: HomeProjectEntryContribution) {
  if (entry.source === 'remote' && entry.remoteProjectId) {
    return `remote:${entry.remoteProjectId}`
  }
  if (entry.localProjectPath) {
    return `local:${entry.localProjectPath}`
  }
  if (entry.remoteProjectId) {
    return `remote:${entry.remoteProjectId}`
  }
  return `${entry.source}:${entry.id ?? entry.name}`
}
function contributionLibraryIds(entry: HomeProjectEntryContribution) {
  return uniqueStrings([entry.libraryId, ...(entry.libraryIds ?? [])])
}
function entryFromContribution(
  contribution: HomeProjectEntryContribution
): HomeProjectEntry {
  const {
    libraryId: _libraryId,
    libraryIds: _libraryIds,
    ...entry
  } = contribution
  return {
    ...entry,
    id: contribution.id ?? contributionStableId(contribution),
    libraryIds: contributionLibraryIds(contribution),
  }
}

/**
 * Home entry contributions are flattened only. Identity resolution lives in
 * cloudSync relationships, and local realization path membership lives in
 * projectLibraries.
 */
export function combineHomeProjectEntryContributions(
  contributionGroups: readonly HomeProjectEntryContributionGroup[]
) {
  return contributionGroups
    .flatMap((contribution) =>
      isArray(contribution) ? contribution : [contribution]
    )
    .map(entryFromContribution)
}
export const homeProjectsContract = contract({
  homeProjectActionsService: service<HomeProjectActionsService>(
    'home-project-actions'
  ),
  homeProjectSettledLibraryIdsFacet: new Facet<
    readonly string[],
    readonly string[]
  >('home-project-settled-library-ids', (contributions) =>
    uniqueStrings(contributions.flat())
  ),
  homeProjectLoadingLibraryIdsFacet: new Facet<
    readonly string[],
    readonly string[]
  >('home-project-loading-library-ids', (contributions) =>
    uniqueStrings(contributions.flat())
  ),
  homeProjectEntriesFacet: new Facet<
    HomeProjectEntryContributionGroup,
    HomeProjectEntry[]
  >('home-project-entries', combineHomeProjectEntryContributions),
})
export const {
  homeProjectActionsService,
  homeProjectEntriesFacet,
  homeProjectLoadingLibraryIdsFacet,
  homeProjectSettledLibraryIdsFacet,
} = homeProjectsContract

export const observations = inputs({
  homeProjectEntriesFacet: observe(homeProjectEntriesFacet),
  homeProjectActionsService: observeService(homeProjectActionsService),
})
