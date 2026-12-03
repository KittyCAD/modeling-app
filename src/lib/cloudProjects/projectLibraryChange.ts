import { getApiProjectLibraryId } from '@src/lib/cloudProjects/apiProjectLibraries'
import type { RemoteProjectSummary } from '@src/lib/cloudProjects/runtime/types'
import type { Command, CommandArgumentOption } from '@src/lib/commandTypes'
import {
  PERSONAL_CLOUD_PROJECT_LIBRARY_ID,
  type ProjectLibrary,
} from '@src/lib/projectLibraries'
import { HOME_COMMAND_SCOPE } from '@src/registry/contracts/commands'
import toast from 'react-hot-toast'
import type { AnyStateMachine } from 'xstate'

export const MOVE_PROJECT_COMMAND = 'Move project'
export const UNASSIGNED_ORG_LIBRARY_ID = 'cloud-org-unassigned'
export const UNASSIGNED_ORG_LIBRARY_TITLE = 'Unassigned projects'

export type ProjectOwnershipTransfer = {
  scope: 'personal' | 'organization'
  organizationId?: string
}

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

export function getCloudProjectMoveDestinations(
  libraries: readonly ProjectLibrary[]
): MoveDestination[] {
  return libraries.flatMap((library) => {
    if (library.hiddenByDefault) return []
    const id =
      library.id === PERSONAL_CLOUD_PROJECT_LIBRARY_ID
        ? library.id
        : getApiProjectLibraryId(library)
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

function currentMoveLibraryId(project: RemoteProjectSummary) {
  if (project.library_id) return project.library_id
  if (project.access?.scope === 'personal')
    return PERSONAL_CLOUD_PROJECT_LIBRARY_ID
}

export function canMoveCloudProject(
  project: RemoteProjectSummary,
  destinations: readonly CommandArgumentOption<string>[]
): project is MovableProject {
  if (!project.access?.can_edit || !project.metadata_revision) return false

  const currentLibraryId = currentMoveLibraryId(project)
  if (project.library_id) {
    const isSourceLibraryVisible = destinations.some(
      ({ value }) => value === currentLibraryId
    )
    return isSourceLibraryVisible
  }

  // A personal project with no library_id is already in Personal Cloud.
  // An unassigned org project has no current library to exclude.
  const hasOtherDestination = destinations.some(
    ({ value }) => value !== currentLibraryId
  )
  return hasOtherDestination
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
    transfer?: ProjectOwnershipTransfer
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
    destinations.find(({ value }) => value === id)
  const getOwnershipTransfer = (
    project: RemoteProjectSummary | undefined,
    destination: unknown
  ): ProjectOwnershipTransfer | undefined => {
    const target = findDestination(destination)
    if (!target || !project?.access) return
    if (project.access.scope === 'personal' && target.organizationId)
      return { scope: 'organization', organizationId: target.organizationId }
    if (project.access.scope === 'organization' && !target.organizationId)
      return {
        scope: 'personal',
        organizationId: project.access.organization_id,
      }
  }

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
      if (!sharing) {
        const transfer = getOwnershipTransfer(findProject(project), destination)
        if (transfer?.scope === 'personal')
          return 'Moving this project to personal ownership will remove access for the organization.'
        if (transfer?.scope === 'organization')
          return 'Moving this project will transfer ownership to the destination organization.'
        return
      }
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
            findDestination(currentMoveLibraryId(project))?.name ??
            UNASSIGNED_ORG_LIBRARY_TITLE,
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
          const currentLibraryId = currentMoveLibraryId(project)
          return destinations.filter(({ value }) => value !== currentLibraryId)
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
          destination === PERSONAL_CLOUD_PROJECT_LIBRARY_ID
            ? undefined
            : destination
        await changeLibrary(
          project.id,
          libraryId,
          project.metadata_revision,
          sharing ? undefined : getOwnershipTransfer(project, destination)
        )
      } catch (error) {
        if (error instanceof Error) return error
        return Promise.reject(error)
      }
      toast.success('Project moved.')
    },
  }
}
