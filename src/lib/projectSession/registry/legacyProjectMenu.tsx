import { useSignals } from '@preact/signals-react/runtime'
import { lspService } from '@src/lang/lsp/registry/contract'
import { getFileRoute, PATHS } from '@src/lib/paths'
import { appHeaderLeftItemsFacet } from '@src/registry/contracts/appHeader'
import { sendAddFileToProjectCommandForCurrentProject } from '@src/lib/commandBarConfigs/applicationCommandConfig'
import ProjectSidebarMenu from '@src/lib/projectSession/ProjectSidebarMenu'
import { commandSystemService } from '@src/registry/contracts/commands'
import {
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

export default factory({
  key: 'project-session.legacy-menu',
  dependencies: {
    session: observeService(projectSession),
    router: observeService(routerService),
    lsp: observeService(lspService),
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
    lsp,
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
      const editor = project.executingEditor.value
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
          onGoHome={() => {
            lsp.current.value?.onProjectClose(file ?? null, project.path, true)
            void routing.navigate(PATHS.HOME)
            editor?.resetForFileSwitch()
          }}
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
        contribute(appHeaderLeftItemsFacet, () => ({
          id: 'project.menu',
          order: 0,
          Component: LegacyProjectMenu,
        })),
      ],
    }
  },
})
