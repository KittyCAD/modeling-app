import { useSignals } from '@preact/signals-react/runtime'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { desktopDownloadUrl } from '@src/lib/appVersion'
import { accountMenuLinksFacet } from '@src/lib/auth/registry/contract'
import { observations as cloudProjectsObservations } from '@src/lib/cloudProjects/registry/contract'
import { deferOperation } from '@src/lib/commands/operation'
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
  type ProjectMenuItem,
  projectMenuItemsFacet,
} from '@src/lib/projectSession/next/projectMenu'
import {
  commandsFacet,
  GLOBAL_COMMAND_SCOPES,
} from '@src/registry/contracts/commands'
import { observeService } from '@src/registry/inputs'
import { contribute, factory, type InputOf } from 'plankton'
import { createElement, useContext } from 'react'
import {
  DesktopAppButton,
  DesktopMenuItem,
  OPEN_IN_DESKTOP_APP,
  openInDesktopApp,
  projectDesktopUrl,
} from '@src/lib/getDesktopApp/GetDesktopApp'

const getDesktopAppExtension = factory({
  dependencies: {
    cloud: cloudProjectsObservations,
    projects: observeService(projectSessionService),
  },
  create: ({ cloud: { cloudStorageService }, projects }) => {
    if (isDesktop()) return { items: [] }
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
        contribute(
          projectMenuItemsFacet,
          (): ProjectMenuItem => ({
            id: 'project.desktop.open',
            group: 'navigation',
            order: 19,
            isVisible: (session) => !!hrefFor(session),
            Component: (props) =>
              createElement(DesktopMenuItem, { ...props, hrefFor }),
          })
        ),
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
})
export default getDesktopAppExtension
