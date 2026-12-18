import type { Plugin } from '@zoo/zds-plugin'

export interface PluginContracts {
  'fasteners/catalog@1': {
    find: (query: { diameter: number }) => { length: number }[]
  }
}

export default {
  metadata: {
    id: 'fasteners',
    name: 'Fastener catalog',
    apiVersion: 1,
    provides: ['fasteners/catalog@1'],
    permissions: ['plugin.serve'],
  },
  activate(zds) {
    zds.services<PluginContracts>().provide('fasteners/catalog@1', {
      find: ({ diameter }) => (diameter === 4 ? [{ length: 20 }] : []),
    })
  },
} satisfies Plugin
