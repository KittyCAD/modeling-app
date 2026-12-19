import { lazy } from 'react'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
import { ProjectChatArea } from '@src/lib/zookeeper/components/ProjectChat'

export const zookeeperArea: AreaContribution = {
  id: 'ttc',
  scope: 'project',
  label: 'Zookeeper',
  icon: 'sparkles',
  Component: ProjectChatArea,
}

const HomeComposer = lazy(async () => ({
  default: (await import('@src/lib/zookeeper/components/HomeComposer'))
    .HomeComposer,
}))

export const homeComposerArea: AreaContribution = {
  id: 'home.composer',
  scope: 'global',
  label: 'Zookeeper',
  icon: 'sparkles',
  Component: HomeComposer,
}
