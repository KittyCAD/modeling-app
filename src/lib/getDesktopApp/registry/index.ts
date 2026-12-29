import { useSignals } from '@preact/signals-react/runtime'
import { contribute, factory } from 'plankton'
import { createElement, useContext } from 'react'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { observations as cloud } from '@src/lib/cloudProjects/registry/contract'
import { deferOperation } from '@src/lib/commands/operation'
import { REGEXP_UUIDV4 } from '@src/lib/constants'
import {
  DesktopAppButton,
  HomeGetDesktopApp,
  OPEN_IN_DESKTOP_APP,
  openInDesktopApp,
  ProjectMenuGetDesktopApp,
  ProjectMenuOpenInDesktopApp,
  projectDesktopUrl,
} from '@src/lib/getDesktopApp/GetDesktopApp'
import { isDesktop } from '@src/lib/isDesktop'
import {
  type OpenProjectSession,
  projectSessionService,
} from '@src/lib/projectSession/next/contract'
import {
  ProjectHeaderSessionContext,
  projectHeaderControls,
} from '@src/lib/projectSession/next/headerContext'
import { projectMenuItemsFacet } from '@src/lib/projectSession/next/projectMenu'
import { cloudProjectId } from '@src/lib/projectSession/next/types'
import {
  commandsFacet,
  GLOBAL_COMMAND_SCOPES,
} from '@src/registry/contracts/commands'
import { homeSidebarItemsFacet } from '@src/registry/contracts/homeSidebar'
import { projectExplorerProjectMenuItemsFacet } from '@src/registry/contracts/projectExplorer'
import { observeService } from '@src/registry/inputs'

export default factory({
  dependencies: { cloud, projects: observeService(projectSessionService) },
  create: ({ cloud: { cloudStorageService }, projects }) => {
    if (isDesktop()) return { items: [] }

    function canOpen(id: string | undefined, path: string, versionId?: string) {
      return (
        !!id &&
        REGEXP_UUIDV4.test(id) &&
        (!!versionId || cloudStorageService.current.value?.pathFor(id) === path)
      )
    }
    function projectHref(session: OpenProjectSession | undefined) {
      if (!session || session.signal.aborted) return
      const project = session.project.value
      const id = cloudProjectId(project)
      if (!canOpen(id, project.contents.path, project.version?.versionId))
        return
      return projectDesktopUrl(project)
    }
    function DesktopHeaderItem() {
      useSignals()
      const href = projectHref(useContext(ProjectHeaderSessionContext)?.session)
      return href ? createElement(DesktopAppButton, { href }) : null
    }

    return {
      items: [
        contribute(commandsFacet, () => {
          const session = projects.current.value?.currentSession.value
          const href = projectHref(session)
          if (!href) return
          return {
            name: OPEN_IN_DESKTOP_APP,
            groupId: 'projects',
            scopes: GLOBAL_COMMAND_SCOPES,
            needsReview: false,
            operation: deferOperation(() => {
              if (
                projects.current.value?.currentSession.value !== session ||
                projectHref(session) !== href
              )
                return new Error('The project is no longer active.')
              openInDesktopApp(href)
            }),
          }
        }),
        contribute(appHeaderEndItemsFacet, () => ({
          id: 'project.desktop',
          requires: projectHeaderControls,
          workspacePlacement: 'end' as const,
          order: 120,
          Component: DesktopHeaderItem,
        })),
        contribute(projectMenuItemsFacet, () => ({
          id: 'project.desktop.open',
          group: 'navigation' as const,
          order: 19,
          isVisible: (session) => !!projectHref(session),
          Component: ProjectMenuOpenInDesktopApp,
        })),
        contribute(projectMenuItemsFacet, () => ({
          id: 'project.desktop.download',
          group: 'navigation' as const,
          order: 20,
          Component: ProjectMenuGetDesktopApp,
        })),
        contribute(
          homeSidebarItemsFacet,
          () => ({
            id: 'get-desktop-app.home-sidebar',
            order: 100,
            Component: HomeGetDesktopApp,
          }),
          { key: 'get-desktop-app.home-sidebar' }
        ),
        contribute(
          projectExplorerProjectMenuItemsFacet,
          () => ({
            id: 'get-desktop-app.project-menu',
            order: 20,
            placement: 'footer' as const,
            Component: ProjectMenuGetDesktopApp,
          }),
          { key: 'get-desktop-app.project-menu' }
        ),
        contribute(projectExplorerProjectMenuItemsFacet, () => ({
          id: 'open-desktop-app.project-menu',
          order: 19,
          placement: 'footer' as const,
          isVisible: ({ project, projectPath }) =>
            canOpen(project.cloudProjectId, projectPath),
          Component: ProjectMenuOpenInDesktopApp,
        })),
      ],
    }
  },
})
