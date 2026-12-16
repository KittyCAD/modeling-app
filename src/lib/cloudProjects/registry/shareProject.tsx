import { useSignals } from '@preact/signals-react/runtime'
import { apiProjectLibraryId } from '@src/lib/cloudProjects/apiProjectLibraries'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { ShareProjectButton } from '@src/lib/cloudProjects/ShareProjectButton'
import { CLOUD_PROJECT_LIBRARY_TYPE } from '@src/lib/projectLibraries'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { PATHS } from '@src/lib/routePaths'
import {
  appHeaderEndItemsFacet,
  type AppHeaderItemProps,
} from '@src/lib/appHeader/registry/contract'
import { authService } from '@src/lib/auth/registry/contract'
import { projectLibraryTypesFacet } from '@src/registry/contracts/projectLibraries'
import { projectSession } from '@src/registry/contracts/projectSession'
import { routerService } from '@src/registry/contracts/router'
import { runtimeService } from '@src/registry/contracts/runtime'
import { observe, observeService } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'

export default function shareProject(
  getMoveAction: (projectId: string) => (() => void) | undefined
) {
  return factory({
    key: 'cloud-projects.share-project',
    dependencies: {
      auth: observeService(authService),
      cloud: observeService(cloudStorageService),
      libraries: observe(projectLibraryTypesFacet),
      nextSession: observeService(projectSessionService),
      legacySession: observeService(projectSession),
      router: observeService(routerService),
      runtime: observeService(runtimeService),
    },
    create: ({
      auth,
      cloud,
      libraries,
      nextSession,
      legacySession,
      router,
      runtime,
    }) => {
      function ShareProjectHeaderItem({ className }: AppHeaderItemProps) {
        useSignals()
        const pathname = router.current.value?.location.value.pathname
        const onProjectRoute = pathname?.startsWith(`${PATHS.PROJECT}/`)
        const onFileRoute = pathname?.startsWith(`${PATHS.FILE}/`)
        const onLocalRoute = pathname?.startsWith(`${PATHS.LOCAL}/`)
        if (!onProjectRoute && !onFileRoute && !onLocalRoute) return null

        const account = auth.current.value
        const organization = account?.organization.current.value
        if (!account?.isLoggedIn.value || !organization) return null

        const cloudStorage = cloud.current.value
        const appUrl = runtime.current.value?.current.value.appUrl
        const nextProject = nextSession.current.value?.currentProject.value
        const project =
          legacySession.current.value?.project.value?.projectIORefSignal.value
        let projectId: string | undefined
        let localProjectPath: string | undefined
        if (onProjectRoute && nextProject?.storage?.type === 'cloud') {
          projectId = nextProject.storage.projectId
        } else if (onLocalRoute && !nextProject?.storage) {
          localProjectPath = nextProject?.contents.path
        } else if (onFileRoute && project) {
          if (
            project.cloudProjectId &&
            project.path === cloudStorage?.pathFor(project.cloudProjectId)
          ) {
            projectId = project.cloudProjectId
          } else {
            localProjectPath = project.path
          }
        }

        const sharing =
          cloudStorage && projectId && appUrl
            ? {
                projectId,
                url: new URL(
                  `${PATHS.PROJECT}/${encodeURIComponent(projectId)}`,
                  appUrl
                ).href,
                getProjectSharingInfo: cloudStorage.getProjectSharingInfo,
              }
            : undefined
        const projectKey = sharing?.url ?? localProjectPath
        const cloudLibraries = libraries.value.get(
          CLOUD_PROJECT_LIBRARY_TYPE
        )?.libraries
        return (
          <ShareProjectButton
            key={
              projectKey
                ? `${projectKey}:${account.user.value?.id ?? ''}`
                : undefined
            }
            triggerClassName={onFileRoute ? undefined : className}
            projectKey={projectKey}
            sharing={sharing}
            getMoveAction={getMoveAction}
            organization={organization}
            getLibraryTitle={(libraryId) =>
              cloudLibraries?.find(
                (library) =>
                  library.id === apiProjectLibraryId(libraryId) &&
                  !library.hiddenByDefault
              )?.title
            }
          />
        )
      }

      return {
        items: [
          contribute(appHeaderEndItemsFacet, () => ({
            id: 'project.share',
            order: 110,
            Component: ShareProjectHeaderItem,
          })),
        ],
      }
    },
  })
}
