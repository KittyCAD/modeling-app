import type { createTabActions } from '@src/lib/workspaces/tabActions'
import { contract, Facet, service } from 'plankton'
import type { WorkspaceCandidate } from '@src/lib/workspaces/matching'
import type {
  createWorkspaceTabs,
  projectWorkspaceHref,
} from '@src/lib/workspaces/tabs'
import type { ComponentType } from 'react'
import type { CustomIconName } from '@src/components/CustomIcon'
import type {
  EditorAreaContribution,
  EditorAreaGroup,
  EditorsService,
} from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
export type AreaProps = {
  layout: { id: string; label: string }
  onClose?: () => void
}
export type ProjectAreaProps = AreaProps & {
  opening: OpenProjectSession
  active?: EditorAreaGroup
  Files: ComponentType<AreaProps & { active: EditorAreaGroup | undefined }>
}
export interface GlobalAreaProps {
  welcome: React.ReactNode
  libraries: React.ReactNode
}
export type AreaContext =
  | ({ scope: 'global' } & GlobalAreaProps)
  | ({ scope: 'project' | 'file'; editors: EditorsService } & Omit<
      ProjectAreaProps,
      keyof AreaProps
    >)
/** File Areas bind once per presentation group. React owns the lifetime of project and global Areas. */
export type AreaContribution =
  | EditorAreaContribution
  | {
      scope: 'project'
      id: string
      label: string
      Component: ComponentType<ProjectAreaProps>
    }
  | {
      scope: 'global'
      id: string
      label: string
      Component: ComponentType<GlobalAreaProps>
    }
export type PaneControl = {
  pane: string
  label: string
  icon: CustomIconName
  command: 'import' | 'archive' | 'export' | 'make'
}
type Navigation = {
  read: (
    url: URL
  ) => { file: string | null; workspace: string | null } | undefined
  publish: typeof projectWorkspaceHref
}
export const {
  workspaceControlsFacet,
  workspaceDefinitionsFacet,
  workspaceAreasFacet,
  workspaceTabsService,
  navigationFacet,
} = contract({
  workspaceControlsFacet: new Facet<PaneControl, readonly PaneControl[]>(
    'workspaces.controls',
    (values) => values
  ),
  workspaceTabsService: service<
    ReturnType<typeof createWorkspaceTabs> & ReturnType<typeof createTabActions>
  >('workspaces.tabs'),
  workspaceDefinitionsFacet: new Facet<
    WorkspaceCandidate,
    readonly WorkspaceCandidate[]
  >('workspaces.definitions', (values) => values),
  workspaceAreasFacet: new Facet<AreaContribution, readonly AreaContribution[]>(
    'workspaces.areas',
    (values) => values
  ),
  navigationFacet: new Facet<Navigation, readonly Navigation[]>(
    'workspaces.navigation',
    (values) => values
  ),
})
