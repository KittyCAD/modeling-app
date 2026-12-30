import { deferOperation } from '@src/lib/commands/operation'
import { signal } from '@preact/signals-core'

import type { CommandArgumentConfig } from '@src/lib/commandTypes'
import { defineCommandSet } from '@src/lib/commands/defineCommandSet'
import { isDesktop } from '@src/lib/isDesktop'
import { getPropertyByPath } from '@src/lib/objectPropertyByPath'
import type { SettingsType } from '@src/lib/settings/initialSettings'
import type {
  SetEventTypes,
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
): CommandArgumentConfig<SettingsLevel, SettingsType> => ({
  inputType: 'options' as const,
  required: true,
  defaultValue:
    isProjectAvailable && hideOnLevel !== 'project' ? 'project' : 'user',
  skip: true,
  options:
    isProjectAvailable && hideOnLevel !== 'project'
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
  send: (event: SetEventTypes) => void
}

// Takes a Setting with a commandConfig and creates a Command
// that can be used in the CommandBar component.
export function createSettingsCommand({
  type,
  context,
  isProjectAvailable,
  send,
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
  } as CommandArgumentConfig<S['default'], SettingsType>

  // If the setting is a boolean, we coerce it into an options input type
  if (valueArgConfig.inputType === 'boolean') {
    valueArgConfig = {
      ...valueArgConfig,
      inputType: 'options',
      options: (cmdBarContext, machineContext) => {
        const setting = getPropertyByPath(
          machineContext ?? context,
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

  // Bind the options and defaults to the settings that opened this command.
  type Change = { type: string; data?: SetEventTypes['data'] }
  const [command] = defineCommandSet<
    { id: 'settings'; event: Change; context: SettingsType; review: undefined },
    Record<string, { level: SettingsLevel; value: S['default'] }>
  >({
    groupId: 'settings',
    scopes: GLOBAL_COMMAND_SCOPES,
    target: signal(context),
    reviewInputs: undefined,
    forceDisable: false,
    showExperimentalCommands: false,
    operation: deferOperation(({ data }) => {
      if (!data || !('value' in data) || !('level' in data))
        return new Error('Invalid data submitted to settings command')
      send({ type: `set.${type}`, data })
    }),
    commandBarConfig: {
      [type]: {
        displayName: `Settings · ${type
          .split('.')
          .map((segment, index) =>
            index === 1 && setting.title
              ? setting.title
              : formatSettingsLabel(segment)
          )
          .join(' · ')}`,
        description: setting.description,
        icon: 'settings',
        args: {
          level: levelArgConfig(isProjectAvailable, setting.hideOnLevel),
          value: valueArgConfig,
        },
      },
    },
  })
  return command ?? null
}
