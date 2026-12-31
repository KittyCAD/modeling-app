import type { Plugin } from '@zoo/zds-plugin'

export default {
  metadata: {
    id: 'bolt-circle',
    name: 'Bolt Circle',
    apiVersion: 1,
    permissions: ['ui.notify'],
  },
  activate(zds) {
    zds.contribute('command', {
      id: 'spacing',
      title: 'Show hole spacing',
      run() {
        const diameter = 100
        const holes = 8
        const spacing = diameter * Math.sin(Math.PI / holes)
        zds.ui.notify(
          `${360 / holes} degrees apart, ${spacing.toFixed(2)} mm center to center`
        )
      },
    })
  },
} satisfies Plugin
