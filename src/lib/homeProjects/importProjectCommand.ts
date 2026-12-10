import type { Command } from '@src/lib/commandTypes'
import { MAX_PROJECT_NAME_LENGTH } from '@src/lib/constants'
import type { CreateProjectLibraryTarget } from '@src/lib/homeProjects/commands'
import {
  IMPORT_PROJECT_COMMAND,
  type ProjectImportSource,
  readProjectImport,
} from '@src/lib/homeProjects/importProject'
import {
  CLOUD_PROJECT_LIBRARY_TYPE,
  type ProjectLibrary,
} from '@src/lib/projectLibraries'
import { getProjectDirectoryNameFromTitle } from '@src/lib/projectName'
import { reportRejection } from '@src/lib/trap'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'
import toast from 'react-hot-toast'
import type { AnyStateMachine } from 'xstate'

export function createImportProjectCommand({
  getTargets,
  importProject,
  currentLibraryId,
}: {
  getTargets: () => readonly CreateProjectLibraryTarget[]
  importProject: ReturnType<typeof createProjectImporter>
  currentLibraryId?: () => string | undefined
}): Command<
  AnyStateMachine,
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
        description:
          'Browse for a project folder, or drop a folder or ZIP archive here.',
        inputType: 'path',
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
    onSubmit: (data) => {
      if (!data?.source) return new Error('Choose a project folder or ZIP.')
      const destination = getTargets().find(
        ({ library }) => library.id === data.libraryId
      )?.library
      if (!destination) return new Error('Choose an available project library.')
      return importProject(data.source, destination)
    },
  }
}

export function createProjectImporter({
  getTargets,
  cloudAccount,
}: {
  getTargets: () => readonly CreateProjectLibraryTarget[]
  cloudAccount: () => string | undefined
}) {
  return async (source: ProjectImportSource, destination: ProjectLibrary) => {
    const account =
      destination.type === CLOUD_PROJECT_LIBRARY_TYPE
        ? cloudAccount()
        : undefined
    const toastId = toast.loading('Importing project...')
    try {
      const imported = await readProjectImport(source)
      if (imported instanceof Error) {
        toast.error(imported.message, { id: toastId })
        return
      }
      const target = getTargets().find(
        ({ library }) =>
          library.id === destination.id &&
          library.path === destination.path &&
          library.type === destination.type &&
          library.organizationId === destination.organizationId
      )
      if (
        !target ||
        (destination.type === CLOUD_PROJECT_LIBRARY_TYPE &&
          account !== cloudAccount())
      ) {
        toast.error('The selected project library is no longer available.', {
          id: toastId,
        })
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
      toast.success(`Imported "${project?.title ?? imported.title}".`, {
        id: toastId,
      })
    } catch (error) {
      reportRejection(error)
      toast.error(
        error instanceof Error ? error.message : 'Could not import project.',
        { id: toastId }
      )
    }
  }
}
