import { observations as cloud } from '@src/lib/cloudProjects/registry/contract'
import { REGEXP_UUIDV4 } from '@src/lib/constants'
import { isDesktop } from '@src/lib/isDesktop'
import {
  DownloadDesktopMenuItem,
  ExportProjectMenuItem,
  ImportProjectMenuItem,
  OpenDesktopMenuItem,
  ProjectSettingsMenuItem,
  RevealProjectMenuItem,
} from '@src/lib/projectSession/next/ProjectActionMenuItems'
import {
  type ProjectMenuItem,
  projectMenuItemsFacet,
} from '@src/lib/projectSession/next/projectMenu'
import { canRevealPathInFileExplorer } from '@src/lib/revealInFileExplorer'
import { observations as files } from '@src/registry/contracts/fileOperations'
import { contribute, factory } from 'plankton'

/** Project actions use session-bound adapters, rather than the legacy current-project controller. */
export const projectMenuActions = factory({
  dependencies: { files, cloud },
  create: ({ files, cloud }) => ({
    items: (
      [
        {
          id: 'project.settings',
          group: 'settings',
          Component: ProjectSettingsMenuItem,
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
          Component: ImportProjectMenuItem,
        },
        {
          id: 'project.archive',
          group: 'files',
          order: 30,
          Component: ExportProjectMenuItem,
        },
        {
          id: 'project.desktop.open',
          group: 'navigation',
          order: 19,
          Component: OpenDesktopMenuItem,
          isVisible: (session) => {
            const project = session.project.value
            const id = project.storage?.projectId
            return (
              !isDesktop() &&
              !!id &&
              REGEXP_UUIDV4.test(id) &&
              cloud.cloudStorageService.current.value?.pathFor(id) ===
                project.contents.path
            )
          },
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
  }),
})
