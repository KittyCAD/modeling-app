import { lazy, Suspense, useContext } from 'react'
import { LegacyModelingHeader } from '@src/lib/projectSession/ModelingTools'
import { useSignals } from '@preact/signals-react/runtime'
import { getFileRoute, PATHS } from '@src/lib/paths'
import {
  appHeaderEndItemsFacet,
  appHeaderStartItemsFacet,
} from '@src/lib/appHeader/registry/contract'
import { sendAddFileToProjectCommandForCurrentProject } from '@src/lib/commandBarConfigs/applicationCommandConfig'
import ProjectSidebarMenu from '@src/lib/projectSession/ProjectSidebarMenu'
import {
  commandSystemService,
  MODE_MODELING_COMMAND_SCOPE,
  provideCommand,
  commandKey,
} from '@src/registry/contracts/commands'
import {
  keymapFacet,
  keymapScopesFacet,
  keymapService,
} from '@src/registry/contracts/keymap'
import { machineManagerService } from '@src/registry/contracts/machineManager'
import {
  projectExplorerProjectBreadcrumbBadgesFacet,
  projectExplorerProjectMenuItemsFacet,
} from '@src/registry/contracts/projectExplorer'
import { projectSession } from '@src/registry/contracts/projectSession'
import { routerService } from '@src/registry/contracts/router'
import { settingsService } from '@src/registry/contracts/settings'
import { observe, observeService } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'

const LegacyModelingTools = lazy(
  () => import('@src/lib/projectSession/LegacyModelingTools')
)

export default factory({
  key: 'project-session.legacy-menu',
  dependencies: {
    session: observeService(projectSession),
    router: observeService(routerService),
    commands: observeService(commandSystemService),
    settings: observeService(settingsService),
    keymap: observeService(keymapService),
    keymapScopes: observe(keymapScopesFacet),
    machines: observeService(machineManagerService),
    menuItems: observe(projectExplorerProjectMenuItemsFacet),
    badges: observe(projectExplorerProjectBreadcrumbBadgesFacet),
  },
  create: ({
    session,
    router,
    commands,
    settings,
    keymap,
    keymapScopes,
    machines,
    menuItems,
    badges,
  }) => {
    function LegacyProjectMenu() {
      useSignals()
      const routing = router.current.value
      if (!routing?.location.value.pathname.startsWith(`${PATHS.FILE}/`))
        return null
      const project = session.current.value?.project.value
      const commandSystem = commands.current.value
      const settingsState = settings.current.value
      if (!project || !commandSystem || !settingsState) return null

      const file = project.executingFileEntry.value
      const shortcuts = {
        keymap: keymap.current.value,
        keymapScopes: keymapScopes.value,
      }

      return (
        <ProjectSidebarMenu
          {...shortcuts}
          project={project.projectIORefSignal.value}
          file={file}
          onOpenSettings={() =>
            void routing.navigate(
              (file?.path ? getFileRoute(file.path) : PATHS.HOME) +
                PATHS.SETTINGS_PROJECT
            )
          }
          onGoHome={() => void routing.navigate(PATHS.HOME)}
          commands={commandSystem}
          machineApiEnabled={settingsState.current.value.app.machineApi.current}
          machineCount={machines.current.value?.manager.machines.length ?? 0}
          contributedProjectMenuItems={menuItems.value}
          contributedProjectBreadcrumbBadges={badges.value}
          onAddFile={() =>
            sendAddFileToProjectCommandForCurrentProject(
              settingsState.actor,
              commandSystem.actor
            )
          }
        />
      )
    }

    return {
      items: [
        provideCommand({
          id: 'project.add-file',
          name: 'Add file to project',
          groupId: 'application',
          scopes: [MODE_MODELING_COMMAND_SCOPE],
          hideFromSearch: true,
          needsReview: false,
          get disabled() {
            return (
              !router.current.value?.location.value.pathname.startsWith(
                `${PATHS.FILE}/`
              ) || !session.current.value?.project.value
            )
          },
          onSubmit: () => {
            const commandSystem = commands.current.value
            const state = settings.current.value
            if (commandSystem && state)
              sendAddFileToProjectCommandForCurrentProject(
                state.actor,
                commandSystem.actor
              )
          },
        }),
        contribute(keymapFacet, () => ({
          source: 'Modeling',
          bindings: router.current.value?.location.value.pathname.startsWith(
            `${PATHS.FILE}/`
          )
            ? [
                {
                  id: 'project.add-file',
                  title: 'Add file to project',
                  command: 'project.add-file',
                  when: [MODE_MODELING_COMMAND_SCOPE],
                  keystrokes: ['mod+alt+l'],
                },
                ...(['Export', 'Make'] as const).map((name) => ({
                  id: 'modeling.' + name.toLowerCase(),
                  title: name,
                  command: commandKey({ name, groupId: 'modeling' }),
                  when: [MODE_MODELING_COMMAND_SCOPE],
                  keystrokes: [
                    name === 'Export' ? 'ctrl+shift+e' : 'ctrl+shift+m',
                  ],
                })),
              ]
            : [],
        })),
        contribute(appHeaderEndItemsFacet, () => ({
          id: 'project.modeling-tools',
          order: 20,
          Component: function LegacyTools() {
            return useContext(LegacyModelingHeader) ? (
              <Suspense fallback={null}>
                <LegacyModelingTools />
              </Suspense>
            ) : null
          },
        })),
        contribute(appHeaderStartItemsFacet, () => ({
          id: 'project.menu',
          order: 0,
          Component: LegacyProjectMenu,
        })),
      ],
    }
  },
})
