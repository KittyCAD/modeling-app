import { homePreview } from '@src/lib/projectSession/registry/homePreview'
import { ModelingHeaderTools } from '@src/lib/projectSession/next/ModelingHeaderTools'
import {
  createProjectHistory,
  projectHistoryService,
  type ProjectHistory,
} from '@src/lib/projectSession/next/history'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { editorsService } from '@src/lib/editors/registry/contract'
import {
  keymapService,
  keymapScopesFacet,
} from '@src/registry/contracts/keymap'
import legacyProjectSession from '@src/lib/projectSession/registry/legacy'
import { useSignals } from '@preact/signals-react/runtime'
import { createElement, useContext, lazy, Suspense } from 'react'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { ProjectHeaderSessionContext } from '@src/lib/projectSession/next/headerContext'
import { ProjectSessionMenu } from '@src/lib/projectSession/next/ProjectSessionMenu'
import { observe, observeService } from '@src/registry/inputs'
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

const ProjectHistoryHeaderItem = lazy(() =>
  import('@src/lib/projectSession/next/ProjectHistoryHeaderItem').then(
    ({ ProjectHistoryHeaderItem }) => ({ default: ProjectHistoryHeaderItem })
  )
)
const id = 'project-session-next-extension'
export const createProjectSessionExtension = (
  files: Factory<{
    operations: FileOperationsRegistryService
  }> = fileOperationsExtension
) =>
  withProjectShellFeature(
    defineFactory({
      dependencies: {
        homePreview,
        editors: observeService(editorsService),
        save: observeService(editorSaveService),
        keymap: observeService(keymapService),
        scopes: observe(keymapScopesFacet),
        files,
        menuItems: observe(projectMenuItemsFacet),
      },
      key: id,
      create: ({
        homePreview,
        editors,
        save,
        keymap,
        scopes,
        files,
        menuItems,
      }) => {
        const service = createProjectSessionService(files.operations)
        const histories = new WeakMap<OpenProjectSession, ProjectHistory>()
        const forSession = (opening: OpenProjectSession) => {
          const existing = histories.get(opening)
          if (existing) return existing
          const history = createProjectHistory(opening.signal, homePreview)
          histories.set(opening, history)
          return history
        }
        function HistoryHeader() {
          useSignals()
          const session = useContext(ProjectHeaderSessionContext)?.session
          if (!session || service.currentSession.value !== session) return null
          return createElement(
            Suspense,
            { fallback: null },
            createElement(ProjectHistoryHeaderItem, {
              session,
              history: forSession(session),
              editors: editors.current.value,
              save: save.current.value,
              keymap: keymap.current.value,
              keymapScopes: scopes.value,
            })
          )
        }
        function ProjectMenuHeaderItem() {
          const header = useContext(ProjectHeaderSessionContext)
          const session = header?.session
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
            contribute(appHeaderEndItemsFacet, () => ({
              id: 'project-session.menu',
              order: 0,
              Component: ProjectMenuHeaderItem,
            })),
            contribute(appHeaderEndItemsFacet, () => ({
              id: 'project-session.modeling-tools',
              order: 20,
              Component: function ActiveModelingTools() {
                useSignals()
                const header = useContext(ProjectHeaderSessionContext)
                return header && header.session === service.currentSession.value
                  ? createElement(ModelingHeaderTools)
                  : null
              },
            })),
            provide(projectHistoryService, { forSession }),
            contribute(appHeaderEndItemsFacet, () => ({
              id: 'project-session.history',
              order: 30,
              Component: HistoryHeader,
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
