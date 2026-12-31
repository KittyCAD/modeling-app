import type { Activate, Plugin } from '@zoo/zds-plugin'

const activate: Activate = (zds) => {
  zds.contribute('settings', {
    fields: {
      greeting: {
        type: 'string',
        title: 'Greeting',
        description: 'The message shown by Say hello.',
        default: 'Hello from a local plugin!',
        maxLength: 1000,
      },
    },
  })
  zds.contribute('command', {
    id: 'hello',
    title: 'Say hello',
    run: () => zds.ui.notify(zds.settings.getString('greeting')),
  })
}

export default {
  metadata: {
    id: 'hello',
    name: 'Hello plugin',
    description:
      'A small starting point for your own tools. Customize a greeting and show it from the command palette.',
    version: '1.0.0',
    apiVersion: 1,
    permissions: ['ui.notify'],
  },
  activate,
} satisfies Plugin
