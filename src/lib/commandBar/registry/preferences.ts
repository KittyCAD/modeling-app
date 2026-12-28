import { defineSetting, stored } from '@src/lib/settings/extensionSettings'
export const commandBarPreferences = {
  commandBar: {
    includeSettings: defineSetting<boolean>(
      {
        defaultValue: true,
        description: 'Whether to include settings in the command bar.',
        validate: (v) => typeof v === 'boolean',
        commandConfig: {
          inputType: 'boolean',
        },
      },
      stored('command_bar', 'include_settings', 'boolean', true)
    ),
  },
}
