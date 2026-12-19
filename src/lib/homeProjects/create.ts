import { PROJECT_ENTRYPOINT } from '@src/lib/constants'
import { DEFAULT_KCL_VERSION } from '@src/lib/kclVersion'
import type { BaseUnit } from '@src/lib/settings/settingsTypes'
import { projectLibrariesFromSettings } from '@src/lib/projectLibraries'
import {
  getProjectLibraryCreateProjectOperation,
  type ProjectLibraryTypeContribution,
} from '@src/registry/contracts/projectLibraries'

export function creationTargets(
  settings: Parameters<typeof projectLibrariesFromSettings>[0],
  types: ReadonlyMap<string, ProjectLibraryTypeContribution>
) {
  return projectLibrariesFromSettings(settings, types).flatMap((library) => {
    const createProject = getProjectLibraryCreateProjectOperation(
      types.get(library.type),
      library
    )
    return createProject ? [{ library, createProject }] : []
  })
}

export function emptyProject(units: BaseUnit) {
  return {
    entrypointFilePath: PROJECT_ENTRYPOINT,
    files: [
      {
        requestedFileName: PROJECT_ENTRYPOINT,
        requestedData: new TextEncoder().encode(
          `@settings(defaultLengthUnit = ${units}, kclVersion = ${DEFAULT_KCL_VERSION})\n`
        ),
      },
    ],
  }
}
