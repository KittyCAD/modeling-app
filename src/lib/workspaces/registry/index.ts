import { workspaceCommandProvider } from '@src/lib/workspaces/registry/clientCommands'
import { useSignals } from '@preact/signals-react/runtime'
import {
  settingsFacet,
  settingsService,
} from '@src/registry/contracts/settings'
import { workspaceSettings } from '@src/lib/workspaces/registry/settings'
import { workspaceVisibility } from '@src/lib/workspaces/registry/visibility'
import { projectNavigation } from '@src/lib/workspaces/navigation'
import { isDesktop } from '@src/lib/isDesktop'
import {
  createTabActions,
  showsWorkspaceTabs,
} from '@src/lib/workspaces/tabActions'
import { observe, observeService } from '@src/registry/inputs'
import { routerService } from '@src/registry/contracts/router'
import { editorsService } from '@src/lib/editors/registry/contract'
import { editorSaveService } from '@src/lib/save/registry/contract'
import {
  commandsFacet,
  GLOBAL_COMMAND_SCOPES,
} from '@src/registry/contracts/commands'
import { provideKeymapItem } from '@src/registry/contracts/keymap'
import {
  WorkspaceSelectionContext,
  WorkspaceOptions,
} from '@src/lib/workspaces/WorkspacePicker'
import { contribute, factory, provide } from 'plankton'
import {
  appHeaderStartItemsFacet,
  appHeaderEndItemsFacet,
} from '@src/lib/appHeader/registry/contract'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import type { Workspace } from '@src/lib/workspaces/layout'
import {
  designLayout,
  designToolAreas,
  home,
  homePreview,
  statusBar,
  area,
} from '@src/lib/workspaces/presets'
import { lazy, createElement, Suspense, useContext } from 'react'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import {
  matchesWorkspace,
  type WorkspaceCandidate,
} from '@src/lib/workspaces/matching'
import {
  area,
  modeling,
  withFiles,
  withProjectDrawer,
} from '@src/lib/workspaces/presets'
import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
  workspaceTabsService,
  navigationFacet,
} from '@src/lib/workspaces/registry/contract'

const Tabs = lazy(async () => ({
  default: (await import('@src/lib/workspaces/WorkspaceTabs')).WorkspaceTabs,
}))

const statusBar = {
  start: [],
  end: [
    { kind: 'launcher', areaType: 'activity', companionId: 'activity.unread' },
  ],
  hidden: [],
} as const

// Project links and saved editor layouts still use their original IDs.
// Only the Design definition for the current scope appears in the picker.
function design(scope: Workspace['defaultScope']): WorkspaceCandidate {
  return {
    workspace: {
      statusBar,
      id: { global: 'design', project: 'project', file: 'modeling' }[scope],
      label: 'Design',
      defaultScope: scope,
      defaultVersion: { global: 2, project: 7, file: 9 }[scope],
      layout: designLayout(scope),
      optionalAreas: designToolAreas(scope !== 'global'),
      fileRules:
        scope === 'file'
          ? [
              { kind: 'language', id: 'kcl' },
              { kind: 'extension', extension: '.kcl' },
            ]
          : undefined,
    },
  }
}

// The same account tools are available with or without a project open.
// Keep the original Home ID and save arrangements separately for each scope.
function interfaceWorkspace(
  scope: Workspace['defaultScope']
): WorkspaceCandidate {
  return {
    priority: -1,
    workspace: {
      statusBar,
      id: 'account',
      label: 'Account',
      defaultScope: 'global',
      defaultVersion: 1,
      layout: {
        kind: 'split',
        id: 'account',
        direction: 'horizontal',
        sizes: [42, 58],
        children: [
          area('account.profile', 'global'),
          area('account.billing', 'global'),
        ],
      },
    },
  },
  {
    workspace: {
      statusBar,
      id: 'api',
      label: 'API',
      defaultScope: 'global',
      defaultVersion: 1,
      layout: {
        kind: 'split',
        id: 'api',
        direction: 'horizontal',
        sizes: [70, 30],
        children: [
          area('api.playground', 'global'),
          {
            kind: 'split',
            id: 'api-activity',
            direction: 'vertical',
            sizes: [40, 60],
            children: [
              area('api.tokens', 'global'),
              area('api.usage', 'global'),
            ],
          },
        ],
      },
    },
  }
}

