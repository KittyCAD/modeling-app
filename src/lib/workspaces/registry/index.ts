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
import type { Workspace } from '@src/lib/workspaces/layout'
import { designLayout, area, withFiles } from '@src/lib/workspaces/presets'
import { lazy, createElement, Suspense, useContext } from 'react'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import {
  matchesWorkspace,
  type WorkspaceCandidate,
} from '@src/lib/workspaces/matching'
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
      id: {
        global: 'api',
        project: 'interface-project',
        file: 'interface-file',
      }[scope],
      label: 'Interface',
      defaultScope: scope,
      defaultVersion: 1,
      layout: {
        kind: 'split',
        id: 'api',
        direction: 'horizontal',
        sizes: [34, 66],
        children: [
          {
            kind: 'split',
            id: 'api-setup',
            direction: 'vertical',
            sizes: [45, 32, 23],
            children: [
              area('api.recipes', 'global'),
              area('api.tokens', 'global'),
              area('api.integrations', 'global', 'api.integrations', true),
            ],
          },
          {
            kind: 'split',
            id: 'api-activity',
            direction: 'vertical',
            sizes: [66, 34],
            children: [
              area('api.playground', 'global'),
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
      layout: withFiles(area('codeEditor', 'file', 'editors.code')),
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
