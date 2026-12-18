import type { Plugin } from '@zoo/zds-plugin'

export interface PluginContracts {
  'fasteners/catalog@1': {
    find: (query: { diameter: number }) => { length: number }[]
  }
}

export default {
  metadata: {
    id: 'bolt',
    name: 'Bolt finder',
    apiVersion: 1,
    requires: ['fasteners/catalog@1'],
    permissions: ['plugin.call', 'ui.notify'],
  },
  activate(zds) {
    const catalog = zds.services<PluginContracts>()
    zds.contribute('command', {
      id: 'lookup',
      title: 'Find an M4 bolt',
      run() {
        const bolts = catalog.call('fasteners/catalog@1', 'find', {
          diameter: 4,
        })
        zds.ui.notify(
          bolts.length ? `M4 × ${bolts[0].length} mm` : 'No matching bolt'
        )
      },
    })
  },
} satisfies Plugin
