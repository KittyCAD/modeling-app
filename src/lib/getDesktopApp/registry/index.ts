import { useSignals } from '@preact/signals-react/runtime'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { accountMenuLinksFacet } from '@src/lib/auth/registry/contract'
import { observations as cloudProjectsObservations } from '@src/lib/cloudProjects/registry/contract'
import { deferOperation } from '@src/lib/commands/operation'
import { REGEXP_UUIDV4 } from '@src/lib/constants'
import { isDesktop } from '@src/lib/isDesktop'
import {
  type OpenProjectSession,
  projectSessionService,
} from '@src/lib/projectSession/next/contract'
import {
  ProjectHeaderSessionContext,
  projectHeaderControls,
} from '@src/lib/projectSession/next/headerContext'
import {
  commandsFacet,
  GLOBAL_COMMAND_SCOPES,
} from '@src/registry/contracts/commands'
import { homeSidebarItemsFacet } from '@src/registry/contracts/homeSidebar'
import { projectExplorerProjectMenuItemsFacet } from '@src/registry/contracts/projectExplorer'
import { observeService } from '@src/registry/inputs'
import { contribute, factory, type InputOf } from 'plankton'
import { createElement, useContext } from 'react'
import {
  DesktopAppButton,
  desktopDownloadUrl,
  HomeGetDesktopApp,
  OPEN_IN_DESKTOP_APP,
  openInDesktopApp,
  ProjectMenuGetDesktopApp,
  ProjectMenuOpenInDesktopApp,
  projectDesktopUrl,
} from '@src/lib/getDesktopApp/GetDesktopApp'

const isWeb = () => !isDesktop()
const getDesktopAppExtension = [
  contribute(
    homeSidebarItemsFacet,
    () =>
      ({
        id: 'get-desktop-app.home-sidebar',
        order: 100,
        isVisible: isWeb,
        Component: HomeGetDesktopApp,
      }) satisfies InputOf<typeof homeSidebarItemsFacet>,
    {
      key: 'get-desktop-app.home-sidebar',
    }
  ),
  contribute(
    projectExplorerProjectMenuItemsFacet,
    () =>
      ({
        id: 'get-desktop-app.project-menu',
        order: 20,
        placement: 'footer' as const,
        isVisible: isWeb,
        Component: ProjectMenuGetDesktopApp,
      }) satisfies InputOf<typeof projectExplorerProjectMenuItemsFacet>,
    {
      key: 'get-desktop-app.project-menu',
    }
  ),
  factory({
    dependencies: { cloud: cloudProjectsObservations },
    create: ({ cloud: { cloudStorageService } }) => ({
      items: [
        contribute(projectExplorerProjectMenuItemsFacet, () => ({
          id: 'open-desktop-app.project-menu',
          order: 19,
          placement: 'footer' as const,
          isVisible: ({ project, projectPath }) => {
            const id = project.cloudProjectId
            return (
              isWeb() &&
              !!id &&
              REGEXP_UUIDV4.test(id) &&
              cloudStorageService.current.value?.pathFor(id) === projectPath
            )
          },
          Component: ProjectMenuOpenInDesktopApp,
        })),
      ],
    }),
  }),
  factory({
    dependencies: {
      cloud: cloudProjectsObservations,
      projects: observeService(projectSessionService),
    },
    create: ({ cloud: { cloudStorageService }, projects }) => {
      if (!isWeb()) return { items: [] }
      const currentSession = () => projects.current.value?.currentSession.value
      const hrefFor = (session: OpenProjectSession | undefined) =>
        projectDesktopUrl(session, cloudStorageService.current.value?.root)

      function DesktopHeaderItem() {
        useSignals()
        const href = hrefFor(useContext(ProjectHeaderSessionContext)?.session)
        return href ? createElement(DesktopAppButton, { href }) : null
      }

      return {
        items: [
          contribute(accountMenuLinksFacet, () => ({
            label: 'Download desktop app',
            href: desktopDownloadUrl(),
            icon: 'download' as const,
          })),
          contribute(appHeaderEndItemsFacet, () => ({
            id: 'project.desktop',
            requires: projectHeaderControls,
            workspacePlacement: 'end' as const,
            order: 120,
            Component: DesktopHeaderItem,
          })),
          contribute(commandsFacet, () => {
            const session = currentSession()
            const href = hrefFor(session)
            if (!href) return
            return {
              name: OPEN_IN_DESKTOP_APP,
              description:
                'Open this project or version in Zoo Design Studio for desktop',
              icon: 'desktop',
              groupId: 'projects',
              scopes: GLOBAL_COMMAND_SCOPES,
              needsReview: false,
              operation: deferOperation(() => {
                if (currentSession() !== session || hrefFor(session) !== href)
                  return new Error('The project is no longer active.')
                openInDesktopApp(href)
              }),
            } satisfies InputOf<typeof commandsFacet>
          }),
        ],
      }
    },
  }),
]
export default getDesktopAppExtension
