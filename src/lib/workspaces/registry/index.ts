import { effect } from '@preact/signals-core'
import {
  settingsService,
  settingsFacet,
} from '@src/registry/contracts/settings'
import { workspaceSettings } from '@src/lib/workspaces/registry/settings'
import { workspaceVisibility } from '@src/lib/workspaces/registry/visibility'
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
  WorkspaceOptions,
} from '@src/lib/workspaces/WorkspacePicker'
import { contribute, factory, provide } from 'plankton'
import {
  appHeaderStartItemsFacet,
  appHeaderEndItemsFacet,
} from '@src/lib/appHeader/registry/contract'
import type { Workspace } from '@src/lib/workspaces/layout'
import {
  designLayout,
  manufactureArea,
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
  workspaceDefinitionsFacet,
  workspaceAreasFacet,
  workspaceTabsService,
  navigationFacet,
} from '@src/lib/workspaces/registry/contract'

const Tabs = lazy(async () => ({
  default: (await import('@src/lib/workspaces/WorkspaceTabs')).WorkspaceTabs,
}))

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
      optionalAreas: [manufactureArea(scope !== 'global')],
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
      defaultVersion: 3,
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

const modelDesign: WorkspaceCandidate = {
  ...design('file'),
  matches: ({ available }) =>
    available === undefined ||
    available.some((area) => area.id === 'kcl.modeling'),
}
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
      optionalAreas: [manufactureArea(true)],
    },
  },
  {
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
  interfaceWorkspace('global'),
  interfaceWorkspace('project'),
  interfaceWorkspace('file'),
]
export default [
  workspaceVisibility,
  contribute(settingsFacet, () => workspaceSettings),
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
      settings: observeService(settingsService),
    },
    create: ({
      router,
      editors,
      save,
      settings,
      companions,
      areas,
      projects,
    }) => {
      const library = createWorkspaceLibrary(
        undefined,
        companions,
        areas,
        (value) => {
          const service = settings.current.peek()
          if (!service?.current.peek().layout.workspaces) return false
          service.send({
            type: 'set.layout.workspaces',
            data: { level: 'user', value },
          })
          return true
        }
      )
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
          contribute(workspaceDefinitionsFacet, () => shared.candidates.value),
          ...commands,
          contribute(workspaceDefinitionsFacet, () =>
            (
              settings.current.value?.current.value.layout.workspaces
                ?.currentSignal.value ?? library.definitions.value
            ).map((workspace) => ({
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
        start() {
          const stopShared = shared.start()
          const stopSettings = effect(() => {
            const field =
              settings.current.value?.current.value.layout.workspaces
            if (field) library.definitions.value = field.currentSignal.value
          })
          return () => {
            stopSettings()
            stopShared()
          }
        },
        dispose: tabs.dispose,
      }
    },
  }),
]
