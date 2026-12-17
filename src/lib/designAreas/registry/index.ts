import { lazy } from 'react'
import { contribute } from 'plankton'
import { RecentChats } from '@src/lib/designAreas/RecentChats'
import { Composer } from '@src/lib/designAreas/Composer'
import { Manufacturing, Interface } from '@src/lib/designAreas/DesignAreas'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import {
  type AreaContribution,
  workspaceAreasFacet,
} from '@src/lib/workspaces/registry/contract'

const Design = lazy(() => import('@src/lib/designAreas/Design'))

const areas: AreaContribution[] = [
  {
    id: 'cad',
    scope: 'global',
    label: 'Design',
    icon: 'model',
    Component: Design,
  },
  {
    id: 'manufacturing',
    scope: 'global',
    label: 'Manufacturing',
    icon: 'printer3d',
    Component: Manufacturing,
  },
  {
    id: 'interface',
    scope: 'global',
    label: 'Interface',
    icon: 'layout',
    Component: Interface,
  },
  {
    id: 'composer',
    scope: 'global',
    label: 'Zookeeper',
    icon: 'sparkles',
    Component: Composer,
  },
  {
    id: 'recent-chats',
    scope: 'global',
    label: 'Recent Chats',
    icon: 'chat',
    Component: RecentChats,
  },
]

export default withProjectShellFeature(
  areas.map((area) => contribute(workspaceAreasFacet, () => area)),
  'designAreas.areas'
)
