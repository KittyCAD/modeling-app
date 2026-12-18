import type { CustomIconName } from '@src/components/CustomIcon'
import type {
  EditorAreaContribution,
  EditorAreaGroup,
  EditorsService,
} from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { WorkspaceCandidate } from '@src/lib/workspaces/matching'
import type { createTabActions } from '@src/lib/workspaces/tabActions'
import type { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import { Facet, service } from 'plankton'
import type { ComponentType } from 'react'
export type ProjectAreaProps = {
  opening: OpenProjectSession
  active?: EditorAreaGroup
}
export type AreaContext =
  | { scope: 'global' }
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
      Component: ComponentType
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

export const workspaceTabsService = service<
  ReturnType<typeof createWorkspaceTabs> & ReturnType<typeof createTabActions>
>('workspaces.tabs')
// Third-party presets can register before the application enables the renderer.
export const workspaceShellFacet = new Facet(
  'workspaces.shell',
  (items: readonly boolean[]) => items.includes(true)
)
