import type { WorkspaceCandidate } from '@src/lib/workspaces/matching'
import { Facet } from 'plankton'
import type { CustomIconName } from '@src/components/CustomIcon'
import type { ComponentType } from 'react'
import type {
  EditorAreaContribution,
  EditorAreaGroup,
  EditorsService,
} from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
export type ProjectAreaProps = {
  opening: OpenProjectSession
  active?: EditorAreaGroup
  Files: ComponentType<{ active: EditorAreaGroup | undefined }>
}
export interface GlobalAreaProps {
  welcome: React.ReactNode
  libraries: React.ReactNode
}
export interface AreaRailProps {
  open: boolean
  setOpen: (open: boolean) => void
}

/** A rail stays mounted while its Area is collapsed. */
export interface AreaRail {
  areaId: string
  Component: ComponentType<AreaRailProps>
}
export const workspaceRailsFacet = new Facet<AreaRail, readonly AreaRail[]>(
  'workspaces.rails',
  (values) => values
)

export type AreaContext =
  | ({ scope: 'global' } & GlobalAreaProps)
  | ({ scope: 'project' | 'file'; editors: EditorsService } & ProjectAreaProps)
/** File Areas bind once per presentation group. React owns the lifetime of project and global Areas. */
export type AreaContribution =
  | EditorAreaContribution
  | {
      scope: 'project'
      id: string
      label: string
      icon: CustomIconName
      Component: ComponentType<ProjectAreaProps>
    }
  | {
      scope: 'global'
      id: string
      label: string
      icon: CustomIconName
      Component: ComponentType<GlobalAreaProps>
    }

export const workspaceAreasFacet = new Facet<
  AreaContribution,
  readonly AreaContribution[]
>('workspaces.areas', (values) => values)

/** Definitions describe available presets. Each Tab owns its live arrangement. */
export const workspaceDefinitionsFacet = new Facet<
  WorkspaceCandidate | readonly WorkspaceCandidate[],
  readonly WorkspaceCandidate[]
>('workspaces.definitions', (values) => values.flat())
