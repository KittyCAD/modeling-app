import { replyInterpretersFacet } from '@src/lib/zookeeper/next/registry/contract'
import { fileReply } from '@src/lib/projectSession/fileReply'
import { projectWorkspaceController } from '@src/lib/projectSession/next/projectWorkspaceController'
import { loadProject } from '@src/lib/projectSession/registry/loadProject'
import { launchFacet } from '@src/lib/navigation/registry/launch'
import { fileLaunch } from '@src/lib/projectSession/registry/launch'
import { scopeAddressFacet } from '@src/lib/workspaces/registry/scopeAddresses'
import { localAddress } from '@src/lib/projectSession/registry/localAddress'
import { registerScope } from '@src/lib/workspaces/registry/tabScopes'
import { projectScope } from '@src/lib/projectSession/registry/projectScope'
import { projectCommandsHidden } from '@src/lib/workspaces/registry/projectCommands'
import { settingsService } from '@src/registry/contracts/settings'
import {
  createProjectHistory,
  projectHistoryService,
  type ProjectHistory,
} from '@src/lib/projectSession/next/history'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { effect, untracked } from '@preact/signals-core'
import { watchLocalFiles } from '@src/lib/projectSession/next/watchLocalFiles'
import { isPathWithinFileExplorerEntry } from '@src/components/Explorer/utils'
import {
  editorReadOnlyPoliciesFacet,
  editorsService,
} from '@src/lib/editors/registry/contract'
import { pendingFileRemovals } from '@src/lib/projectSession/next/pendingFileRemovals'
import {
  keymapService,
  keymapScopesFacet,
} from '@src/registry/contracts/keymap'
import legacyProjectSession from '@src/lib/projectSession/registry/legacy'
import { useSignals } from '@preact/signals-react/runtime'
import { createElement, useContext, lazy, Suspense } from 'react'
import { SaveFeedback } from '@src/lib/save/SaveFeedback'
import {
  appHeaderEndItemsFacet,
  type AppHeaderItemProps,
  appHeaderStartItemsFacet,
} from '@src/lib/appHeader/registry/contract'
import {
  ProjectHeaderSessionContext,
  projectHeaderControls,
} from '@src/lib/projectSession/next/headerContext'
import { observe, observeService } from '@src/registry/inputs'
import { projectMenuCommands } from '@src/lib/projectSession/registry/menuCommands'
import { projectMenuActions } from '@src/lib/projectSession/registry/projectMenu'
import { projectRouteCommands } from '@src/lib/projectSession/registry/routeCommands'
import projectSourcesExtension from '@src/lib/projectSession/registry/sources'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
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

const ProjectSessionMenu = lazy(async () => ({
  default: (await import('@src/lib/projectSession/next/ProjectSessionMenu'))
    .ProjectSessionMenu,
}))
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
  defineFactory({
    dependencies: {
      projectCommandsHidden,
      settings: observeService(settingsService),
      editors: observeService(editorsService),
      save: observeService(editorSaveService),
      keymap: observeService(keymapService),
      scopes: observe(keymapScopesFacet),
      files,
      menuItems: observe(projectMenuItemsFacet),
    },
    key: id,
    create: ({
      projectCommandsHidden,
      editors,
      save,
      keymap,
      scopes,
      files,
      menuItems,
      settings,
    }) => {
      const reloadSettings = () => {
        settings.current.value?.send({ type: 'reload.settings' })
      }
      const service = createProjectSessionService(files.operations)
      const histories = new WeakMap<OpenProjectSession, ProjectHistory>()
      const forSession = (opening: OpenProjectSession) => {
        const existing = histories.get(opening)
        if (existing) return existing
        const history = createProjectHistory(
          opening.signal,
          projectCommandsHidden
        )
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
            history: forSession(session),
            keymap: keymap.current.value,
            keymapScopes: scopes.value,
          })
        )
      }
      function LocalSaveStatus({ className }: AppHeaderItemProps) {
        useSignals()
        const header = useContext(ProjectHeaderSessionContext)
        const editor = header?.activeEditor
        const saver = save.current.value
        if (!editor || !saver || header.session.project.value.storage)
          return null
        const state = saver.state(editor).value
        if (!state.saving && !state.error) return null
        return createElement(SaveFeedback, {
          className,
          status: state.saving ? 'saving' : 'failed',
          onRetry: () => {
            void saver.save(editor)
          },
        })
      }
      function ProjectMenuHeaderItem() {
        const header = useContext(ProjectHeaderSessionContext)
        const session = header?.session
        useSignals()
        if (!session || service.currentSession.value !== session) return null
        return createElement(
          Suspense,
          { fallback: null },
          createElement(ProjectSessionMenu, {
            session,
            activeEditor: header.activeEditor,
            items: menuItems.value,
          })
        )
      }
      return {
        start: () =>
          effect(() => {
            const session = service.currentSession.value
            const editorService = editors.current.value
            const saving = save.current.value
            const electron = window.electron
            if (
              !session ||
              session.project.peek().storage ||
              !editorService ||
              !saving ||
              !electron?.watchFileOn
            )
              return
            return untracked(() =>
              watchLocalFiles(
                electron,
                session,
                service,
                editorService,
                saving,
                reloadSettings
              )
            )
          }),
        items: [
          registerScope(projectScope, loadProject, (inputs) =>
            projectWorkspaceController(inputs, service.currentSession.value)
          ),
          provide(projectSessionService, service),
          contribute(appHeaderEndItemsFacet, () => ({
            id: 'project-session.local-save',
            requires: projectHeaderControls,
            workspacePlacement: 'start' as const,
            order: 20,
            Component: LocalSaveStatus,
          })),
          contribute(editorReadOnlyPoliciesFacet, () => ({
            id: 'project-session.pending-file-removal',
            matches: '*' as const,
            readOnly: (opening: OpenProjectSession | undefined, src: string) =>
              !!opening &&
              pendingFileRemovals(opening).value.some(({ path }) =>
                isPathWithinFileExplorerEntry(src, path)
              ),
          })),
          contribute(appHeaderStartItemsFacet, () => ({
            id: 'project-session.menu',
            requires: projectHeaderControls,
            order: 0,
            Component: ProjectMenuHeaderItem,
          })),
          provide(projectHistoryService, { forSession }),
          contribute(appHeaderEndItemsFacet, () => ({
            id: 'project-session.history',
            requires: projectHeaderControls,
            workspacePlacement: 'start' as const,
            order: 9,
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
  })

export default [
  contribute(replyInterpretersFacet, () => fileReply),
  contribute(launchFacet, () => fileLaunch),
  contribute(scopeAddressFacet, () => localAddress),
  legacyProjectSession,
  createProjectSessionExtension(),
  projectSourcesExtension,
]
