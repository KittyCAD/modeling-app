import { lazy } from 'react'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
const Zookeeper = lazy(async () => ({
  default: (await import('@src/lib/zookeeper/components/ProjectZookeeper'))
    .ProjectZookeeperPane,
}))
export const zookeeperArea: AreaContribution = {
  id: 'ttc',
  scope: 'project',
  label: 'Zookeeper',
  icon: 'sparkles',
  Component: Zookeeper,
}
