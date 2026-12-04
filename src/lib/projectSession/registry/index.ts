import { ActiveFileBreadcrumb } from '@src/lib/projectSession/next/ActiveFileBreadcrumb'
import {
  createProjectHistory,
  projectHistoryService,
  type ProjectHistory,
} from '@src/lib/projectSession/next/history'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { appHeaderStartItemsFacet } from '@src/registry/contracts/appHeader'
import { createElement, lazy, Suspense } from 'react'
import type { AppHeaderItemProps } from '@src/registry/contracts/appHeader'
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
  projectBreadcrumbItemsFacet,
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

const ProjectHistoryHeaderItem = lazy(() =>
  import('@src/lib/projectSession/next/ProjectHistoryHeaderItem').then(
    ({ ProjectHistoryHeaderItem }) => ({ default: ProjectHistoryHeaderItem })
  )
)
function HistoryHeader(props: AppHeaderItemProps) {
  if (props.context.type !== 'project') return null
  return createElement(
    Suspense,
    { fallback: null },
    createElement(ProjectHistoryHeaderItem, props)
  )
}

const id = 'project-session-next-extension'
export const createProjectSessionExtension = (
  files: Factory<{
    operations: FileOperationsRegistryService
  }> = fileOperationsExtension
) =>
  withProjectShellFeature(
    defineFactory({
      dependencies: { files },
      key: id,
      create: ({ files }) => {
        const service = createProjectSessionService(files.operations)
        const histories = new WeakMap<OpenProjectSession, ProjectHistory>()
        const forSession = (opening: OpenProjectSession) => {
          const existing = histories.get(opening)
          if (existing) return existing
          const history = createProjectHistory(opening.signal)
          histories.set(opening, history)
          return history
        }
        return {
          items: [
            provide(projectSessionService, service),
            provide(projectHistoryService, { forSession }),
            contribute(appHeaderStartItemsFacet, () => ({
              id: 'project.history',
              order: 30,
              Component: HistoryHeader,
            })),
            contribute(projectBreadcrumbItemsFacet, () => ({
              id: 'project.active-file',
              Component: ActiveFileBreadcrumb,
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
  createProjectSessionExtension(),
  withProjectShellFeature(projectSourcesExtension, 'project-sources'),
]
