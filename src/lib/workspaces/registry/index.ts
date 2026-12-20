import { projectDefinitions } from '@src/lib/workspaces/projectDefinitions'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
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
import { WorkspacePicker } from '@src/lib/workspaces/WorkspacePicker'
import { contribute, factory, provide } from 'plankton'
import {
  appHeaderStartItemsFacet,
  appHeaderEndItemsFacet,
} from '@src/lib/appHeader/registry/contract'
import { lazy, createElement, Suspense } from 'react'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import type { Workspace } from '@src/lib/workspaces/layout'
import type { WorkspaceCandidate } from '@src/lib/workspaces/matching'
import {
  area,
  homeComposer,
  homePreview,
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

// The same account tools are available with or without a project open.
// Keep the original Home ID and save arrangements separately for each scope.
function interfaceWorkspace(
  scope: Workspace['defaultScope']
): WorkspaceCandidate {
  return {
    priority: -1,
    workspace: {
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

export const presets: WorkspaceCandidate[] = [
  { workspace: homeComposer },
  { priority: -1, workspace: homePreview },
  {
    workspace: {
      id: 'home',
      label: 'Libraries',
      defaultScope: 'global',
      defaultVersion: 3,
      layout: {
        kind: 'split',
        id: 'home',
        direction: 'horizontal',
        sizes: [24, 52, 24],
        children: [
          area('home.welcome', 'global'),
          area('home.libraries', 'global'),
          area('interface', 'global'),
        ],
      },
    },
  },
  {
    workspace: {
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

export default [
  contribute(settingsFacet, () => workspaceSettings),
  workspaceVisibility,
  ...presets.map((candidate) =>
    contribute(workspaceDefinitionsFacet, () => candidate)
  ),
  contribute(navigationFacet, () => projectNavigation, {
    precedence: 'lowest',
  }),
  factory({
    dependencies: {
      areas: observe(workspaceAreasFacet),
      projects: observeService(projectSessionService),
      files: observeService(fileOperationsService),
      cloud: observeService(cloudStorageService),
      definitions: observe(workspaceDefinitionsFacet),
      router: observeService(routerService),
      settings: observeService(settingsService),
      editors: observeService(editorsService),
      save: observeService(editorSaveService),
    },
    create: ({
      router,
      editors,
      save,
      settings,
      areas,
      definitions,
      files,
      cloud,
      projects,
    }) => {
      const shared = projectDefinitions(
        () => projects.current.value?.currentSession.value
      )
      const store = createWorkspaceTabs(
        () => router.current.value?.location.value
      )
      const actions = createTabActions(
        store,
        () => router.current.value,
        () => editors.current.value,
        () => save.current.value,
        () => ({
          projects: projects.current.peek(),
          files: files.current.peek(),
          cloud: cloud.current.peek(),
          editors: editors.current.peek(),
          libraries:
            settings.current.peek()?.current.peek().app.libraries?.current ??
            [],
        })
      )
      const tabs = Object.assign(store, actions)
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
          workspaceCommandProvider(
            tabs,
            () => editors.current.value,
            areas,
            () => {
              const service = settings.current.peek()
              const field = service?.current.peek().layout.workspaces
              if (!service || !field) return
              return {
                definitions: field.currentSignal.peek(),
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
          contribute(workspaceDefinitionsFacet, () => shared.candidates.value),
          ...(['arrange', 'undo', 'redo'] as const).map((action) =>
            contribute(commandsFacet, () => {
              const current = tabs.selection.value?.arrangement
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
]
