import { isDesktop } from '@src/lib/isDesktop'
import {
  createTabActions,
  showsWorkspaceTabs,
} from '@src/lib/workspaces/tabActions'
import { observeService } from '@src/registry/inputs'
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
import { builtInAreas } from '@src/lib/workspaces/registry/areas'
import type { PaneControl } from '@src/lib/workspaces/registry/contract'
import { contribute, factory, provide } from 'plankton'
import {
  appHeaderStartItemsFacet,
  appHeaderEndItemsFacet,
} from '@src/lib/appHeader/registry/contract'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import { modeling, area, withFiles } from '@src/lib/workspaces/presets'
import {
  EXPORT_MODEL_LABEL,
  EXPORT_MODEL_ICON,
  EXPORT_PROJECT_ARCHIVE_LABEL,
  EXPORT_PROJECT_ARCHIVE_ICON,
} from '@src/lib/constants'
import { lazy, createElement, Suspense, useContext } from 'react'
import {
  createWorkspaceTabs,
  projectWorkspaceHref,
} from '@src/lib/workspaces/tabs'
import type { WorkspaceCandidate } from '@src/lib/workspaces/matching'
import {
  workspaceControlsFacet,
  workspaceDefinitionsFacet,
  workspaceAreasFacet,
  workspaceTabsService,
  navigationFacet,
} from '@src/lib/workspaces/registry/contract'

const Tabs = lazy(async () => ({
  default: (await import('@src/lib/workspaces/WorkspaceTabs')).WorkspaceTabs,
}))

const controls: PaneControl[] = [
  {
    pane: 'left-toolbar',
    label: 'Add file to project',
    icon: 'importFile',
    command: 'import',
  },
  {
    pane: 'left-toolbar',
    label: EXPORT_MODEL_LABEL,
    icon: EXPORT_MODEL_ICON,
    command: 'export',
  },
  {
    pane: 'left-toolbar',
    label: EXPORT_PROJECT_ARCHIVE_LABEL,
    icon: EXPORT_PROJECT_ARCHIVE_ICON,
    command: 'archive',
  },
  {
    pane: 'left-toolbar',
    label: 'Make part',
    icon: 'printer3d',
    command: 'make',
  },
]
export const presets: WorkspaceCandidate[] = [
  {
    workspace: {
      id: 'home',
      label: 'Home',
      defaultScope: 'global',
      defaultVersion: 2,
      layout: {
        kind: 'split',
        id: 'home',
        direction: 'horizontal',
        sizes: [26, 74],
        children: [
          area('home.welcome', 'Welcome', 'person', 'global'),
          area('home.libraries', 'Libraries', 'folder', 'global'),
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
        children: [
          area('api.tokens', 'API tokens', 'code', 'global'),
          area('api.usage', 'API usage', 'logs', 'global'),
        ],
      },
    },
  },
  {
    workspace: {
      id: 'project',
      label: 'Project',
      defaultScope: 'project',
      defaultVersion: 1,
      layout: withFiles(area('ttc', 'Zookeeper', 'sparkles', 'project')),
    },
  },
  {
    workspace: {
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
      id: 'code',
      label: 'Code',
      defaultScope: 'file',
      defaultVersion: 1,
      layout: withFiles(
        area('codeEditor', 'Code', 'code', 'file', 'editors.code')
      ),
    },
  },
]
export default withProjectShellFeature(
  [
    ...presets.map((candidate) =>
      contribute(workspaceDefinitionsFacet, () => candidate)
    ),
    ...builtInAreas.map((area) => contribute(workspaceAreasFacet, () => area)),
    ...controls.map((control) =>
      contribute(workspaceControlsFacet, () => control)
    ),
    contribute(navigationFacet, () => ({
      read: (url: URL) => ({
        file: url.searchParams.get('file'),
        workspace: url.searchParams.get('workspace'),
      }),
      publish: projectWorkspaceHref,
    })),
    contribute(appHeaderEndItemsFacet, () => ({
      id: 'workspace.picker',
      order: 10,
      Component: function WorkspaceHeaderPicker() {
        const selection = useContext(WorkspaceSelectionContext)
        if (!selection?.workspace || selection.options.length < 2) return null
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
          items: [provide(workspaceTabsService, tabs), ...commands],
          dispose: tabs.dispose,
        }
      },
    }),
  ],
  'workspace-definitions'
)
