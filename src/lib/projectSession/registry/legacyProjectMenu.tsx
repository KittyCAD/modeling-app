import { useSignals } from '@preact/signals-react/runtime'
import { getFileRoute, PATHS } from '@src/lib/paths'
import { appHeaderStartItemsFacet } from '@src/lib/appHeader/registry/contract'
import { sendAddFileToProjectCommandForCurrentProject } from '@src/lib/commandBarConfigs/applicationCommandConfig'
import { selectCommand } from '@src/lib/commandUtils'
import { findHomeProjectByPath } from '@src/lib/homeProjects'
import ProjectSidebarMenu from '@src/lib/projectSession/ProjectSidebarMenu'
import { commandSystemService } from '@src/registry/contracts/commands'
import { observations as homeProjectsObservations } from '@src/registry/contracts/homeProjects'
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
    commands: observeService(commandSystemService),
    homeProjects: homeProjectsObservations,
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
    homeProjects,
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

      const projectInfo = project.projectIORefSignal.value
      const homeProject = findHomeProjectByPath(
        homeProjects.homeProjectEntriesFacet.value,
        projectInfo.path
      )
      const canRename =
        homeProject &&
        homeProjects.homeProjectActionsService.current.value?.canRename(
          homeProject
        )
      const file = project.executingFileEntry.value
      const shortcuts = {
        keymap: keymap.current.value,
        keymapScopes: keymapScopes.value,
      }

      return (
        <ProjectSidebarMenu
          {...shortcuts}
          project={projectInfo}
          file={file}
          onRenameProject={
            canRename
              ? () =>
                  selectCommand(commandSystem, {
                    groupId: 'projects',
                    name: 'Rename project',
                    argDefaultValues: { oldName: homeProject.id },
                  })
              : undefined
          }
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
        contribute(appHeaderStartItemsFacet, () => ({
          id: 'project.menu',
          order: 0,
          Component: LegacyProjectMenu,
        })),
      ],
    }
  },
})
