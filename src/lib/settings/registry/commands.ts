import type { ResolvedExtensionSettings } from '@src/lib/settings/extensionSettings'
import { deferOperation } from '@src/lib/commands/operation'
import { signal } from '@preact/signals-core'

import type {
  Command,
  CommandArgument,
  CommandArgumentConfig,
} from '@src/lib/commandTypes'
import { buildCommandArgument } from '@src/lib/commands/defineCommand'
import { isDesktop } from '@src/lib/isDesktop'
import { getPropertyByPath } from '@src/lib/objectPropertyByPath'
import type { SettingsType } from '@src/lib/settings/initialSettings'
import type {
  SettingsLevel,
  SettingsPaths,
} from '@src/lib/settings/settingsTypes'
import {
  formatSettingsLabel,
  hiddenOnPlatform,
} from '@src/lib/settings/settingsUtils'
import type { PathValue } from '@src/lib/types'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'
import type { Setting } from '@src/lib/settings/Setting'

// An array of the paths to all of the settings that have commandConfigs
export const settingsWithCommandConfigs = (s: SettingsType) =>
  Object.entries(s).flatMap(([categoryName, categorySettings]) =>
    Object.entries(categorySettings)
      .filter(([_, setting]) => setting.commandConfig !== undefined)
      .filter(([_, setting]) => !hiddenOnPlatform(setting, isDesktop()))
      .map(([settingName]) => `${categoryName}.${settingName}`)
  ) as SettingsPaths[]

const levelArgConfig = (
  isProjectAvailable: boolean,
  hideOnLevel?: SettingsLevel
): CommandArgument<SettingsLevel> => ({
  inputType: 'options' as const,
  required: true,
  defaultValue:
    isProjectAvailable && hideOnLevel !== 'project' ? 'project' : 'user',
  skip: true,
  options:
    hideOnLevel === 'user'
      ? [{ name: 'Project', value: 'project', isCurrent: true }]
      : isProjectAvailable && hideOnLevel !== 'project'
        ? [
            { name: 'User', value: 'user' },
            {
              name: 'Project',
              value: 'project',
              isCurrent: true,
            },
          ]
        : [{ name: 'User', value: 'user', isCurrent: true }],
})

interface CreateSettingsArgs {
  type: SettingsPaths
  context: SettingsType
  isProjectAvailable: boolean
  edit: (path: string, level: SettingsLevel, value: unknown) => void
}

// Takes a Setting with a commandConfig and creates a Command
// that can be used in the CommandBar component.
export function createSettingsCommand({
  type,
  context,
  isProjectAvailable,
  edit,
}: CreateSettingsArgs) {
  type S = PathValue<SettingsType, typeof type>

  const setting = getPropertyByPath(context, type) as Setting<S['default']>
  const valueArgPartialConfig = setting.commandConfig
  const shouldHideOnThisLevel =
    setting.hideOnLevel === 'user' && !isProjectAvailable
  const shouldHideOnThisPlatform = hiddenOnPlatform(
    setting as Setting<unknown>,
    isDesktop()
  )

  if (
    !valueArgPartialConfig ||
    shouldHideOnThisLevel ||
    shouldHideOnThisPlatform ||
    (setting.hideWhenDisabled && !setting.isEnabled(context))
  )
    return null

  let valueArgConfig = {
    ...valueArgPartialConfig,
    required: true,
  } as CommandArgumentConfig<S['default']>

  // If the setting is a boolean, we coerce it into an options input type
  if (valueArgConfig.inputType === 'boolean') {
    valueArgConfig = {
      ...valueArgConfig,
      inputType: 'options',
      options: (cmdBarContext, machineContext) => {
        const setting = getPropertyByPath(
          machineContext,
          type
        ) as Setting<boolean>
        const level = cmdBarContext.argumentsToSubmit.level as SettingsLevel
        const isCurrent =
          setting[level] === undefined
            ? setting.getFallback(level) === true
            : setting[level] === true
        return [
          { name: 'On', value: true, isCurrent },
          { name: 'Off', value: false, isCurrent: !isCurrent },
        ]
      },
    }
  }

  // @ts-ignore - TODO figure out this typing for valueArgConfig
  const valueArg = buildCommandArgument(
    valueArgConfig,
    context,
    signal(context)
  )

  const command: Command = {
    scopes: GLOBAL_COMMAND_SCOPES,
    name: type,
    displayName: `Settings · ${type
      .split('.')
      .map((segment, index) =>
        index === 1 && setting.title
          ? setting.title
          : formatSettingsLabel(segment)
      )
      .join(' · ')}`,
    description: setting.description,
    groupId: 'settings',
    icon: 'settings',
    needsReview: false,
    operation: deferOperation((data) => {
      if (
        data !== undefined &&
        data !== null &&
        'value' in data &&
        'level' in data &&
        (data.level === 'user' ||
          (data.level === 'project' && isProjectAvailable)) &&
        data.level !== setting.hideOnLevel
      ) {
        edit(type, data.level, data.value)
      } else {
        console.error('Invalid data submitted to settings command', data)
        return new Error('Invalid data submitted to settings command', data)
      }
    }),
    args: {
      level: levelArgConfig(isProjectAvailable, setting.hideOnLevel),
      value: valueArg,
    },
  }

  return command
}

/** Each settings contribution can supply a command while its owner is installed. */
export function settingsCommands(
  context: SettingsType,
  definitions: ResolvedExtensionSettings,
  isProjectAvailable: boolean,
  edit: CreateSettingsArgs['edit']
) {
  if (!context.commandBar?.includeSettings.currentSignal.value) return []
  return settingsWithCommandConfigs(context).flatMap((type) => {
    const [category, name] = type.split('.')
    if (!definitions[category]?.[name]) return []
    const command = createSettingsCommand({
      type,
      context,
      isProjectAvailable,
      edit,
    })
    return command ? [command] : []
  })
}
