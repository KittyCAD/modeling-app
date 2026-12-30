import { deferOperation } from '@src/lib/commands/operation'
import type { Command } from '@src/lib/commandTypes'
import { MAX_PROJECT_NAME_LENGTH } from '@src/lib/constants'
import type { CreateProjectLibraryTarget } from '@src/lib/homeProjects/commands'
import {
  IMPORT_PROJECT_COMMAND,
  type ProjectImportSource,
  readCloudProjectImport,
  readProjectImport,
} from '@src/lib/homeProjects/importProject'
import { CLOUD_PROJECT_LIBRARY_TYPE } from '@src/lib/projectLibraries'
import { getProjectDirectoryNameFromTitle } from '@src/lib/projectName'
import { reportRejection } from '@src/lib/trap'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'
import type { Notifications } from '@src/lib/notifications/registry/contract'
import type { CommandSource } from '@src/lib/commandTypes'

export function createImportProjectCommand({
  notifications,
  getTargets,
  cloudAccount,
  currentLibraryId,
}: {
  notifications: Pick<Notifications, 'loading'>
  getTargets: () => readonly CreateProjectLibraryTarget[]
  cloudAccount: () => string | undefined
  currentLibraryId?: () => string | undefined
}): Command<
  CommandSource,
  typeof IMPORT_PROJECT_COMMAND.name,
  { source?: ProjectImportSource; libraryId?: string }
> {
  const libraryLabel = (libraryId: string | undefined) => {
    const library = getTargets().find(
      ({ library }) => library.id === libraryId
    )?.library
    return library?.commandLabel ?? library?.title ?? 'Library'
  }

  return {
    ...IMPORT_PROJECT_COMMAND,
    description: 'Import a project folder or ZIP archive into a library',
    scopes: GLOBAL_COMMAND_SCOPES,
    icon: 'importFolder',
    needsReview: true,
    args: {
      source: {
        displayName: 'Project source',
        description: 'You can also drop a project folder or ZIP archive here.',
        inputType: 'path',
        hideInputLabel: true,
        picker: 'project',
        filters: [],
        required: ({ argumentsToSubmit }) => !argumentsToSubmit.source,
        valueSummary: (source) => source?.name ?? '',
      },
      libraryId: {
        displayName: 'Library',
        inputType: 'options',
        required: false,
        prepopulate: true,
        hidden: () => getTargets().length <= 1,
        options: () =>
          getTargets().map(({ library }) => ({
            name: library.commandLabel ?? library.title,
            value: library.id,
          })),
        get defaultValue() {
          const options = getTargets()
          const current = currentLibraryId?.()
          return (
            options.find(({ library }) => library.id === current) ?? options[0]
          )?.library.id
        },
        valueSummary: libraryLabel,
      },
    },
    reviewMessage: ({ argumentsToSubmit }) => {
      const source = argumentsToSubmit.source as ProjectImportSource | undefined
      const libraryId =
        typeof argumentsToSubmit.libraryId === 'string'
          ? argumentsToSubmit.libraryId
          : undefined
      return `Import "${source?.name ?? 'project'}" into "${libraryLabel(libraryId)}"?`
    },
    operation: deferOperation(async (data) => {
      if (!data?.source) return new Error('Choose a project folder or ZIP.')
      const destination = getTargets().find(
        ({ library }) => library.id === data.libraryId
      )?.library
      if (!destination) return new Error('Choose an available project library.')
      const account =
        destination.type === CLOUD_PROJECT_LIBRARY_TYPE
          ? cloudAccount()
          : undefined
      const progress = notifications.loading('Importing project...')
      try {
        const imported =
          destination.type === CLOUD_PROJECT_LIBRARY_TYPE
            ? await readCloudProjectImport(data.source)
            : await readProjectImport(data.source)
        if (imported instanceof Error) {
          progress.error(imported.message)
          return
        }
        const target = getTargets().find(
          ({ library }) =>
            library.id === destination.id &&
            library.path === destination.path &&
            library.type === destination.type
        )
        if (
          !target ||
          (destination.type === CLOUD_PROJECT_LIBRARY_TYPE &&
            account !== cloudAccount())
        ) {
          progress.error('The selected project library is no longer available.')
          return
        }
        const project = await target.createProject.run({
          library: target.library,
          requestedProjectName: getProjectDirectoryNameFromTitle(
            imported.title,
            'project'
          ).slice(0, MAX_PROJECT_NAME_LENGTH),
          requestedProjectTitle: imported.title,
          initialProject: {
            entrypointFilePath: imported.entrypointFilePath,
            files: imported.files.map(({ relativePath, data }) => ({
              requestedFileName: relativePath,
              requestedData: data,
            })),
          },
        })
        progress.success(`Imported "${project?.title ?? imported.title}".`)
      } catch (error) {
        reportRejection(error)
        progress.error(
          `Could not import "${data.source.name}". Check the project files and try again.`
        )
      }
    }),
  }
}
