import { observations as catalogObservations } from '@src/lib/projectLibraries/registry/catalog'
import { PATHS } from '@src/lib/navigation/paths'
import { createProjectLibraries } from '@src/lib/projectLibraries/service'
import { projectLibrariesService } from '@src/lib/projectLibraries/registry/contract'
import { observations as projectSessionObservations } from '@src/registry/contracts/projectSession'
import { observations as routerObservations } from '@src/lib/navigation/registry/contract'
import { observations as settingsObservations } from '@src/registry/contracts/settings'
import { factory as defineFactory, provide, type Factory } from 'plankton'

/** Resolve dependencies when used so library discovery does not eagerly open a session. */
export default function projectLibrariesRegistryService(
  waitForDirectoryProjects: (
    path: string,
    mode: 'current' | 'refresh'
  ) => Promise<void>
) {
  return defineFactory({
    dependencies: {
      projectSession: projectSessionObservations,
      settings: settingsObservations,
      catalog: catalogObservations,
      router: routerObservations,
    },
    key: 'project-libraries.service',
    create: ({
      projectSession: projectSessionInputs,
      settings: settingsInputs,
      catalog,
      router: routerInputs,
    }) => ({
      items: [
        provide(
          projectLibrariesService,
          createProjectLibraries({
            getProject: () =>
              projectSessionInputs.projectSession.current.value?.getProject(),
            getLibraries: () =>
              settingsInputs.settingsService.required().current.value.app
                .libraries.current,
            getDefaultProjectName: () =>
              settingsInputs.settingsService.required().get().projects
                .defaultProjectName.current,
            getEntries: () => catalog.projectCatalogEntriesFacet.value,
            waitForDirectoryProjects,
            refreshProject: () =>
              projectSessionInputs.projectSession.required().refreshProject(),
            navigateHome: () =>
              routerInputs.routerService.required().navigate(PATHS.HOME),
          })
        ),
      ],
    }),
  }) satisfies Factory
}
