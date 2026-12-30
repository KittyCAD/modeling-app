import { deferOperation } from '@src/lib/commands/operation'
import { globalWorkspaceController } from '@src/lib/workspaces/GlobalWorkspaceView'
import { launchFacet } from '@src/lib/navigation/registry/launch'
import { urlPersistenceFacet } from '@src/lib/navigation/registry/persistence'
import { persistentQuery } from '@src/lib/navigation/launch'
import { companionsFacet } from '@src/lib/workspaces/registry/companions'
import { createGlobalWorkspace } from '@src/lib/workspaces/globalWorkspace'
import { startupWorkspace } from '@src/lib/workspaces/startup'
import { userFeaturesService } from '@src/registry/contracts/userFeatures'
import { onUserSettingsReady } from '@src/lib/settings/registry/ready'
import { globalScope } from '@src/lib/workspaces/registry/globalScope'
import { loadGlobal } from '@src/lib/workspaces/registry/loadGlobal'
import { scopeAddressFacet } from '@src/lib/workspaces/registry/scopeAddresses'
import { globalAddress } from '@src/lib/workspaces/registry/globalAddress'
import { registerScope } from '@src/lib/workspaces/registry/tabScopes'
import { computed, effect, signal, untracked } from '@preact/signals-core'
import { selectionEntry } from '@src/lib/navigation/selection'
import {
  settingsFacet,
  settingsService,
} from '@src/registry/contracts/settings'
import { workspaceSettings } from '@src/lib/workspaces/registry/settings'
import { workspaceVisibility } from '@src/lib/workspaces/registry/visibility'
import { projectNavigation } from '@src/lib/workspaces/navigation'
import { workspaceCommandProvider } from '@src/lib/workspaces/registry/clientCommands'
import { projectDefinitions } from '@src/lib/workspaces/projectDefinitions'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { isDesktop } from '@src/lib/isDesktop'
import { createTabActions } from '@src/lib/workspaces/tabActions'
import { observe, observeService } from '@src/registry/inputs'
import { routerService } from '@src/lib/navigation/registry/contract'
import { editorsService } from '@src/lib/editors/registry/contract'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { projectConnectionsService } from '@src/lib/zookeeper/registry/contract'
import {
  commandsFacet,
  GLOBAL_COMMAND_SCOPES,
} from '@src/registry/contracts/commands'
import { provideKeymapItem } from '@src/registry/contracts/keymap'
import {
  WorkspaceOptions,
  WorkspaceSelectionContext,
} from '@src/lib/workspaces/WorkspacePicker'
import { contribute, factory, provide } from 'plankton'
import {
  appHeaderEndItemsFacet,
  appHeaderStartItemsFacet,
} from '@src/lib/appHeader/registry/contract'
import type { Workspace } from '@src/lib/workspaces/layout'
import {
  area,
  designLayout,
  home,
  homePreview,
  libraryView,
  statusBar,
} from '@src/lib/workspaces/presets'
import { createElement, lazy, Suspense, useContext } from 'react'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import {
  matchesWorkspace,
  type WorkspaceCandidate,
} from '@src/lib/workspaces/matching'
import {
  navigationFacet,
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'

const Tabs = lazy(async () => ({
  default: (await import('@src/lib/workspaces/WorkspaceTabs')).WorkspaceTabs,
}))

// Project links and saved editor layouts still use their original IDs.
// Only the Design layout matching the current selection appears in the picker.
function design(
  layout: Workspace['defaultScope'] | 'modeling'
): WorkspaceCandidate {
  return {
    workspace: {
      statusBar,
      id: layout === 'global' ? 'design' : layout,
      globalId: 'design',
      label: 'Design',
      defaultScope: layout === 'global' ? 'global' : 'project',
      defaultVersion: layout === 'global' ? 1 : 2,
      layout: designLayout(layout),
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
      id: scope === 'global' ? 'api' : 'interface-project',
      globalId: 'api',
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
  ...design('modeling'),
  priority: 1,
  matches: ({ tab, available }) =>
    tab.scope === 'project' &&
    !!tab.file &&
    !!available?.some((area) => area.id === 'kcl.modeling'),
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
  { workspace: libraryView },
  design('global'),
  {
    ...design('project'),
    matches: ({ tab }) => tab.scope === 'project' && !tab.file,
  },
  modelDesign,
  {
    // Preserve existing editor links for files that have no modeling view.
    matches: (context) =>
      context.tab.scope === 'project' &&
      !!context.tab.file &&
      !matchesWorkspace(modelDesign, context),
    workspace: {
      statusBar,
      id: 'code',
      globalId: 'design',
      label: 'Design',
      defaultScope: 'project',
      defaultVersion: 1,
      layout: designLayout('code'),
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
]
export default [
  contribute(scopeAddressFacet, () => globalAddress),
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
    workspacePlacement: 'options' as const,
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
      launches: observe(launchFacet),
      fields: observe(urlPersistenceFacet),
      navigation: observe(navigationFacet),
      companions: observe(companionsFacet),
      areas: observe(workspaceAreasFacet),
      definitions: observe(workspaceDefinitionsFacet),
      projects: observeService(projectSessionService),
      router: observeService(routerService),
      editors: observeService(editorsService),
      save: observeService(editorSaveService),
      connections: observeService(projectConnectionsService),
      settings: observeService(settingsService),
      features: observeService(userFeaturesService),
    },
    create: ({
      launches,
      fields,
      navigation,
      companions,
      router,
      editors,
      save,
      connections,
      settings,
      features,
      areas,
      definitions,
      projects,
    }) => {
      const shared = projectDefinitions(
        () => projects.current.value?.currentSession.value
      )
      const entry = computed(() => {
        const current = router.current.value
        return current && selectionEntry(current.selection.value)
      })
      const store = createWorkspaceTabs(
        () => entry.value,
        () => definitions.value,
        (opening, lastTab) => {
          // A reply may start or resume while the next preview is loading.
          const path = opening.project.peek().contents.path
          if (connections.current.peek()?.forPath(path)?.hasPendingWork.peek())
            return true
          if (!lastTab) return false
          const buffers = editors.current.peek()
          const saving = save.current.peek()
          if (!buffers || !saving) return false
          return buffers.editors.peek().some((editor) => {
            if (buffers.openingFor(editor) !== opening) return false
            const state = saving.state(editor).peek()
            return state.dirty || state.saving
          })
        }
      )
      const actions = createTabActions(
        store,
        () => router.current.value,
        () => editors.current.value,
        () => save.current.value
      )
      // Capture the ID before the first global visit, even on a project launch.
      // A missing capture means loading. A captured undefined ID means Automatic.
      const launch = signal<{ id: string | undefined }>()
      const global = createGlobalWorkspace({
        tabs: store,
        router: computed(() => router.required()),
        definitions,
        areas,
        navigation,
        companions,
        retainedQuery: (search) =>
          persistentQuery(search, launches.peek(), fields.peek()),
        defaultWorkspace: computed(() => {
          const choice = launch.value
          if (!choice) return
          return startupWorkspace(
            choice.id,
            definitions.value,
            areas.value,
            features.current.value
          )
        }),
      })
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
          if (!actions.visible.value) return undefined
          return {
            id,
            name: action,
            displayName: title,
            groupId: 'workspaces',
            description: title,
            scopes: GLOBAL_COMMAND_SCOPES,
            needsReview: false,
            disabled: action !== 'newTab' && !tabs.items.value.length,
            operation: deferOperation(() => actions[action]()),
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
          registerScope(
            globalScope,
            (app, _context, { signal }) => loadGlobal(app, signal),
            (inputs) => globalWorkspaceController(global, inputs)
          ),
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
          contribute(workspaceDefinitionsFacet, () => shared.candidates.value),
          ...commands,
          contribute(workspaceDefinitionsFacet, () =>
            (
              settings.current.value?.current.value.layout.workspaces
                ?.currentSignal.value ?? []
            ).map((workspace) => ({
              workspace,
              priority: workspace.fileRules?.length ? 2 : -1,
            }))
          ),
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
                operation: deferOperation(() => {
                  if (action === 'arrange') current.begin()
                  else current[action]()
                }),
              }
            })
          ),
        ],
        start() {
          const stopShared = shared.start()
          const stopLaunch = effect(() => {
            const provider = settings.current.value
            // Only provider replacement should restart the initial read.
            return untracked(() => {
              if (!provider?.current.peek().layout.startupWorkspace) {
                launch.value = { id: undefined }
                return
              }
              launch.value = undefined
              return onUserSettingsReady(provider.actor, () => {
                launch.value = {
                  id: provider.current.peek().layout.startupWorkspace.current,
                }
              })
            })
          })
          return () => {
            stopLaunch()
            stopShared()
          }
        },
        dispose: tabs.dispose,
      }
    },
  }),
]
