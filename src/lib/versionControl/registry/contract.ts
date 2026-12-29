import type { ProjectSource } from '@src/lib/projectSession/address'
import type { ProjectBinding } from '@src/lib/workspaces/scope'
import { contract, Facet } from 'plankton'

export interface RevisionPage {
  items: readonly {
    id: string
    label: string
    title: string
    createdAt: string
    current: boolean
  }[]
  /** Providers with branches can label the history on its first page. */
  branchLabel?: string
  nextCursor?: string
  emptyMessage?: string
  emptyLink?: { label: string; href: string }
}

/** A provider can explain why a version cannot be opened to the user. */
export class VersionUnavailableError extends Error {}

export interface ProjectSnapshot {
  path: string
  label: string
  title?: string
  defaultFile?: string
  caseSensitive: boolean
  signal: AbortSignal
  release: () => void
}

/** Each provider owns its cursors and decides how to address a saved revision. */
export interface VersionHistorySource {
  readonly owner?: string
  switchBranch?: () => void
  list(cursor: string | undefined, signal: AbortSignal): Promise<RevisionPage>
  destination(id: string): ProjectBinding
  viewing?: string
}

export interface ProjectVersions {
  open(id: string, signal: AbortSignal): Promise<ProjectSnapshot>
  /** Published snapshots can open without exposing the project's history. */
  history?: VersionHistorySource
}

export interface VersionHistoryContribution {
  id: string
  label: string
  /** Bind by address so a saved link can open before a session exists. */
  bind(project: ProjectSource): ProjectVersions | undefined
}

export const { versionHistorySourcesFacet } = contract({
  versionHistorySourcesFacet: new Facet<
    VersionHistoryContribution,
    readonly VersionHistoryContribution[]
  >('versionControl.sources', (values) => values),
})
