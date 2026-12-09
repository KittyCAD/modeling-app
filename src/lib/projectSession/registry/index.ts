import legacyProjectSession from '@src/lib/projectSession/registry/legacy'
import { useSignals } from '@preact/signals-react/runtime'
import { createElement } from 'react'
import { ProjectSessionMenu } from '@src/lib/projectSession/next/ProjectSessionMenu'
import { observe } from '@src/registry/inputs'
import { projectMenuCommands } from '@src/lib/projectSession/registry/menuCommands'
import { projectMenuActions } from '@src/lib/projectSession/registry/projectMenu'
import { projectRouteCommands } from '@src/lib/projectSession/registry/routeCommands'
import projectSourcesExtension from '@src/lib/projectSession/registry/sources'
import {
  projectSessionService,
  type OpenProjectSession,
} from '@src/lib/projectSession/next/contract'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { ProjectHomeMenuItem } from '@src/lib/projectSession/next/ProjectHomeMenuItem'
import {
  projectMenuItemsFacet,
  projectSessionMenuService,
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
        function Menu({ session }: { session: OpenProjectSession }) {
          useSignals()
          if (service.currentSession.value !== session) return null
          return createElement(ProjectSessionMenu, {
            session,
            items: menuItems.value,
          })
        }
        return {
          items: [
            provide(projectSessionService, service),
            provide(projectSessionMenuService, { Component: Menu }),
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
