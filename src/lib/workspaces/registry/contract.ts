import type { AreaAutomation } from '@src/lib/workspaces/areaAutomation'
import type { ReadonlySignal } from '@preact/signals-core'
import type { CustomIconName } from '@src/components/CustomIcon'
import type { createTabActions } from '@src/lib/workspaces/tabActions'
import { contract, Facet, service } from 'plankton'
import type { Arrangement } from '@src/lib/workspaces/layout'
import type { WorkspaceCandidate } from '@src/lib/workspaces/matching'
import type {
  createWorkspaceTabs,
  projectWorkspaceHref,
} from '@src/lib/workspaces/tabs'
import type { ComponentType, ReactNode } from 'react'
import type {
  EditorAreaContribution,
  EditorAreaGroup,
  EditorsService,
} from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { NavigationDecision } from '@src/registry/contracts/router'
export type ProjectAreaProps = {
  sceneLifetime?: AbortSignal
  opening: OpenProjectSession
  openFile?: (path: string, newTab?: boolean) => void
  active?: EditorAreaGroup
}
export interface GlobalAreaProps {
  children?: ReactNode
  placement?: { id: string; arrangement: Pick<Arrangement, 'get'> }
  welcome?: ReactNode
  libraries?: ReactNode
}
export type AreaContext =
  | ({
      scope: 'global'
      content?: ReadonlyMap<string, ReactNode>
    } & Partial<GlobalAreaProps>)
  | ({ scope: 'project' | 'file'; editors: EditorsService } & ProjectAreaProps)
/** File Areas bind once per presentation group. React owns the lifetime of project and global Areas. */
export type AreaContribution =
  | EditorAreaContribution
  | {
      scope: 'project'
      zookeeper?: AreaAutomation
      id: string
      label: string
      icon: CustomIconName
      Component: ComponentType<ProjectAreaProps>
    }
  | {
      scope: 'global'
      /** Keep workspace-specific starters out of unrelated area pickers. */
      availableIn?: (workspaceId: string) => boolean
      zookeeper?: AreaAutomation
      /** Offer this Area only when its project or file counterpart is unavailable. */
      fallbackFor?: string
      id: string
      label: string
      icon: CustomIconName
      Component: ComponentType<GlobalAreaProps>
      empty?: ReadonlySignal<boolean>
      badge?: ReadonlySignal<number>
    }
export type ProjectDestination = {
  file: string | null
  workspace: string | null
}
type Navigation = {
  read: (url: URL) => ProjectDestination | undefined
  publish: typeof projectWorkspaceHref
}
export type ProjectSwitchGuardService = {
  beforeSwitch: (from: string, to: string) => NavigationDecision | undefined
}

export const {
  projectSwitchGuardService,
  workspaceDefinitionsFacet,
  workspaceAreasFacet,
  workspaceTabsService,
  navigationFacet,
} = contract({
  projectSwitchGuardService: service<ProjectSwitchGuardService>(
    'workspaces.projectSwitchGuard'
  ),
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
