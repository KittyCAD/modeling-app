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
      definitions: observe(workspaceDefinitionsFacet),
      router: observeService(routerService),
      settings: observeService(settingsService),
      editors: observeService(editorsService),
      save: observeService(editorSaveService),
    },
    create: ({ router, editors, save, settings, areas, definitions }) => {
      const store = createWorkspaceTabs()
      const actions = createTabActions(
        store,
        () => router.current.value,
        () => editors.current.value,
        () => save.current.value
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
