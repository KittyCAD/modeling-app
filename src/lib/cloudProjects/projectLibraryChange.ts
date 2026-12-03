import { getApiProjectLibraryId } from '@src/lib/cloudProjects/apiProjectLibraries'
import type { RemoteProjectSummary } from '@src/lib/cloudProjects/runtime/types'
import type { Command, CommandArgumentOption } from '@src/lib/commandTypes'
import {
  PERSONAL_CLOUD_PROJECT_LIBRARY_ID,
  PERSONAL_CLOUD_PROJECT_LIBRARY_TITLE,
  type ProjectLibrary,
} from '@src/lib/projectLibraries'
import { HOME_COMMAND_SCOPE } from '@src/registry/contracts/commands'
import toast from 'react-hot-toast'
import type { AnyStateMachine } from 'xstate'

export const MOVE_PROJECT_COMMAND = 'Move project'

type ProjectLibraryChange = CommandArgumentOption<string> & {
  revision: string
  description: string
  destinations: CommandArgumentOption<string>[]
}

const personalCloud = {
  value: PERSONAL_CLOUD_PROJECT_LIBRARY_ID,
  name: PERSONAL_CLOUD_PROJECT_LIBRARY_TITLE,
}

export function getCloudProjectLibraryChanges(
  projects: readonly RemoteProjectSummary[],
  libraries: readonly ProjectLibrary[]
) {
  const destinationOptions = libraries.flatMap((library) => {
    if (library.hiddenByDefault) return []
    const id = getApiProjectLibraryId(library)
    return id
      ? [{ value: id, name: library.commandLabel ?? library.title }]
      : []
  })
  const changes = new Map<string, ProjectLibraryChange>()
  for (const project of projects) {
    const { access, metadata_revision: revision } = project
    if (!access?.can_edit || !revision) continue

    const personal = access.scope === 'personal'
    const currentLibrary = destinationOptions.find(
      ({ value }) => value === project.library_id
    )
    if (project.library_id ? !currentLibrary : !personal) continue

    const destinations = destinationOptions.filter(
      ({ value }) => value !== project.library_id
    )
    if (personal && currentLibrary) destinations.unshift(personalCloud)
    if (destinations.length === 0) continue

    changes.set(project.id, {
      revision,
      value: project.id,
      name: project.title ?? 'Untitled',
      description: currentLibrary?.name ?? personalCloud.name,
      destinations,
    })
  }
  return changes
}

export function createCloudProjectLibraryChangeCommand({
  enabled,
  changes,
  changeLibrary,
}: {
  enabled: () => boolean
  changes: ReadonlyMap<string, ProjectLibraryChange>
  changeLibrary: (
    projectId: string,
    libraryId: string | undefined,
    expectedRevision: string
  ) => Promise<void>
}): Command<
  AnyStateMachine,
  typeof MOVE_PROJECT_COMMAND,
  { project?: string; destination?: string }
> {
  // Keep the metadata revision from when the command opened.
  const projectOptions = [...changes.values()]
  const findProject = (id: unknown) =>
    typeof id === 'string' ? changes.get(id) : undefined
  const selectedChange = (args?: Record<string, unknown>) => {
    const project = findProject(args?.project)
    const destination = project?.destinations.find(
      ({ value }) => value === args?.destination
    )
    return project && destination ? { project, destination } : undefined
  }
  const unavailable = 'The project or library changed. Select it again.'

  return {
    name: MOVE_PROJECT_COMMAND,
    description: 'Move a cloud project to another library',
    groupId: 'projects',
    scopes: [HOME_COMMAND_SCOPE],
    icon: 'cloud',
    disabled: !enabled() || changes.size === 0,
    needsReview: true,
    reviewMessage: ({ argumentsToSubmit }) => {
      const change = selectedChange(argumentsToSubmit)
      return change
        ? `Move "${change.project.name}" from "${change.project.description}" to "${change.destination.name}"?`
        : unavailable
    },
    args: {
      project: {
        inputType: 'options',
        required: true,
        valueSummary: (value) =>
          findProject(value)?.name ?? 'Unavailable project',
        options: projectOptions,
      },
      destination: {
        inputType: 'options',
        required: true,
        valueSummary: (value) =>
          projectOptions
            .flatMap(({ destinations }) => destinations)
            .find((library) => library.value === value)?.name ??
          'Unavailable library',
        options: ({ argumentsToSubmit }) =>
          findProject(argumentsToSubmit.project)?.destinations ?? [],
      },
    },
    onSubmit: async (data) => {
      if (!enabled())
        return new Error('Sign in and connect to change cloud libraries.')
      const change = selectedChange(data)
      if (!change) return new Error(unavailable)
      const { project, destination } = change
      const libraryId =
        destination.value === personalCloud.value
          ? undefined
          : destination.value
      try {
        await changeLibrary(project.value, libraryId, project.revision)
      } catch (error) {
        if (error instanceof Error) return error
        return Promise.reject(error)
      }
      toast.success(`Moved "${project.name}" to "${destination.name}".`)
    },
  }
}
