import { inputs, observe } from '@src/registry/inputs'
import { contract, Facet } from 'plankton'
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
export type ProjectCatalogSource = 'local' | 'remote'
export type ProjectCatalogStatus =
  | 'local'
  | 'cloud-only'
  | 'syncing'
  | 'synced'
  | 'conflicted'
export type ProjectCatalogThumbnail =
  | {
      type: 'local'
      path: string
    }
  | {
      type: 'remote'
      url: string
    }
export type ProjectCatalogSyncFailure = {
  message: string
  at?: string
  kind?: string
}
export interface ProjectCatalogDuplicateRealization {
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
 * One browsable project supplied by a library provider. The entry can be
 * used before a session opens. Providers retain control of cloud identity,
 * thumbnail subscriptions and access to unmounted settings.
 */
export interface ProjectCatalogEntry {
  id: string
  source: ProjectCatalogSource
  status: ProjectCatalogStatus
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
  kclFileCount?: number
  directoryCount?: number
  readWriteAccess: boolean
  thumbnail?: ProjectCatalogThumbnail
  conflict?: unknown
  syncFailure?: ProjectCatalogSyncFailure
  cloudRelationshipId?: string
  duplicateRealizations?: readonly ProjectCatalogDuplicateRealization[]
  /** Other local folders discovered with this project's project.toml ID. */
  duplicateProjectIdPaths?: readonly string[]
}
export type ProjectCatalogEntryContribution = Omit<
  ProjectCatalogEntry,
  'id' | 'libraryIds'
> & {
  id?: string
  libraryId?: string
  libraryIds?: readonly string[]
}
export type ProjectCatalogEntryContributionGroup =
  | ProjectCatalogEntryContribution
  | readonly ProjectCatalogEntryContribution[]
function contributionStableId(entry: ProjectCatalogEntryContribution) {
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
function contributionLibraryIds(entry: ProjectCatalogEntryContribution) {
  return uniqueStrings([entry.libraryId, ...(entry.libraryIds ?? [])])
}
function entryFromContribution(
  contribution: ProjectCatalogEntryContribution
): ProjectCatalogEntry {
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

/** A cloud project and a local copy remain independently addressable. */
export function combineProjectCatalogEntries(
  contributionGroups: readonly ProjectCatalogEntryContributionGroup[]
) {
  return contributionGroups
    .flatMap((contribution) =>
      isArray(contribution) ? contribution : [contribution]
    )
    .map(entryFromContribution)
}
export const projectCatalogContract = contract({
  settledProjectLibraryIdsFacet: new Facet<
    readonly string[],
    readonly string[]
  >('project-catalog-settled-library-ids', (contributions) =>
    uniqueStrings(contributions.flat())
  ),
  loadingProjectLibraryIdsFacet: new Facet<
    readonly string[],
    readonly string[]
  >('project-catalog-loading-library-ids', (contributions) =>
    uniqueStrings(contributions.flat())
  ),
  projectCatalogEntriesFacet: new Facet<
    ProjectCatalogEntryContributionGroup,
    ProjectCatalogEntry[]
  >('project-catalog-entries', combineProjectCatalogEntries),
})
export const {
  projectCatalogEntriesFacet,
  loadingProjectLibraryIdsFacet,
  settledProjectLibraryIdsFacet,
} = projectCatalogContract
export const observations = inputs({
  projectCatalogEntriesFacet: observe(projectCatalogEntriesFacet),
})
