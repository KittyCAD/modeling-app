import type { AreaAutomation } from '@src/lib/workspaces/areaAutomation'
import type { ReadonlySignal } from '@preact/signals-core'
import type { CustomIconName } from '@src/components/CustomIcon'
import type { createTabActions } from '@src/lib/workspaces/tabActions'
import { contract, Facet, service } from 'plankton'
import type { Arrangement, AreaConfig } from '@src/lib/workspaces/layout'
import type { WorkspaceCandidate } from '@src/lib/workspaces/matching'
import type {
  createWorkspaceTabs,
  projectWorkspaceHref,
} from '@src/lib/workspaces/tabs'
import type { ComponentType } from 'react'
import type {
  EditorAreaContribution,
  EditorAreaGroup,
  EditorsService,
} from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
export type OpenWorkspaceFile = (
  path: string,
  destination?: 'newTab' | 'newWindow'
) => void

export type AreaActions = { closeArea?: () => void }
export type ProjectAreaProps = AreaActions & {
  sceneLifetime?: AbortSignal
  opening: OpenProjectSession
  openFile?: OpenWorkspaceFile
  active?: EditorAreaGroup
}
export interface GlobalAreaProps {
  config?: AreaConfig
  placement?: { id: string; arrangement: Pick<Arrangement, 'get'> }
}
export type AreaContext =
  | { scope: 'global' }
  | ({ scope: 'project' | 'file'; editors: EditorsService } & ProjectAreaProps)
export type AreaPlacementHints = {
  /** Prefer this sibling when opening a missing Area. */
  openBelow?: string
  /** Temporarily hide this peer when navigation explicitly reveals this Area. */
  hideOnReveal?: string
}

/** File Areas bind once per presentation group. React owns the lifetime of project and global Areas. */
export type AreaContribution =
  | EditorAreaContribution
  | (AreaPlacementHints & {
      scope: 'project'
      zookeeper?: AreaAutomation
      id: string
      label: string
      icon: CustomIconName
      Component: ComponentType<ProjectAreaProps>
      /** Rendered when no compatible project or file is bound. */
      Unbound?: ComponentType<AreaActions>
    })
  | {
      scope: 'global'
      zookeeper?: AreaAutomation
      id: string
      label: string
      icon: CustomIconName
      Component: ComponentType<GlobalAreaProps>
      badge?: ReadonlySignal<number>
    }
export type ProjectDestination = {
  projectOnly?: boolean
  file: string | null
  workspace: string | null
}
type Navigation = {
  read: (url: URL) => ProjectDestination | undefined
  publish: typeof projectWorkspaceHref
}
export const {
  workspaceDefinitionsFacet,
  workspaceAreasFacet,
  workspaceTabsService,
  navigationFacet,
} = contract({
  workspaceTabsService: service<
    ReturnType<typeof createWorkspaceTabs> &
      ReturnType<typeof createTabActions> & {
        projectProblem?: ReadonlySignal<string | undefined>
      }
  >('workspaces.tabs'),
  workspaceDefinitionsFacet: new Facet<
    WorkspaceCandidate | readonly WorkspaceCandidate[],
    readonly WorkspaceCandidate[]
  >('workspaces.definitions', (values) => values.flat()),
  workspaceAreasFacet: new Facet<AreaContribution, readonly AreaContribution[]>(
    'workspaces.areas',
    (values) => values
  ),
  navigationFacet: new Facet<Navigation, readonly Navigation[]>(
    'workspaces.navigation',
    (values) => values
  ),
})
