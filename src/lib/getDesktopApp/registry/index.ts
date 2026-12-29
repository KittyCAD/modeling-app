import { useSignals } from '@preact/signals-react/runtime'
import { contribute, factory } from 'plankton'
import { createElement, useContext } from 'react'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { observations as cloud } from '@src/lib/cloudProjects/registry/contract'
import { REGEXP_UUIDV4 } from '@src/lib/constants'
import {
  DesktopAppButton,
  HomeGetDesktopApp,
  ProjectMenuGetDesktopApp,
  ProjectMenuOpenInDesktopApp,
} from '@src/lib/getDesktopApp/GetDesktopApp'
import { isDesktop } from '@src/lib/isDesktop'
import {
  ProjectHeaderSessionContext,
  projectHeaderControls,
} from '@src/lib/projectSession/next/headerContext'
import { projectMenuItemsFacet } from '@src/lib/projectSession/next/projectMenu'
import {
  cloudProjectId,
  type Project,
} from '@src/lib/projectSession/next/types'
import { WorkspaceSelectionContext } from '@src/lib/workspaces/WorkspacePicker'
import { homeSidebarItemsFacet } from '@src/registry/contracts/homeSidebar'
import { projectExplorerProjectMenuItemsFacet } from '@src/registry/contracts/projectExplorer'

export default factory({
  dependencies: { cloud },
  create: ({ cloud: { cloudStorageService } }) => {
    if (isDesktop()) return { items: [] }

    function canOpen(id: string | undefined, path: string, versionId?: string) {
      return (
        !!id &&
        REGEXP_UUIDV4.test(id) &&
        (!!versionId || cloudStorageService.current.value?.pathFor(id) === path)
      )
    }
    function canOpenProject(project: Project) {
      return canOpen(
        cloudProjectId(project),
        project.contents.path,
        project.version?.versionId
      )
    }
    function DesktopHeaderItem() {
      useSignals()
      const session = useContext(ProjectHeaderSessionContext)?.session
      if (!session || session.signal.aborted) return null
      const project = session.project.value
      return createElement(DesktopAppButton, {
        project: canOpenProject(project) ? project : undefined,
      })
    }
    function HomeDesktopHeaderItem() {
      const workspace = useContext(WorkspaceSelectionContext)?.workspace
      if ((workspace?.globalId ?? workspace?.id) !== 'home.dashboard')
        return null
      return createElement(DesktopAppButton)
    }

    return {
      items: [
        contribute(appHeaderEndItemsFacet, () => ({
          id: 'project.desktop',
          requires: projectHeaderControls,
          workspacePlacement: 'end' as const,
          order: 120,
          Component: DesktopHeaderItem,
        })),
        contribute(appHeaderEndItemsFacet, () => ({
          id: 'home.desktop',
          workspacePlacement: 'end' as const,
          order: 120,
          Component: HomeDesktopHeaderItem,
        })),
        contribute(projectMenuItemsFacet, () => ({
          id: 'project.desktop.open',
          group: 'navigation' as const,
          order: 19,
          isVisible: (session) => canOpenProject(session.project.value),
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
