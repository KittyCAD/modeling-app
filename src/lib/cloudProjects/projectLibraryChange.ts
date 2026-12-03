import {
  apiProjectLibraryId,
  getApiProjectLibraryId,
} from '@src/lib/cloudProjects/apiProjectLibraries'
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
export const UNASSIGNED_ORG_LIBRARY_ID = 'cloud-org-unassigned'
export const UNASSIGNED_ORG_LIBRARY_TITLE = 'Unassigned projects'

type MovableProject = RemoteProjectSummary & { metadata_revision: string }

export type ShareProjectMoveRequest = {
  projectPath: string
  accountId: string
  organizationId: string
  moveRevision?: string
}

export type ShareProjectMove =
  | {
      project: MovableProject
      destinations: readonly CommandArgumentOption<string>[]
    }
  | {
      name: string
      description: string
      destinations: readonly CommandArgumentOption<string>[]
      copyToLibrary: (libraryId: string) => Promise<void>
    }

type MoveDestination = CommandArgumentOption<string> & {
  organizationId?: string
}

const personalCloud: MoveDestination = {
  value: PERSONAL_CLOUD_PROJECT_LIBRARY_ID,
  name: PERSONAL_CLOUD_PROJECT_LIBRARY_TITLE,
}

export function getCloudProjectMoveDestinations(
  libraries: readonly ProjectLibrary[]
): MoveDestination[] {
  return libraries.flatMap((library) => {
    if (library.hiddenByDefault) return []
    const id = getApiProjectLibraryId(library)
    return id
      ? [
          {
            value: id,
            name: library.commandLabel ?? library.title,
            organizationId: library.organizationId,
          },
        ]
      : []
  })
}

export function canMoveCloudProject(
  project: RemoteProjectSummary,
  destinations: readonly CommandArgumentOption<string>[]
): project is MovableProject {
  if (!project.access?.can_edit || !project.metadata_revision) return false

  const personal = project.access.scope === 'personal'
  if (!project.library_id) return destinations.length > 0
  return (
    destinations.some(({ value }) => value === project.library_id) &&
    (personal || destinations.length > 1)
  )
}

export function createCloudProjectLibraryChangeCommand({
  projects,
  destinations,
  changeLibrary,
  getShareMove,
}: {
  projects: readonly RemoteProjectSummary[]
  destinations: readonly MoveDestination[]
  changeLibrary: (
    projectId: string,
    libraryId: string | undefined,
    expectedRevision: string,
    transferOrganizationId?: string
  ) => Promise<void>
  getShareMove: (request: unknown) => ShareProjectMove | undefined
}): Command<
  AnyStateMachine,
  typeof MOVE_PROJECT_COMMAND,
  { project?: string; destination?: string; sharing?: ShareProjectMoveRequest }
> {
  // Keep the metadata revision from when the command opened.
  const movable = projects.filter((project) =>
    canMoveCloudProject(project, destinations)
  )
  const findProject = (id: unknown) =>
    movable.find((project) => project.id === id)
  const findDestination = (id: unknown) =>
    id === personalCloud.value
      ? personalCloud
      : destinations.find(
          ({ value }) => value === id || apiProjectLibraryId(value) === id
        )
  const transferOrganization = (
    project: RemoteProjectSummary | undefined,
    destination: unknown
  ) =>
    project?.access?.scope === 'personal'
      ? destinations.find(({ value }) => value === destination)?.organizationId
      : undefined

  return {
    name: MOVE_PROJECT_COMMAND,
    description: 'Move a cloud project to another library',
    groupId: 'projects',
    scopes: [HOME_COMMAND_SCOPE],
    icon: 'cloud',
    hideFromSearch: movable.length === 0,
    needsReview: true,
    reviewMessage: ({ argumentsToSubmit }) => {
      const { project, destination, sharing } = argumentsToSubmit
      if (!sharing)
        return transferOrganization(findProject(project), destination)
          ? 'Moving this project will transfer ownership to the destination organization.'
          : undefined
      const move = getShareMove(sharing)
      if (!move || !('copyToLibrary' in move)) return
      const target = move.destinations.find(
        ({ value }) => value === destination
      )
      if (target)
        return `Copy "${move.name}" to "${target.name}"? Share the new link with your organization. The original stays in "${move.description}".`
    },
    args: {
      project: {
        inputType: 'options',
        required: ({ argumentsToSubmit }) => !argumentsToSubmit.sharing,
        hidden: ({ argumentsToSubmit }) => Boolean(argumentsToSubmit.sharing),
        valueSummary: (value) => findProject(value)?.title ?? 'Untitled',
        options: movable.map((project) => ({
          name: project.title ?? 'Untitled',
          value: project.id,
          description:
            findDestination(project.library_id)?.name ??
            (project.access?.scope === 'organization'
              ? UNASSIGNED_ORG_LIBRARY_TITLE
              : personalCloud.name),
        })),
      },
      destination: {
        inputType: 'options',
        required: true,
        valueSummary: (value) =>
          findDestination(value)?.name ?? 'Unavailable library',
        options: ({ argumentsToSubmit }) => {
          if (argumentsToSubmit.sharing)
            return getShareMove(argumentsToSubmit.sharing)?.destinations ?? []
          const project = findProject(argumentsToSubmit.project)
          if (!project) return []
          const otherLibraries = destinations.filter(
            ({ value }) => value !== project.library_id
          )
          return project.library_id && project.access?.scope === 'personal'
            ? [personalCloud, ...otherLibraries]
            : otherLibraries
        },
      },
    },
    onSubmit: async (data) => {
      const destination = data?.destination
      const sharing = data?.sharing ? getShareMove(data.sharing) : undefined
      if (
        !destination ||
        (data?.sharing &&
          !sharing?.destinations.some(({ value }) => value === destination))
      )
        return new Error('Select a project and destination library.')

      try {
        if (sharing && 'copyToLibrary' in sharing) {
          await sharing.copyToLibrary(destination)
          return
        }
        const project = sharing?.project ?? findProject(data?.project)
        if (!project) return new Error('Select a project.')
        const libraryId =
          destination === personalCloud.value &&
          project.access?.scope === 'personal'
            ? undefined
            : destination
        await changeLibrary(
          project.id,
          libraryId,
          project.metadata_revision,
          sharing ? undefined : transferOrganization(project, destination)
        )
      } catch (error) {
        if (error instanceof Error) return error
        return Promise.reject(error)
      }
      toast.success('Project moved.')
    },
  }
}
