import { lazy } from 'react'
import { contribute } from 'plankton'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import {
  workspaceAreasFacet,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'

export default withProjectShellFeature(
  contribute(
    workspaceAreasFacet,
    (): AreaContribution => ({
      id: 'docs',
      scope: 'global',
      label: 'Docs',
      icon: 'file',
      Component: lazy(() => import('@src/lib/docs/Docs')),
      zookeeper: { placement: 'right' },
    })
  ),
  'docs.area'
)
