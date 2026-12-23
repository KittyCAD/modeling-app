import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { TabBinding } from '@src/lib/workspaces/scope'
import { contract, Facet } from 'plankton'

export interface RevisionPage {
  items: readonly {
    id: string
    label: string
    title: string
    createdAt: string
    current: boolean
  }[]
  nextCursor?: string
}

/** Each provider owns its cursors and decides how to address a saved revision. */
export interface VersionHistorySource {
  readonly owner?: string
  list(cursor: string | undefined, signal: AbortSignal): Promise<RevisionPage>
  destination(id: string): Exclude<TabBinding, { scope: 'global' }>
  viewing?: string
}

export interface VersionHistoryContribution {
  id: string
  label: string
  bind(opening: OpenProjectSession): VersionHistorySource | undefined
}

export const { versionHistorySourcesFacet } = contract({
  versionHistorySourcesFacet: new Facet<
    VersionHistoryContribution,
    readonly VersionHistoryContribution[]
  >('versionControl.sources', (values) => values),
})
