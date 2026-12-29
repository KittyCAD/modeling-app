import { findHomeProjectByPath } from '@src/lib/homeProjects'
import { observations as homeProjects } from '@src/registry/contracts/homeProjects'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { useSignals } from '@preact/signals-react/runtime'
import { createElement } from 'react'
import { observations as cloud } from '@src/lib/cloudProjects/registry/contract'
import { projectDesktopUrl } from '@src/lib/getDesktopApp/GetDesktopApp'
import { isDesktop } from '@src/lib/isDesktop'
import {
  ConvertProjectMenuItem,
  DownloadDesktopMenuItem,
  ExportProjectMenuItem,
  ImportProjectMenuItem,
  OpenDesktopMenuItem,
  ProjectSettingsMenuItem,
  RenameProjectMenuItem,
  RevealProjectMenuItem,
} from '@src/lib/projectSession/next/ProjectActionMenuItems'
import {
  type ProjectMenuItem,
  type ProjectMenuItemProps,
  projectMenuItemsFacet,
} from '@src/lib/projectSession/next/projectMenu'
import { canRevealPathInFileExplorer } from '@src/lib/revealInFileExplorer'
import { observations as files } from '@src/registry/contracts/fileOperations'
import { contribute, factory } from 'plankton'
import { commandSystemService } from '@src/registry/contracts/commands'
import {
  findKeymapItemForCommand,
  keymapScopesFacet,
  keymapService,
} from '@src/registry/contracts/keymap'
import { routerService } from '@src/lib/navigation/registry/contract'
import { observe, observeService } from '@src/registry/inputs'
import {
  PROJECT_ARCHIVE_COMMAND,
  PROJECT_IMPORT_COMMAND,
} from '@src/lib/projectSession/registry/menuCommands'

/** Project actions use session-bound adapters, rather than the legacy current-project controller. */
export const projectMenuActions = factory({
  dependencies: {
    homeProjects,
    files,
    cloud,
    commands: observeService(commandSystemService),
    router: observeService(routerService),
    keymap: observeService(keymapService),
    scopes: observe(keymapScopesFacet),
  },
  create: ({
    homeProjects,
    files,
    cloud,
    commands,
    router,
    keymap,
    scopes,
  }) => {
    const shortcut = (id: string) => {
      const service = keymap.current.value
      return (
        service &&
        findKeymapItemForCommand(
          service.keymap.value,
          id,
          service.getCurrentScopes(),
          scopes.value
        )?.keystrokes
      )
    }
    function renameTarget(session: OpenProjectSession) {
      const project = findHomeProjectByPath(
        homeProjects.homeProjectEntriesFacet.value,
        session.project.value.contents.path
      )
      return project &&
        homeProjects.homeProjectActionsService.current.value?.canRename(project)
        ? project
        : undefined
    }
    function Rename(props: ProjectMenuItemProps) {
      useSignals()
      const target = renameTarget(props.session)
      if (!target) return null
      return createElement(RenameProjectMenuItem, {
        ...props,
        projectId: target.id,
        commands: commands.required,
      })
    }
    function Settings(props: ProjectMenuItemProps) {
      useSignals()
      return createElement(ProjectSettingsMenuItem, {
        ...props,
        router: router.required,
        keystrokes: shortcut('zds.settings.open'),
      })
    }
    function Import(props: ProjectMenuItemProps) {
      useSignals()
      return createElement(ImportProjectMenuItem, {
        ...props,
        commands: commands.required,
        keystrokes: shortcut(PROJECT_IMPORT_COMMAND.id),
      })
    }
    function Archive(props: ProjectMenuItemProps) {
      useSignals()
      return createElement(ExportProjectMenuItem, {
        ...props,
        commands: commands.required,
        keystrokes: shortcut(PROJECT_ARCHIVE_COMMAND.id),
      })
    }
    return {
      items: (
        [
          {
            id: 'project.rename',
            group: 'settings',
            order: -10,
            Component: Rename,
            isVisible: (session) => !!renameTarget(session),
          },
          {
            id: 'project.settings',
            group: 'settings',
            Component: Settings,
          },
          {
            id: 'project.reveal',
            group: 'project',
            Component: RevealProjectMenuItem,
            isVisible: (session) =>
              canRevealPathInFileExplorer(
                session.project.value.contents.path,
                files.fileOperationsMountsFacet.value
              ),
          },
          {
            id: 'project.import',
            group: 'files',
            order: 10,
            Component: Import,
          },
          {
            id: 'project.convert',
            group: 'files',
            order: 15,
            Component: (props) =>
              createElement(ConvertProjectMenuItem, {
                ...props,
                commands: commands.required,
              }),
          },
          {
            id: 'project.archive',
            group: 'files',
            order: 30,
            Component: Archive,
          },
          {
            id: 'project.desktop.open',
            group: 'navigation',
            order: 19,
            Component: OpenDesktopMenuItem,
            isVisible: (session) =>
              !isDesktop() &&
              !!projectDesktopUrl(
                session,
                cloud.cloudStorageService.current.value?.root
              ),
          },
          {
            id: 'project.desktop.download',
            group: 'navigation',
            order: 20,
            Component: DownloadDesktopMenuItem,
            isVisible: () => !isDesktop(),
          },
        ] satisfies ProjectMenuItem[]
      ).map((item) =>
        contribute(projectMenuItemsFacet, (): ProjectMenuItem => item)
      ),
    }
  },
})
