import { deferOperation } from '@src/lib/commands/operation'
import type {
  ProjectLibraryResponse,
  ProjectLibraryScope,
  RenameProjectLibraryRequest,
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
import type { CommandSource } from '@src/lib/commandTypes'

export const CREATE_CLOUD_LIBRARY_COMMAND = 'Create cloud library'
export const RENAME_CLOUD_LIBRARY_COMMAND = 'Rename cloud library'
export const SET_LIBRARY_DESCRIPTION_COMMAND = 'Set library description'

export function createCloudLibraryCommand({
  enabled,
  organization,
  createLibrary,
}: {
  enabled: () => boolean
  organization: () => Pick<UserOrgInfo, 'name'> | undefined
  createLibrary: (name: string, scope: ProjectLibraryScope) => Promise<unknown>
}): Command<
  CommandSource,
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
    operation: deferOperation(async (data) => {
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
    }),
  }
}

type CloudLibraryEditOptions = {
  enabled: () => boolean
  libraries: readonly ProjectLibraryResponse[]
  updateLibrary: (
    id: string,
    body: RenameProjectLibraryRequest
  ) => Promise<Error | undefined>
}

function libraryPicker(libraries: readonly ProjectLibraryResponse[]) {
  // Keep the editor values and expected revision from the same catalog read.
  const manageableLibraries = libraries.filter(canManageCloudLibrary)
  const options = manageableLibraries.map((library) => ({
    name: formatCloudLibraryLabel(library.name, library.org_id),
    value: library.id,
  }))
  return {
    getLibrary: (id: unknown) =>
      manageableLibraries.find((library) => library.id === id),
    library: {
      inputType: 'options' as const,
      required: true,
      options,
      valueSummary: (id: string | undefined) =>
        options.find((option) => option.value === id)?.name ??
        'Unavailable library',
    },
  }
}

export function createCloudLibraryRenameCommand({
  enabled,
  libraries,
  updateLibrary,
}: CloudLibraryEditOptions): Command<
  CommandSource,
  typeof RENAME_CLOUD_LIBRARY_COMMAND,
  { library?: string; name?: string }
> {
  const { getLibrary, library } = libraryPicker(libraries)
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
    disabled: !enabled() || library.options.length === 0,
    needsReview: false,
    args: {
      library,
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
    operation: deferOperation(async (data) => {
      if (!enabled())
        return new Error(
          'Sign in and connect to the internet to rename a library.'
        )
      const name = data?.name?.trim() ?? ''
      if (!validName(name)) return new Error(validationMessage)
      const library = getLibrary(data?.library)
      if (!library) return new Error('Reopen Rename library and try again.')
      if (name === library.name) return
      const error = await updateLibrary(library.id, {
        name,
        expected_revision: library.revision,
      })
      if (error) return error
      toast.success('Library renamed.')
    }),
  }
}

export function createCloudLibraryDescriptionCommand({
  enabled,
  libraries,
  updateLibrary,
}: CloudLibraryEditOptions): Command<
  CommandSource,
  typeof SET_LIBRARY_DESCRIPTION_COMMAND,
  { library?: string; description?: string }
> {
  const { getLibrary, library } = libraryPicker(libraries)
  return {
    name: SET_LIBRARY_DESCRIPTION_COMMAND,
    description: 'Set or clear the description of a cloud library you manage',
    groupId: 'projects',
    scopes: GLOBAL_COMMAND_SCOPES,
    icon: 'text',
    disabled: !enabled() || library.options.length === 0,
    needsReview: false,
    args: {
      library,
      description: {
        displayName: 'Library description',
        description: 'Supports Markdown.',
        inputType: 'text',
        required: true,
        allowEmpty: true,
        hideInputLabel: true,
        defaultValue: ({ argumentsToSubmit }) =>
          getLibrary(argumentsToSubmit.library)?.description ?? '',
      },
    },
    operation: deferOperation(async (data) => {
      if (!enabled())
        return new Error('Sign in and connect to edit a library description.')
      const library = getLibrary(data?.library)
      const text = data?.description
      if (!library || text === undefined)
        return new Error('Reopen Set library description and try again.')
      const description = text.trim() ? text : null
      const error = await updateLibrary(library.id, {
        description,
        expected_revision: library.revision,
      })
      if (error) return error
      toast.success(
        description
          ? 'Library description saved.'
          : 'Library description cleared.'
      )
    }),
  }
}
