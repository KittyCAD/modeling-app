import { defineSetting, stored } from '@src/lib/settings/extensionSettings'
export const zookeeperPreferences = {
  app: {
    chatColorScheme: defineSetting<'blue' | 'green'>(
      {
        title: 'Chat color scheme',
        hideOnLevel: 'project',
        defaultValue: 'green',
        description:
          'Choose the accent color for Zookeeper messages and controls.',
        validate: (value) => value === 'blue' || value === 'green',
        commandConfig: {
          inputType: 'options',
          defaultValueFromContext: (context) =>
            context.app.chatColorScheme.current,
          options: [
            { name: 'Zoo blue', value: 'blue' },
            { name: 'Zookeeper Green', value: 'green' },
          ],
        },
      },
      stored('app', 'chat_color_scheme', 'string')
    ),
    zookeeperMode: defineSetting<string | undefined>({
      feedback: false,
      defaultValue: undefined,
      hideOnPlatform: 'both',
      validate: (v) =>
        v === undefined || (typeof v === 'string' && v.length > 0),
      description: 'The default reasoning mode for Zookeeper.',
    }),
  },
}
