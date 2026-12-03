import type { Command } from '@src/lib/commandTypes'
import fsZds from '@src/lib/fs-zds'
import { everyKclSample } from '@src/lib/kclSamples'
import { isArray } from '@src/lib/utils'
import { FILE_AND_CODE_EDITOR_COMMAND_SCOPES } from '@src/registry/contracts/commands'

/** Both project shells use the same import arguments; each supplies its own destination and completion policy. */
export function createAddFileToProjectCommand({
  onSubmit,
  currentProjectName,
  projectOptions,
  isAvailable = () => true,
}: {
  isAvailable?: () => boolean
  onSubmit: Command['onSubmit']
  currentProjectName: () => string | undefined
  projectOptions: () => { name: string; value: string; isCurrent: boolean }[]
}): Command {
  return {
    scopes: FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
    name: 'add-kcl-file-to-project',
    displayName: 'Add file to project',
    description:
      'Add KCL file, Zoo sample, or 3D model to new or existing project.',
    needsReview: false,
    icon: 'importFile',
    groupId: 'application',
    onSubmit,
    get disabled() {
      return !isAvailable()
    },
    get hideFromSearch() {
      return !isAvailable()
    },
    args: {
      source: {
        inputType: 'options',
        required: true,
        skip: true,
        options() {
          return [
            {
              value: 'local',
              name: 'Local Drive',
              isCurrent: false,
            },
            {
              value: 'kcl-samples',
              name: 'KCL Samples',
              isCurrent: true,
            },
          ]
        },
      },
      sample: {
        inputType: 'options',
        required: (commandContext) =>
          !['local'].includes(
            commandContext.argumentsToSubmit.source as string
          ),
        hidden: (commandContext) =>
          ['local'].includes(commandContext.argumentsToSubmit.source as string),
        valueSummary(value) {
          const MAX_LENGTH = 12
          if (typeof value === 'string') {
            return value.length > MAX_LENGTH
              ? `${value.substring(0, MAX_LENGTH)}...`
              : value
          }
          return value
        },
        options: () => {
          const samples = everyKclSample
          return samples.map((sample) => {
            return {
              value: sample.pathFromProjectDirectoryToFirstFile,
              name: sample.title,
            }
          })
        },
      },
      method: {
        inputType: 'options',
        required: true,
        skip: true,
        defaultValue: 'existingProject',
        options: window.electron
          ? [
              { name: 'New project', value: 'newProject', isCurrent: true },
              { name: 'Existing project', value: 'existingProject' },
            ]
          : [{ name: 'Existing project', value: 'existingProject' }],
        valueSummary(value) {
          return value === 'newProject' ? 'New project' : 'Existing project'
        },
      },
      projectName: {
        inputType: 'options',
        required: (commandsContext) =>
          commandsContext.argumentsToSubmit.method === 'existingProject',
        skip: true,
        defaultValue: currentProjectName,
        options: projectOptions,
      },
      newProjectName: {
        inputType: 'string',
        required: (commandsContext) =>
          commandsContext.argumentsToSubmit.method === 'newProject',
        skip: true,
      },
      files: {
        inputType: 'path',
        skip: true,
        hidden: false,
        valueSummary: (value) => {
          if (value instanceof File) {
            return value.name
          }
          if (typeof value === 'string') {
            return fsZds.basename(value)
          }
          if (isArray(value) && typeof value[0] === 'string') {
            return fsZds.basename(value[0])
          }
          return value
        },
        required: (commandContext) =>
          ['local'].includes(commandContext.argumentsToSubmit.source as string),
        filters: [],
      },
    },
  }
}
