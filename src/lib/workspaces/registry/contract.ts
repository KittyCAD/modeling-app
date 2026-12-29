import type { ProblemFixer } from '@src/lib/editorProblems/registry/contract'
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
import type { ProjectTarget } from '@src/lib/projectSession/address'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
export type OpenWorkspaceFile = (
  path: string,
  destination?: 'newTab' | 'newWindow' | { workspace: string }
) => void

export type ProjectAreaProps = {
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
  | ({ scope: 'project'; editors: EditorsService } & ProjectAreaProps)
/** File Areas bind once per presentation group. React owns the lifetime of project and global Areas. */
export type AreaContribution =
  | EditorAreaContribution
  | {
      scope: 'project'
      zookeeper?: AreaAutomation
      fixer?: ProblemFixer
      id: string
      label: string
      icon: CustomIconName
      Component: ComponentType<ProjectAreaProps>
      /** Rendered when no compatible project or file is bound. */
      Unbound?: ComponentType
    }
  | {
      scope: 'global'
      zookeeper?: AreaAutomation
      id: string
      label: string
      icon: CustomIconName
      Component: ComponentType<GlobalAreaProps>
      badge?: ReadonlySignal<number>
    }
type ProjectDestination = {
  projectOnly?: boolean
  target: ProjectTarget
  workspace: string | null
}
/** Global Areas can present an owned resource without a Project Session. */
export type GlobalResource = {
  kind: string
  /** A malformed address stays selected without exposing it as a fetchable ID. */
  id: string | null
  label: string
  defaultWorkspace: string
  problem?: string
  missingWorkspace?: string
}
export type GlobalNavigation = {
  kind: 'global'
  read: (params: URLSearchParams) => GlobalResource | undefined
  publish: (id: string) => Record<string, string>
}
export type Navigation =
  | GlobalNavigation
  | {
      kind: 'project'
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
