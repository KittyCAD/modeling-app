import { createElement, lazy } from 'react'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
const Zookeeper = lazy(async () => ({
  default: (await import('@src/lib/zookeeper/components/ProjectZookeeper'))
    .ProjectZookeeperPane,
}))
export const builtInAreas: AreaContribution[] = [
  {
    id: 'home.welcome',
    scope: 'global',
    label: 'Welcome',
    Component: ({ welcome }) =>
      createElement(
        'section',
        {
          'aria-label': 'Welcome',
          className: 'h-full overflow-auto p-4 lg:p-6',
        },
        welcome
      ),
  },
  {
    id: 'home.libraries',
    scope: 'global',
    label: 'Libraries',
    Component: ({ libraries }) =>
      createElement(
        'section',
        {
          'aria-label': 'Libraries',
          className:
            'grid h-full grid-rows-[auto_minmax(0,1fr)] gap-4 p-4 lg:p-6',
        },
        libraries
      ),
  },
  {
    id: 'api.tokens',
    scope: 'global',
    label: 'API tokens',
    Component: lazy(async () => ({
      default: (await import('@src/lib/workspaces/ApiAreas')).ApiTokens,
    })),
  },
  {
    id: 'api.usage',
    scope: 'global',
    label: 'API usage',
    Component: lazy(async () => ({
      default: (await import('@src/lib/workspaces/ApiAreas')).ApiUsage,
    })),
  },
  {
    id: 'files',
    scope: 'project',
    label: 'Project Files',
    Component: ({ Files, active, layout, onClose }) =>
      createElement(Files, { active, layout, onClose }),
  },
  { id: 'ttc', scope: 'project', label: 'Zookeeper', Component: Zookeeper },
]
