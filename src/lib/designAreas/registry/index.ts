import { lazy } from 'react'
import { contribute } from 'plankton'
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
    icon: 'factory',
    Component: Manufacturing,
  },
  {
    id: 'interface',
    scope: 'global',
    label: 'Interface',
    icon: 'layout',
    Component: Interface,
  },
]

export default withProjectShellFeature(
  areas.map((area) => contribute(workspaceAreasFacet, () => area)),
  'designAreas.areas'
)
