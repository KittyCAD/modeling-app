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
export type ProjectAreaProps = {
  sceneLifetime?: AbortSignal
  opening: OpenProjectSession
  openFile?: (path: string, newTab?: boolean) => void
  active?: EditorAreaGroup
}
export interface GlobalAreaProps {
  children?: ReactNode
  placement?: { id: string; arrangement: Pick<Arrangement, 'get'> }
}
export type AreaContext =
  | { scope: 'global'; content?: ReadonlyMap<string, ReactNode> }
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
export type ProjectDestination = {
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
    ReturnType<typeof createWorkspaceTabs> & ReturnType<typeof createTabActions>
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
// Third-party presets can register before the application enables the renderer.
export const workspaceShellFacet = new Facet(
  'workspaces.shell',
  (items: readonly boolean[]) => items.includes(true)
)
