import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { ProjectBinding } from '@src/lib/workspaces/scope'
import { contract, Facet } from 'plankton'
import type { ComponentType } from 'react'

export interface Revision {
  id: string
  label: string
  title: string
  createdAt: string
  current: boolean
  parent?: string
  ancestry?: 'root' | 'recorded' | 'legacy_unknown'
  preview?: 'ready' | 'pending' | 'failed' | 'not_applicable'
}
export interface RevisionPage {
  items: readonly Revision[]
  nextCursor?: string
}
export interface RevisionFile {
  id: string
  path: string
  bytes: number
  hash?: string
}
export interface Snapshot {
  id: string
  description?: string
  entrypoint?: string
  files: readonly RevisionFile[]
}

export type SaveRequest = {
  kind: 'checkpoint' | 'workspace'
  revision: string
  title: string
  description: string
  requestId: string
  target: string
}
/** The provider stopped this attempt before sending any write. Its message
 * must be suitable for the user and contain no response payloads. */
export class SaveBlocked extends Error {}

export type Saved =
  | { kind: 'checkpoint'; id: string; current: string }
  | { kind: 'workspace'; id: string }
export type Access = {
  checkpoint: boolean
  workspace: boolean
  location: string
  target: string
}
export interface RevisionTools {
  inspect: (id: string, signal: AbortSignal) => Promise<Snapshot>
  preview: (id: string, signal: AbortSignal) => Promise<Blob | undefined>
  contents: (
    id: string,
    file: RevisionFile,
    signal: AbortSignal
  ) => Promise<Uint8Array>
  archive: (id: string, signal: AbortSignal) => Promise<Blob>
  access: (signal: AbortSignal) => Promise<Access>
  save: (action: SaveRequest, signal: AbortSignal) => Promise<Saved>
  workspace: (id?: string) => ProjectBinding
}

/** Each provider owns its cursors and decides how to address a saved revision. */
export interface VersionHistorySource {
  readonly owner?: string
  readonly projectId?: string
  list(cursor: string | undefined, signal: AbortSignal): Promise<RevisionPage>
  destination(id: string): ProjectBinding
  viewing?: string
  tools?: RevisionTools
}
export type ProjectSummary = { id: string; title: string; updated?: string }
export type HistoryCatalog = {
  owner?: string
  projects: (signal: AbortSignal) => Promise<readonly ProjectSummary[]>
  byId: (id: string) => VersionHistorySource
}
export interface VersionHistoryContribution {
  id: string
  label: string
  bind(opening: OpenProjectSession): VersionHistorySource | undefined
  catalog?: () => HistoryCatalog
}
export type BoundSource = {
  provider: VersionHistoryContribution
  source: VersionHistorySource
}
export type HistorySurface =
  | { sources: readonly BoundSource[] }
  | { providers: readonly VersionHistoryContribution[] }

export const { versionHistorySourcesFacet, historyViewFacet } = contract({
  versionHistorySourcesFacet: new Facet<
    VersionHistoryContribution,
    readonly VersionHistoryContribution[]
  >('versionControl.sources', (values) => values),
  historyViewFacet: new Facet<
    ComponentType<HistorySurface>,
    ComponentType<HistorySurface> | undefined
  >('versionControl.explorer', (values) => values[0]),
})
