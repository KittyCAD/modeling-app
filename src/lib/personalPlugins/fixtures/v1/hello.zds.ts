import type { Plugin } from '@zoo/zds-plugin'

export default {
  metadata: {
    id: 'v1-hello',
    name: 'V1 Hello',
    description: 'Display a greeting from a personal plugin.',
    apiVersion: 1,
    permissions: ['ui.notify'],
  },
  activate(zds) {
    zds.contribute('command', {
      id: 'say-hello',
      title: 'Say hello',
      run() {
        zds.ui.notify('Hello from a V1 plugin!')
      },
    })
  },
} satisfies Plugin
