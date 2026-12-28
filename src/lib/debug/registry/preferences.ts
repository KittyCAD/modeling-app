import { defineSetting, stored } from '@src/lib/settings/extensionSettings'
export const debugPreferences = {
  debug: {
    showPanel: defineSetting<boolean>(
      {
        defaultValue: false,
        description:
          'Whether to show the Variables, Logs, and Debug pane development tools.',
        validate: (v) => typeof v === 'boolean',
        commandConfig: {
          inputType: 'boolean',
        },
      },
      stored('debug', 'show_panel', 'boolean', true)
    ),
    showModelingMachineState: defineSetting<boolean>(
      {
        defaultValue: false,
        description:
          'Whether to show the current modeling machine state in the status bar.',
        validate: (v) => typeof v === 'boolean',
        commandConfig: {
          inputType: 'boolean',
        },
      },
      stored('debug', 'show_modeling_machine_state', 'boolean', true)
    ),
  },
}
