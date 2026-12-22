import { useApp } from '@src/lib/boot'
import { selectCommand } from '@src/lib/commandUtils'
import { IMPORT_PROJECT_COMMAND } from '@src/lib/homeProjects/importProject'
import { PATHS } from '@src/lib/paths'
import {
  type ProjectLibrary,
  projectLibrariesFromSettings,
} from '@src/lib/projectLibraries'
import {
  getProjectLibraryCreateProjectOperation,
  projectLibraryTypesFacet,
} from '@src/registry/contracts/projectLibraries'
import { useCallback, useState } from 'react'
import { matchPath } from 'react-router-dom'
import { routerService } from '@src/registry/contracts/router'

export function useHomeLibraries() {
  const { registry, settings, commands } = useApp()
  const router = registry.required(routerService)
  const location = router.location.value
  const libraryRoute = matchPath(
    { path: PATHS.LIBRARY + '/:libraryId', end: false },
    location.pathname
  )
  const onHome = location.pathname === PATHS.HOME || !!libraryRoute
  const [localId, setLocalId] = useState<string>()
  const libraryId = onHome ? libraryRoute?.params.libraryId : localId
  const settingsValues = settings.useSettings()
  const librarySettings = settingsValues.app.libraries.current
  const projectLibraryTypes = registry.observe(projectLibraryTypesFacet).value
  // Saved libraries keep their order and win when providers contribute the same ID.
  const projectLibraries = projectLibrariesFromSettings(
    librarySettings,
    projectLibraryTypes
  ).map((library) => {
    const libraryType = projectLibraryTypes.get(library.type)
    return {
      ...library,
      icon: library.icon ?? libraryType?.icon,
      presentation:
        libraryType?.describeLibrary?.(library) ?? library.presentation,
    }
  })
  const selectedProjectLibrary = libraryId
    ? projectLibraries.find((library) => library.id === libraryId)
    : undefined
  const canCreateInLibrary = useCallback(
    (library: ProjectLibrary) =>
      getProjectLibraryCreateProjectOperation(
        projectLibraryTypes.get(library.type),
        library
      ) !== undefined,
    [projectLibraryTypes]
  )
  const openCreateProjectCommand = () =>
    selectCommand(commands, {
      groupId: 'projects',
      name: 'Create project',
      argDefaultValues:
        selectedProjectLibrary && canCreateInLibrary(selectedProjectLibrary)
          ? { libraryId: selectedProjectLibrary.id }
          : undefined,
    })
  const openImportProjectCommand = () =>
    selectCommand(commands, {
      ...IMPORT_PROJECT_COMMAND,
      argDefaultValues:
        selectedProjectLibrary && canCreateInLibrary(selectedProjectLibrary)
          ? { libraryId: selectedProjectLibrary.id }
          : undefined,
    })

  return {
    librarySettings,
    projectLibraryTypes,
    projectLibraries,
    libraryId,
    selectedProjectLibrary,
    canCreateInLibrary,
    openCreateProjectCommand,
    openImportProjectCommand,
    location,
    router,
    onHome,
    selectLibrary: onHome ? undefined : setLocalId,
  }
}
