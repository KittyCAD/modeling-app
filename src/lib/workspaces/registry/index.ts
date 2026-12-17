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
import type { Workspace } from '@src/lib/workspaces/layout'
import { designLayout, area, withFiles } from '@src/lib/workspaces/presets'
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
      defaultVersion: { global: 2, project: 6, file: 8 }[scope],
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
