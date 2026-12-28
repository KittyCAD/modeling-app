import { defineSetting, stored } from '@src/lib/settings/extensionSettings'
import type { SettingsLevel } from '@src/lib/settings/settingsTypes'
const MS_IN_MINUTE = 1000 * 60
export const engineConnectionPreferences = {
  app: {
    machineApi: defineSetting<boolean>(
      {
        defaultValue: false,
        hideOnLevel: 'project',
        hideOnPlatform: 'web',
        description:
          'Whether to enable Machine API discovery and printing controls on desktop.',
        validate: (v) => typeof v === 'boolean',
        commandConfig: {
          inputType: 'boolean',
        },
      },
      stored('app', 'machine_api', 'boolean')
    ),
    streamIdleMode: defineSetting<number | undefined>({
      defaultValue: 1 * MS_IN_MINUTE,
      hideOnLevel: 'project',
      hideOnPlatform: 'both',
      description: 'Save bandwidth & battery.',
      validate: (v) =>
        v === undefined ||
        (Number.isInteger(v) && v >= 0 && v <= 60 * MS_IN_MINUTE),
      commandConfig: {
        inputType: 'options',
        defaultValueFromContext: (context) =>
          context.app.streamIdleMode.current,
        options: (cmdContext, settingsContext) =>
          [
            undefined,
            5 * 1000,
            30 * 1000,
            1 * MS_IN_MINUTE,
            2 * MS_IN_MINUTE,
            5 * MS_IN_MINUTE,
            15 * MS_IN_MINUTE,
            30 * MS_IN_MINUTE,
            60 * MS_IN_MINUTE,
          ].map((v) => ({
            name:
              v === undefined
                ? 'Off'
                : v < MS_IN_MINUTE
                  ? `${Math.floor(v / 1000)} seconds`
                  : `${Math.floor(v / MS_IN_MINUTE)} minutes`,
            value: v,
            isCurrent:
              v ===
              settingsContext.app.streamIdleMode[
                cmdContext.argumentsToSubmit.level as SettingsLevel
              ],
          })),
      },
    }),
  },
}
