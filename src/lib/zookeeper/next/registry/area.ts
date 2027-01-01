import { lazy } from 'react'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
const ProjectChatArea = lazy(async () => ({
  default: (await import('@src/lib/zookeeper/next/components/ProjectChat'))
    .ProjectChatArea,
}))
export const RecentChats = lazy(async () => ({
  default: (await import('@src/lib/zookeeper/components/RecentChats'))
    .RecentChats,
}))

const HomeComposer = lazy(async () => ({
  default: (await import('@src/lib/zookeeper/next/components/HomeComposer'))
    .HomeComposer,
}))

export const zookeeperArea: AreaContribution = {
  id: 'ttc',
  scope: 'project',
  label: 'Zookeeper',
  icon: 'sparkles',
  Component: ProjectChatArea,
  Unbound: HomeComposer,
}

export const homeComposerArea: AreaContribution = {
  id: 'home.composer',
  scope: 'global',
  label: 'Zookeeper',
  icon: 'sparkles',
  Component: HomeComposer,
}
