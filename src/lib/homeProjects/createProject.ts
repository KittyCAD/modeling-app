import { deferOperation } from '@src/lib/commands/operation'
import type {
  Command,
  CommandArgumentConfig,
  CommandArgumentOption,
} from '@src/lib/commandTypes'
import { MAX_PROJECT_NAME_LENGTH, PROJECT_ENTRYPOINT } from '@src/lib/constants'
import { DEFAULT_KCL_VERSION } from '@src/lib/kclVersion'
import type { ProjectLibrary } from '@src/lib/projectLibraries'
import { getProjectDirectoryNameFromTitle } from '@src/lib/projectName'
import {
  baseUnitLabels,
  baseUnitsUnion,
  type BaseUnit,
} from '@src/lib/settings/settingsTypes'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'
import type { ProjectLibraryTypeOperations } from '@src/lib/projectLibraries/registry/contract'

export interface ProjectDetails {
  name: string
  libraryId?: string
  units?: BaseUnit
}

export interface CreateProjectLibraryTarget {
  library: ProjectLibrary
  createProject: NonNullable<ProjectLibraryTypeOperations['createProject']>
}

export function getLibraryDestinationLabel(library: ProjectLibrary) {
  return library.commandLabel ?? library.title
}

export function createProjectLibraryArgument(
  options: () => CommandArgumentOption<string>[],
  defaultValue: () => string
): CommandArgumentConfig<string> {
  return {
    displayName: 'Library',
    required: () => options().length > 1,
    prepopulate: true,
    hidden: () => options().length <= 1,
    inputType: 'options',
    options,
    defaultValue,
    valueSummary: (value) =>
      options().find((option) => option.value === value)?.name ?? 'Library',
  }
}

export function createProjectForm({
  getTargets,
  getCurrentLibraryId,
  getDefaultUnits,
  defaultTitle,
  commandBarAnchor,
  onSubmit,
}: {
  getTargets?: () => readonly CreateProjectLibraryTarget[]
  getCurrentLibraryId?: () => string | undefined
  getDefaultUnits: () => BaseUnit
  defaultTitle?: () => string
  commandBarAnchor?: Command['commandBarAnchor']
  onSubmit: (details: ProjectDetails) => unknown
}): Command {
  const options = () =>
    getTargets?.().map(({ library }) => ({
      name: getLibraryDestinationLabel(library),
      value: library.id,
      isCurrent: false,
    })) ?? []
  return {
    scopes: GLOBAL_COMMAND_SCOPES,
    icon: 'folder',
    name: 'Create project',
    displayName: 'Create project',
    description: 'Create a project',
    groupId: 'projects',
    needsReview: false,
    commandBarAnchor,
    operation: deferOperation((record) => {
      if (!record) return
      return onSubmit({
        name: String(record.name ?? '').trim() || defaultTitle?.() || '',
        libraryId:
          typeof record.libraryId === 'string' ? record.libraryId : undefined,
        units: baseUnitsUnion.find((unit) => unit === record.units),
      })
    }),
    args: {
      name: {
        displayName: 'Title',
        required: true,
        inputType: 'string',
        defaultValue: defaultTitle ?? '',
        validation: async ({ data }) => {
          const title = String(data.name ?? '').trim() || defaultTitle?.()
          if (!title) return 'Enter a project title.'
          const error = projectName(title, '')
          return error instanceof Error ? error.message : true
        },
      },
      libraryId: createProjectLibraryArgument(options, () => {
        const libraries = options()
        const current = getCurrentLibraryId?.()
        return (
          libraries.find((option) => option.value === current)?.value ??
          libraries[0]?.value ??
          ''
        )
      }),
      units: {
        displayName: 'Units',
        required: false,
        prepopulate: true,
        inputType: 'options',
        defaultValue: getDefaultUnits,
        options: ({ argumentsToSubmit }) => {
          const currentUnits =
            typeof argumentsToSubmit.units === 'string'
              ? argumentsToSubmit.units
              : getDefaultUnits()
          return baseUnitsUnion.map((unit) => ({
            name: baseUnitLabels[unit],
            value: unit,
            isCurrent: unit === currentUnits,
          }))
        },
        valueSummary: (value: BaseUnit) => baseUnitLabels[value],
      },
    },
  }
}

function projectName(title: string, fallback: string) {
  const name = getProjectDirectoryNameFromTitle(title, fallback)
  if (name.length > MAX_PROJECT_NAME_LENGTH)
    return new Error(
      `Project names can have up to ${MAX_PROJECT_NAME_LENGTH} characters.`
    )
  return name
}

export function newProjectInput(
  details: ProjectDetails,
  defaultName: string,
  defaultUnits: BaseUnit
) {
  const requestedProjectTitle = details.name || defaultName
  const requestedProjectName = projectName(requestedProjectTitle, defaultName)
  if (requestedProjectName instanceof Error) return requestedProjectName
  const units = details.units ?? defaultUnits
  return {
    requestedProjectName,
    requestedProjectTitle,
    initialProject: {
      entrypointFilePath: PROJECT_ENTRYPOINT,
      files: [
        {
          requestedFileName: PROJECT_ENTRYPOINT,
          requestedData: new TextEncoder().encode(
            `@settings(defaultLengthUnit = ${units}, kclVersion = ${DEFAULT_KCL_VERSION})\n`
          ),
        },
      ],
    },
  }
}

export async function createProjectInLibrary(
  details: ProjectDetails,
  targets: readonly CreateProjectLibraryTarget[],
  defaultName: string,
  defaultUnits: BaseUnit
) {
  const target = details.libraryId
    ? targets.find(({ library }) => library.id === details.libraryId)
    : targets[0]
  if (!target)
    return new Error(
      details.libraryId
        ? 'The selected project library is no longer available.'
        : 'Add a writable project library before creating a project.'
    )
  const input = newProjectInput(details, defaultName, defaultUnits)
  if (input instanceof Error) return input
  return target.createProject.run({ library: target.library, ...input })
}
