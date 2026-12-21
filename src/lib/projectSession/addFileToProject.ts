import type { Command } from '@src/lib/commandTypes'
import fsZds from '@src/lib/fs-zds'
import { everyKclSample } from '@src/lib/kclSamples'
import { isArray } from '@src/lib/utils'
import { FILE_AND_CODE_EDITOR_COMMAND_SCOPES } from '@src/registry/contracts/commands'

/** Both project shells use the same import arguments; each supplies its own destination and completion policy. */
export function createAddFileToProjectCommand({
  operation,
  destinationArgs,
  description = 'Add a KCL file, Zoo sample, or 3D model to this project.',
  isAvailable = () => true,
}: {
  isAvailable?: () => boolean
  operation: Command['operation']
  destinationArgs?: NonNullable<Command['args']>
  description?: string
}): Command {
  return {
    scopes: FILE_AND_CODE_EDITOR_COMMAND_SCOPES,
    name: 'add-kcl-file-to-project',
    displayName: 'Add file to project',
    description,
    needsReview: false,
    icon: 'importFile',
    groupId: 'application',
    operation,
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
      ...destinationArgs,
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
