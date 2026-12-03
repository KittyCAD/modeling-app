import type {
  ProjectLibraryResponse,
  ProjectLibraryScope,
  UserOrgInfo,
} from '@kittycad/lib'
import {
  canManageCloudLibrary,
  formatCloudLibraryLabel,
} from '@src/lib/cloudProjects/apiProjectLibraries'
import { CloudApiError } from '@src/lib/cloudProjects/runtime/api'
import type { Command } from '@src/lib/commandTypes'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'
import toast from 'react-hot-toast'
import type { AnyStateMachine } from 'xstate'

export const CREATE_CLOUD_LIBRARY_COMMAND = 'Create cloud library'
export const RENAME_CLOUD_LIBRARY_COMMAND = 'Rename cloud library'

export function createCloudLibraryCommand({
  enabled,
  organization,
  createLibrary,
}: {
  enabled: () => boolean
  organization: () => Pick<UserOrgInfo, 'name'> | undefined
  createLibrary: (name: string, scope: ProjectLibraryScope) => Promise<unknown>
}): Command<
  AnyStateMachine,
  typeof CREATE_CLOUD_LIBRARY_COMMAND,
  { name?: string; scope?: ProjectLibraryScope }
> {
  return {
    name: CREATE_CLOUD_LIBRARY_COMMAND,
    description:
      'Store projects in your Zoo account or share them with your organization',
    groupId: 'projects',
    scopes: GLOBAL_COMMAND_SCOPES,
    icon: 'cloud',
    disabled: !enabled(),
    needsReview: true,
    args: {
      name: {
        displayName: 'Library name',
        inputType: 'string',
        required: true,
        validation: async ({ data }) => {
          const name = String(data.name ?? '').trim()
          return (
            (name.length >= 1 && name.length <= 255) ||
            'Enter a library name between 1 and 255 characters.'
          )
        },
      },
      scope: {
        displayName: 'Owner',
        inputType: 'options',
        required: true,
        defaultValue: 'personal',
        prepopulate: true,
        hidden: () => !organization(),
        valueSummary: (scope) =>
          scope === 'organization'
            ? (organization()?.name ?? 'Organization')
            : 'Personal',
        options: () => [
          { name: 'Personal', value: 'personal' as const, isCurrent: false },
          ...(organization()
            ? [
                {
                  name: organization()?.name ?? 'Organization',
                  value: 'organization' as const,
                  isCurrent: false,
                },
              ]
            : []),
        ],
      },
    },
    onSubmit: async (data) => {
      const name = data?.name?.trim() ?? ''
      const scope = data?.scope ?? 'personal'
      if (!enabled() || !name || name.length > 255)
        return Promise.reject(
          new Error('Enter a valid library name while signed in and online.')
        )
      try {
        await createLibrary(name, scope)
      } catch (error) {
        if (
          error instanceof CloudApiError &&
          (error.status === 403 || error.status === 409)
        )
          return error
        return Promise.reject(error)
      }
      toast.success(`Created library "${name}".`)
    },
  }
}

export function createCloudLibraryRenameCommand({
  enabled,
  libraries,
  renameLibrary,
}: {
  enabled: () => boolean
  libraries: readonly ProjectLibraryResponse[]
  renameLibrary: (
    id: string,
    name: string,
    revision: string
  ) => Promise<Error | undefined>
}): Command<
  AnyStateMachine,
  typeof RENAME_CLOUD_LIBRARY_COMMAND,
  { library?: string; name?: string }
> {
  // Keep the displayed name and expected revision from the same catalog read.
  const renamableLibraries = libraries.filter(canManageCloudLibrary)
  const getLibrary = (id: unknown) =>
    renamableLibraries.find((library) => library.id === id)
  const options = renamableLibraries.map((library) => ({
    name: formatCloudLibraryLabel(library.name, library.org_id),
    value: library.id,
  }))
  const validationMessage = 'Enter a library name between 1 and 255 characters.'
  const validName = (name: string) => {
    const length = Array.from(name).length
    return length >= 1 && length <= 255
  }
  return {
    name: RENAME_CLOUD_LIBRARY_COMMAND,
    description: 'Change the name of a cloud library you manage',
    groupId: 'projects',
    scopes: GLOBAL_COMMAND_SCOPES,
    icon: 'sketch',
    disabled: !enabled() || options.length === 0,
    needsReview: false,
    args: {
      library: {
        inputType: 'options',
        required: true,
        options,
        valueSummary: (id) =>
          options.find((option) => option.value === id)?.name ??
          'Unavailable library',
      },
      name: {
        displayName: 'Library name',
        inputType: 'string',
        required: true,
        defaultValue: ({ argumentsToSubmit }) =>
          getLibrary(argumentsToSubmit.library)?.name ?? '',
        validation: async ({ data }) =>
          validName(String(data.name ?? '').trim()) || validationMessage,
      },
    },
    onSubmit: async (data) => {
      if (!enabled())
        return new Error(
          'Sign in and connect to the internet to rename a library.'
        )
      const name = data?.name?.trim() ?? ''
      if (!validName(name)) return new Error(validationMessage)
      const library = getLibrary(data?.library)
      if (!library) return new Error('Reopen Rename library and try again.')
      if (name === library.name) return
      const error = await renameLibrary(library.id, name, library.revision)
      if (error) return error
      toast.success('Library renamed.')
    },
  }
}
