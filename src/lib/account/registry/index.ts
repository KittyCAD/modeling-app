import { lazy } from 'react'
import { contribute } from 'plankton'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import {
  workspaceAreasFacet,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'

const areas: AreaContribution[] = [
  {
    id: 'account.profile',
    label: 'Account',
    scope: 'global',
    icon: 'person',
    Component: lazy(async () => ({
      default: (await import('@src/lib/account/AccountAreas')).AccountArea,
    })),
  },
  {
    id: 'account.billing',
    label: 'Billing',
    scope: 'global',
    icon: 'logs',
    Component: lazy(async () => ({
      default: (await import('@src/lib/account/AccountAreas')).BillingArea,
    })),
  },
]
export default withProjectShellFeature(
  areas.map((area) => contribute(workspaceAreasFacet, () => area)),
  'account.areas'
)
