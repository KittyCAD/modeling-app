import { contract, Facet, service } from 'plankton'
import type { WorkspaceCandidate } from '@src/lib/workspaces/matching'
import type {
  createWorkspaceTabs,
  projectWorkspaceHref,
} from '@src/lib/workspaces/tabs'
import type { AreaTypeDefinition, Action } from '@src/lib/layout/types'
import type {
  Editor,
  EditorsService,
  EditorViewInstance,
} from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
export type AreaContext =
  | { scope: 'global' }
  | { scope: 'project'; opening: OpenProjectSession }
  | {
      scope: 'file'
      opening: OpenProjectSession
      editor: Editor
      instance: EditorViewInstance
      editors: EditorsService
    }
export type EditorArea = {
  mode: string
  icon: NonNullable<AreaTypeDefinition['icon']>
  shortcut?: string
  closeWith?: string
}
export type AreaFactories = {
  surfaces: Record<string, AreaTypeDefinition>
  editor?: (area: EditorArea) => AreaTypeDefinition
}
export type AreaContribution = {
  id: string
  scope: AreaContext['scope']
  bind: (
    context: AreaContext,
    factories: AreaFactories
  ) => AreaTypeDefinition | undefined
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
  workspaceControlsFacet: new Facet<
    { pane: string; actions: Action[] },
    readonly { pane: string; actions: Action[] }[]
  >('workspaces.controls', (values) => values),
  workspaceTabsService:
    service<ReturnType<typeof createWorkspaceTabs>>('workspaces.tabs'),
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
