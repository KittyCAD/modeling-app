import { workspaceVisibility } from '@src/lib/workspaces/registry/visibility'
import { withUserFeature } from '@src/lib/projectSession/next/feature'
import { workspaceShellFacet } from '@src/lib/workspaces/registry/contract'
import { projectNavigation } from '@src/lib/workspaces/navigation'
import { navigationFacet } from '@src/lib/workspaces/registry/contract'
import { editorsService } from '@src/lib/editors/registry/contract'
import { editorSaveService } from '@src/lib/save/registry/contract'
import type { WorkspaceCandidate } from '@src/lib/workspaces/matching'
import {
  area,
  modeling,
  withFiles,
  withProjectDrawer,
} from '@src/lib/workspaces/presets'
import {
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { createTabActions } from '@src/lib/workspaces/tabActions'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import { routerService } from '@src/registry/contracts/router'
import { observeService } from '@src/registry/inputs'
import { contribute, factory, provide } from 'plankton'
export const presets: readonly WorkspaceCandidate[] = [
  {
    workspace: {
      id: 'project',
      label: 'Project',
      defaultScope: 'project',
      defaultVersion: 1,
      layout: withProjectDrawer(withFiles(area('ttc', 'project'))),
    },
  },
  {
    matches: ({ available }) =>
      available?.some((area) => area.id === 'kcl.modeling') ?? false,
    workspace: {
      id: 'modeling',
      label: 'Modeling',
      defaultScope: 'file',
      defaultVersion: 1,
      layout: withProjectDrawer(modeling),
      fileRules: [
        { kind: 'language', id: 'kcl' },
        { kind: 'extension', extension: '.kcl' },
      ],
    },
  },
  {
    workspace: {
      id: 'code',
      label: 'Code',
      defaultScope: 'file',
      defaultVersion: 1,
      layout: withFiles(area('codeEditor', 'file', 'editors.code')),
    },
  },
]

const tabLifetime = factory({
  dependencies: {
    router: observeService(routerService),
    editors: observeService(editorsService),
    save: observeService(editorSaveService),
  },
  create: ({ router, editors, save }) => {
    const store = createWorkspaceTabs()
    const actions = createTabActions(
      store,
      () => router.current.value,
      () => editors.current.value,
      () => save.current.value
    )
    const tabs = Object.assign(store, actions)
    return {
      items: [provide(workspaceTabsService, tabs)],
      dispose: tabs.dispose,
    }
  },
})
export const workspaceItems = [
  workspaceVisibility,
  contribute(workspaceShellFacet, () => true),
  contribute(navigationFacet, () => projectNavigation, {
    precedence: 'lowest',
  }),
  ...presets.map((candidate) =>
    contribute(workspaceDefinitionsFacet, () => candidate)
  ),
  tabLifetime,
]
export default withUserFeature(
  workspaceItems,
  'zds_project_shell_refactor',
  'workspaces'
)
