import { lazy } from 'react'
import { contribute } from 'plankton'
import {
  workspaceAreasFacet,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'

const areas: AreaContribution[] = [
  {
    id: 'cad',
    scope: 'global',
    label: 'Projects',
    icon: 'model',
    Component: lazy(() => import('@src/lib/homeProjects/Projects')),
  },
]
export default areas.map((area) => contribute(workspaceAreasFacet, () => area))