const modelDesign = design('file')
export const presets: WorkspaceCandidate[] = [
  { priority: -1, workspace: homePreview },
  {
    workspace: {
      statusBar,
      id: 'home.dashboard',
      label: 'Home',
      defaultScope: 'global',
      defaultVersion: 1,
      layout: home,
    },
  },
  design('global'),
  design('project'),
  modelDesign,
  {
    // Preserve existing editor links for files that have no modeling view.
    matches: (context) => !matchesWorkspace(modelDesign, context),
    workspace: {
      statusBar,
      id: 'code',
      label: 'Design',
      defaultScope: 'file',
      defaultVersion: 1,
      layout: designLayout('code'),
      optionalAreas: designToolAreas(true),
    },
  },
  interfaceWorkspace('global'),
  interfaceWorkspace('project'),
  interfaceWorkspace('file'),
]
export default withProjectShellFeature(
  [
    ...presets.map((candidate) =>
      contribute(workspaceDefinitionsFacet, () => candidate)
    ),
    contribute(navigationFacet, () => projectNavigation, {
      precedence: 'lowest',
    }),
    contribute(appHeaderEndItemsFacet, () => ({
      id: 'workspace.picker',
      order: 900,
      Component: function WorkspaceHeaderOptions() {
        const selection = useContext(WorkspaceSelectionContext)
        if (!selection?.workspace) return null
        return createElement(WorkspaceOptions, {
          ...selection,
          workspace: selection.workspace,
        })
      },
    })),
    contribute(appHeaderStartItemsFacet, () => ({
      id: 'workspace.tabs',
      order: -100,
      Component: () =>
        createElement(Suspense, { fallback: null }, createElement(Tabs)),
    })),
    factory({
      dependencies: {
        companions: observe(companionsFacet),
        areas: observe(workspaceAreasFacet),
        projects: observeService(projectSessionService),
        router: observeService(routerService),
        editors: observeService(editorsService),
        save: observeService(editorSaveService),
      },
      create: ({ router, editors, save, companions, areas, projects }) => {
        const library = createWorkspaceLibrary(undefined, companions, areas)
        const shared = projectDefinitions(
          () => projects.current.value?.currentSession.value
        )
        const store = createWorkspaceTabs(library)
        const actions = createTabActions(
          store,
          () => router.current.value,
          () => editors.current.value,
          () => save.current.value
        )
        const tabs = Object.assign(store, actions, {
          projectProblem: shared.problem,
        })
        // Browsers reserve these chords for their own tabs and windows.
        if (!isDesktop()) return [command]
        return [
          command,
          provideKeymapItem({
            id,
            command: id,
            title,
            source: 'Tabs',
            keystrokes: [chord],
          }),
        ]
      })
      return {
        items: [
          provide(workspaceTabsService, tabs),
          workspaceCommandProvider(
            tabs,
            () => editors.current.value,
            () => {
              const service = settings.current.peek()
              const setting = service?.current.peek().layout.workspaces
              if (!service || !setting) return
              return {
                areas: areas.peek(),
                personal: setting.currentSignal.peek(),
                presets: definitions
                  .peek()
                  .map(({ workspace }) => workspace)
                  .filter((w) => !w.id.startsWith('user.')),
                update: (value) =>
                  service.send({
                    type: 'set.layout.workspaces',
                    data: { level: 'user', value },
                  }),
              }
            }
          ),
          contribute(appHeaderStartItemsFacet, () => ({
            id: 'workspace.tabs',
            order: -100,
            Component: function WorkspaceHeaderTabs() {
              useSignals()
              if (
                !showsWorkspaceTabs(
                  router.current.value?.location.value.pathname
                )
              )
                return null
              return createElement(
                Suspense,
                { fallback: null },
                createElement(Tabs, { store: tabs })
              )
            },
          })),
          contribute(appHeaderEndItemsFacet, () => ({
            id: 'workspace.picker',
            order: 900,
            Component: function WorkspaceHeaderPicker() {
              useSignals()
              const selection = tabs.selection.value
              const location = router.current.value?.location.value
              return selection && location
                ? createElement(WorkspacePicker, { ...selection, location })
                : null
            },
          })),
          contribute(workspaceDefinitionsFacet, () =>
            (
              settings.current.value?.current.value.layout.workspaces
                ?.currentSignal.value ?? []
            ).map((workspace) => ({
              workspace,
              priority: workspace.fileRules?.length ? 2 : -1,
            }))
          ),
          ...commands,
        ],
        dispose: tabs.dispose,
      }
    },
  }),
]
