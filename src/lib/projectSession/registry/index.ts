import legacyProjectSession from '@src/lib/projectSession/registry/legacy'
import { useSignals } from '@preact/signals-react/runtime'
import { createElement, useContext } from 'react'
import { appHeaderStartItemsFacet } from '@src/lib/appHeader/registry/contract'
import { ProjectHeaderSessionContext } from '@src/lib/projectSession/next/headerContext'
import { ProjectSessionMenu } from '@src/lib/projectSession/next/ProjectSessionMenu'
import { observe } from '@src/registry/inputs'
import { projectMenuCommands } from '@src/lib/projectSession/registry/menuCommands'
import { projectMenuActions } from '@src/lib/projectSession/registry/projectMenu'
import { projectRouteCommands } from '@src/lib/projectSession/registry/routeCommands'
import projectSourcesExtension from '@src/lib/projectSession/registry/sources'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { ProjectHomeMenuItem } from '@src/lib/projectSession/next/ProjectHomeMenuItem'
import {
  projectMenuItemsFacet,
  type ProjectMenuItem,
} from '@src/lib/projectSession/next/projectMenu'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import { fileOperationsExtension } from '@src/registry/extensions/fileOperations'
import {
  factory as defineFactory,
  contribute,
  provide,
  type Factory,
} from 'plankton'

const id = 'project-session-next-extension'
export const createProjectSessionExtension = (
  files: Factory<{
    operations: FileOperationsRegistryService
  }> = fileOperationsExtension
) =>
  withProjectShellFeature(
    defineFactory({
      dependencies: { files, menuItems: observe(projectMenuItemsFacet) },
      key: id,
      create: ({ files, menuItems }) => {
        const service = createProjectSessionService(files.operations)
        function ProjectMenuHeaderItem() {
          const session = useContext(ProjectHeaderSessionContext)
          useSignals()
          if (!session || service.currentSession.value !== session) return null
          return createElement(ProjectSessionMenu, {
            session,
            items: menuItems.value,
          })
        }
        return {
          items: [
            provide(projectSessionService, service),
            contribute(appHeaderStartItemsFacet, () => ({
              id: 'project-session.menu',
              order: 0,
              Component: ProjectMenuHeaderItem,
            })),
            projectRouteCommands(service),
            projectMenuActions,
            projectMenuCommands,
            contribute(
              projectMenuItemsFacet,
              (): ProjectMenuItem => ({
                id: 'project.home',
                group: 'navigation',
                order: 1000,
                Component: ProjectHomeMenuItem,
              })
            ),
          ],
          dispose: service.closeProject,
        }
      },
    }),
    id
  )

export default [
  legacyProjectSession,
  createProjectSessionExtension(),
  withProjectShellFeature(projectSourcesExtension, 'project-sources'),
]
