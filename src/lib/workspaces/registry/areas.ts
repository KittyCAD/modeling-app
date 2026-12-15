import { createElement, lazy } from 'react'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
const Zookeeper = lazy(async () => ({
  default: (await import('@src/lib/zookeeper/components/ProjectZookeeper'))
    .ProjectZookeeperPane,
}))
export const builtInAreas: AreaContribution[] = [
  {
    id: 'home.projects',
    scope: 'global',
    label: 'Project Browser',
    Component: ({ browser }) =>
      createElement('div', { className: 'contents' }, browser),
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
