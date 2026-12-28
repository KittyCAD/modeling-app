import { defineSetting, stored } from '@src/lib/settings/extensionSettings'
import type { SettingsLevel } from '@src/lib/settings/settingsTypes'
import { Themes } from '@src/lib/theme'
import { isEnumMember } from '@src/lib/types'
export const appearancePreferences = {
  app: {
    theme: defineSetting<Themes>({
      hideOnLevel: 'project',
      defaultValue: Themes.System,
      description: 'The overall appearance of the app.',
      validate: (v) => isEnumMember(v, Themes),
      commandConfig: {
        inputType: 'options',
        defaultValueFromContext: (context) => context.app.theme.current,
        options: (cmdContext, settingsContext) =>
          Object.values(Themes).map((v) => ({
            name: v,
            value: v,
            isCurrent: settingsContext.app.theme.shouldShowCurrentLabel(
              cmdContext.argumentsToSubmit.level as SettingsLevel,
              v
            ),
          })),
      },
    }),
    shininess: defineSetting<'flat' | 'subtle' | 'polished'>(
      {
        hideOnLevel: 'project',
        defaultValue: 'subtle',
        description: 'How shiny the appearance of the app is.',
        validate: (value) =>
          value === 'flat' || value === 'subtle' || value === 'polished',
        commandConfig: {
          inputType: 'options',
          defaultValueFromContext: (context) => context.app.shininess.current,
          options: [
            { name: 'Flat', value: 'flat' },
            { name: 'Subtle', value: 'subtle' },
            { name: 'Polished', value: 'polished' },
          ],
        },
      },
      stored('app', 'shininess', 'string')
    ),
    reduceMotion: defineSetting<boolean>(
      {
        defaultValue: false,
        hideOnLevel: 'project',
        description:
          'Show the composer and workspace areas immediately, without animation. System reduced motion preferences are always respected.',
        validate: (value) => typeof value === 'boolean',
        commandConfig: { inputType: 'boolean' },
      },
      stored('app', 'reduce_motion', 'boolean')
    ),
  },
}
