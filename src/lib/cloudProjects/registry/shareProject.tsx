import { useSignals } from '@preact/signals-react/runtime'
import { apiProjectLibraryId } from '@src/lib/cloudProjects/apiProjectLibraries'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { ShareProjectButton } from '@src/lib/cloudProjects/ShareProjectButton'
import { CLOUD_PROJECT_LIBRARY_TYPE } from '@src/lib/projectLibraries'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { PATHS } from '@src/lib/routePaths'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { authService } from '@src/lib/auth/registry/contract'
import { projectLibraryTypesFacet } from '@src/registry/contracts/projectLibraries'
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
      router: observeService(routerService),
      runtime: observeService(runtimeService),
    },
    create: ({ auth, cloud, libraries, nextSession, router, runtime }) => {
      function ShareProjectHeaderItem() {
        useSignals()
        const pathname = router.current.value?.location.value.pathname
        const onProjectRoute = pathname?.startsWith(`${PATHS.PROJECT}/`)
        const onLocalRoute = pathname?.startsWith(`${PATHS.LOCAL}/`)
        if (!onProjectRoute && !onLocalRoute) return null

        const account = auth.current.value
        const organization = account?.organization.current.value
        if (!account?.isLoggedIn.value || !organization) return null

        const cloudStorage = cloud.current.value
        const appUrl = runtime.current.value?.current.value.appUrl
        const nextProject = nextSession.current.value?.currentProject.value
        let projectId: string | undefined
        let localProjectPath: string | undefined
        if (onProjectRoute && nextProject?.storage?.type === 'cloud') {
          projectId = nextProject.storage.projectId
        } else if (onLocalRoute && !nextProject?.storage) {
          localProjectPath = nextProject?.contents.path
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
            workspacePlacement: 'end' as const,
            order: 110,
            Component: ShareProjectHeaderItem,
          })),
        ],
      }
    },
  })
}
