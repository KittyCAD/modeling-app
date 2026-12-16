import { projectNavigation } from '@src/lib/workspaces/navigation'
import { workspaceCommandProvider } from '@src/lib/workspaces/registry/clientCommands'
import { companionsFacet } from '@src/lib/workspaces/registry/companions'
import { projectDefinitions } from '@src/lib/workspaces/projectDefinitions'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { createWorkspaceLibrary } from '@src/lib/workspaces/library'
import { isDesktop } from '@src/lib/isDesktop'
import {
  createTabActions,
  showsWorkspaceTabs,
} from '@src/lib/workspaces/tabActions'
import { observeService, observe } from '@src/registry/inputs'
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
  WorkspacePicker,
} from '@src/lib/workspaces/WorkspacePicker'
import { contribute, factory, provide } from 'plankton'
import {
  appHeaderStartItemsFacet,
  appHeaderEndItemsFacet,
} from '@src/lib/appHeader/registry/contract'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import {
  modeling,
  area,
  recentChats,
  withFiles,
} from '@src/lib/workspaces/presets'
import { lazy, createElement, Suspense, useContext } from 'react'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import type { WorkspaceCandidate } from '@src/lib/workspaces/matching'
import {
  workspaceDefinitionsFacet,
  workspaceAreasFacet,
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
export const presets: WorkspaceCandidate[] = [
  {
    workspace: {
      id: 'home.composer',
      label: 'Home',
      defaultScope: 'global',
      defaultVersion: 1,
      layout: {
        kind: 'split',
        id: 'home-chat',
        direction: 'horizontal',
        sizes: [22, 78],
        children: [recentChats, area('home.composer', 'global')],
      },
    },
  },
  {
    priority: -1,
    workspace: {
      id: 'home.preview',
      label: 'Home',
      defaultScope: 'file',
      defaultVersion: 1,
      layout: {
        kind: 'split',
        id: 'home-preview',
        direction: 'horizontal',
        sizes: [20, 35, 45],
        children: [
          recentChats,
          area('ttc', 'project'),
          area('modeling-scene', 'file', 'kcl.modeling'),
        ],
      },
    },
  },
  {
    workspace: {
      statusBar,
      id: 'home',
      label: 'Libraries',
      defaultScope: 'global',
      defaultVersion: 2,
      layout: {
        kind: 'split',
        id: 'home',
        direction: 'horizontal',
        sizes: [26, 74],
        children: [
          area('home.welcome', 'global'),
          area('home.libraries', 'global'),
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
        sizes: [45, 55],
        children: [area('api.tokens', 'global'), area('api.usage', 'global')],
      },
    },
  },
  {
    workspace: {
      statusBar,
      id: 'project',
      label: 'Project',
      defaultScope: 'project',
      defaultVersion: 1,
      layout: withFiles(area('ttc', 'project')),
    },
  },
  {
    workspace: {
      statusBar,
      id: 'modeling',
      label: 'Modeling',
      defaultScope: 'file',
      defaultVersion: 1,
      layout: modeling,
      fileRules: [
        { kind: 'language', id: 'kcl' },
        { kind: 'extension', extension: '.kcl' },
      ],
    },
  },
  {
    workspace: {
      statusBar,
      id: 'code',
      label: 'Code',
      defaultScope: 'file',
      defaultVersion: 1,
      layout: withFiles(area('codeEditor', 'file', 'editors.code')),
    },
  },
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
      // Keep the picker beside the account menu as project tools come and go.
      order: 900,
      Component: function WorkspaceHeaderPicker() {
        const selection = useContext(WorkspaceSelectionContext)
        if (!selection?.workspace) return null
        return createElement(WorkspacePicker, {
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
        const commands = (
          [
            ['newTab', 'New Tab', 'mod+t'],
            ['closeTab', 'Close Tab', 'mod+w'],
            ['closeAll', 'Close All Tabs', 'mod+shift+w'],
          ] as const
        ).flatMap(([action, title, chord]) => {
          const id = 'workspaces.' + action
          const command = contribute(commandsFacet, () => {
            if (
              !showsWorkspaceTabs(router.current.value?.location.value.pathname)
            )
              return undefined
            return {
              id,
              name: action,
              displayName: title,
              groupId: 'workspaces',
              description: title,
              scopes: GLOBAL_COMMAND_SCOPES,
              needsReview: false,
              disabled: action !== 'newTab' && !tabs.items.value.length,
              onSubmit: () => actions[action](),
            }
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
            workspaceCommandProvider(tabs, () => editors.current.value),
            contribute(
              workspaceDefinitionsFacet,
              () => shared.candidates.value
            ),
            ...commands,
            contribute(workspaceDefinitionsFacet, () =>
              library.definitions.value.map((workspace) => ({
                workspace,
                priority: workspace.fileRules?.length ? 2 : -1,
              }))
            ),
            ...(['arrange', 'undo', 'redo'] as const).map((action) =>
              contribute(commandsFacet, () => {
                const current = library.active.value
                if (!current) return
                const title =
                  action === 'arrange'
                    ? 'Arrange Workspace'
                    : action === 'undo'
                      ? 'Undo layout change'
                      : 'Redo layout change'
                return {
                  id: 'workspaces.' + action,
                  name: action,
                  displayName: title,
                  description: title,
                  groupId: 'workspaces',
                  scopes: GLOBAL_COMMAND_SCOPES,
                  needsReview: false,
                  disabled:
                    action === 'undo'
                      ? !current.canUndo()
                      : action === 'redo'
                        ? !current.canRedo()
                        : current.arranging.value,
                  onSubmit: () => {
                    if (action === 'arrange') current.begin()
                    else current[action]()
                  },
                }
              })
            ),
          ],
          start: shared.start,
          dispose: tabs.dispose,
        }
      },
    }),
  ],
  'workspace-definitions'
)
