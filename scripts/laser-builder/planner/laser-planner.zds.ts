import type { Plugin } from '@zoo/zds-plugin'

export default {
  metadata: {
    id: 'laser-planner',
    name: 'Laser planner',
    version: '1.0.0',
    apiVersion: 1,
    permissions: [],
  },
  editor: {
    controller: './controller.ts',
    view: './view.tsx',
  },
} satisfies Plugin
