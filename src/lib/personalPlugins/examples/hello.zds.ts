import type { Activate, Plugin } from '@zoo/zds-plugin'

const activate: Activate = (zds) => {
  zds.contribute('command', {
    id: 'hello',
    title: 'Say hello',
    run: () => zds.ui.notify('Hello from a local plugin!'),
  })
}

export default {
  metadata: {
    id: 'hello',
    name: 'Hello plugin',
    description:
      'A small starting point for your own tools. Show a greeting from the command palette.',
    version: '1.0.0',
    apiVersion: 1,
    permissions: ['ui.notify'],
  },
  activate,
} satisfies Plugin
