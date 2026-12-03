import type { ProjectLibraryScope, UserOrgInfo } from '@kittycad/lib'
import { CloudApiError } from '@src/lib/cloudProjects/runtime/api'
import type { Command } from '@src/lib/commandTypes'
import {
  GLOBAL_COMMAND_SCOPES,
  HOME_COMMAND_SCOPE,
} from '@src/registry/contracts/commands'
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
  renameLibrary,
}: {
  renameLibrary: (
    id: string,
    name: string,
    revision: string
  ) => Promise<Error | undefined>
}): Command<
  AnyStateMachine,
  typeof RENAME_CLOUD_LIBRARY_COMMAND,
  { library?: string; revision?: string; name?: string }
> {
  const validationMessage = 'Enter a library name between 1 and 255 characters.'
  const validName = (name: string) => {
    const length = Array.from(name).length
    return length >= 1 && length <= 255
  }
  return {
    name: RENAME_CLOUD_LIBRARY_COMMAND,
    groupId: 'projects',
    scopes: [HOME_COMMAND_SCOPE],
    icon: 'sketch',
    hideFromSearch: true,
    needsReview: false,
    args: {
      name: {
        displayName: 'Library name',
        inputType: 'string',
        required: true,
        defaultValue: ({ argumentsToSubmit }) =>
          typeof argumentsToSubmit.currentName === 'string'
            ? argumentsToSubmit.currentName
            : '',
        validation: async ({ data }) =>
          validName(String(data.name ?? '').trim()) || validationMessage,
      },
    },
    onSubmit: async (data) => {
      const name = data?.name?.trim() ?? ''
      if (!validName(name)) return new Error(validationMessage)
      if (!data?.library || !data.revision)
        return new Error('Reopen Rename library and try again.')
      return renameLibrary(data.library, name, data.revision)
    },
  }
}
