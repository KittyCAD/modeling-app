import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { useApp } from '@src/lib/boot'
import { selectCommand } from '@src/lib/commandUtils'
import { IMPORT_PROJECT_COMMAND } from '@src/lib/projectLibraries/commands/importProject'
import { libraryNavigation } from '@src/lib/home/navigation'
import {
  type ProjectLibrary,
  projectLibrariesFromSettings,
} from '@src/lib/projectLibraries'
import {
  getProjectLibraryCreateProjectOperation,
  projectLibraryTypesFacet,
} from '@src/lib/projectLibraries/registry/contract'
import { useCallback, useState } from 'react'
import { routerService } from '@src/lib/navigation/registry/contract'

export function useHomeLibraries() {
  const { registry, settings, commands } = useApp()
  const router = registry.required(routerService)
  const navigation = libraryNavigation(
    router,
    registry.required(workspaceTabsService)
  )
  const { onHome } = navigation
  const [localId, setLocalId] = useState<string>()
  const libraryId = onHome ? navigation.libraryId : localId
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
    navigation,
    onHome,
    selectLibrary: onHome ? undefined : setLocalId,
  }
}
