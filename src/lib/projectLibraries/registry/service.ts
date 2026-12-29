import { knownProjects } from '@src/lib/knownProjects/registry'
import { computed } from '@preact/signals-core'
import { projectLibrariesFromSettings } from '@src/lib/projectLibraries'
import { createLibraryProjectOperations } from '@src/lib/projectLibraries/projectOperations'
import { observations as openings } from '@src/lib/projectSession/next/contract'
import { observations as files } from '@src/registry/contracts/fileOperations'
import { observe } from '@src/registry/inputs'
import { observations as catalogObservations } from '@src/lib/projectLibraries/registry/catalog'
import { PATHS } from '@src/lib/navigation/paths'
import { createDirectoryProjectSelection } from '@src/lib/projectLibraries/service'
import {
  projectLibrariesService,
  projectLibraryTypesFacet,
} from '@src/lib/projectLibraries/registry/contract'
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
      owner: knownProjects,
      openings,
      files,
      types: observe(projectLibraryTypesFacet),
      projectSession: projectSessionObservations,
      settings: settingsObservations,
      catalog: catalogObservations,
      router: routerObservations,
    },
    key: 'project-libraries.service',
    create: ({
      owner,
      openings,
      files,
      types,
      projectSession: projectSessionInputs,
      settings: settingsInputs,
      catalog,
      router: routerInputs,
    }) => {
      const getSession = () => projectSessionInputs.projectSession.current.value
      const getEntries = () => catalog.projectCatalogEntriesFacet.value
      const configured = computed(() => {
        const settings =
          settingsInputs.settingsService.current.value?.current.value
        return settings
          ? projectLibrariesFromSettings(
              settings.app.libraries.current,
              types.value
            )
          : []
      })
      return {
        items: [
          provide(
            projectLibrariesService,
            Object.assign(
              createDirectoryProjectSelection({
                getProject: () => getSession()?.getProject(),
                getLibraries: () =>
                  settingsInputs.settingsService.required().current.value.app
                    .libraries.current,
                getDefaultProjectName: () =>
                  settingsInputs.settingsService.required().get().projects
                    .defaultProjectName.current,
                waitForDirectoryProjects,
                refreshProject: () =>
                  projectSessionInputs.projectSession
                    .required()
                    .refreshProject(),
                navigateHome: () =>
                  routerInputs.routerService.required().navigate(PATHS.HOME),
              }),
              {
                captureOwner: () => {
                  const captured = owner.peek()
                  return () => captured === owner.peek()
                },
              },
              createLibraryProjectOperations({
                getOwner: () => owner.peek(),
                getSession,
                getEntries,
                getConfiguredProjectLibraries: () => configured.value,
                getTypes: () => types.value,
                getOpenings: () => openings.projectSessionService.current.value,
                getFiles: () => files.fileOperationsService.required(),
              })
            )
          ),
        ],
      }
    },
  }) satisfies Factory
}
