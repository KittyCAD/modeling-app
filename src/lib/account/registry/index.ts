import { lazy } from 'react'
import { contribute } from 'plankton'
import {
  workspaceAreasFacet,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'

const areas: AreaContribution[] = [
  {
    id: 'account.profile',
    label: 'Account',
    mnemonic: 'xa',
    scope: 'global',
    icon: 'person',
    Component: lazy(async () => ({
      default: (await import('@src/lib/account/AccountAreas')).AccountArea,
    })),
  },
  {
    id: 'account.billing',
    label: 'Billing',
    mnemonic: 'xb',
    scope: 'global',
    icon: 'logs',
    Component: lazy(async () => ({
      default: (await import('@src/lib/account/AccountAreas')).BillingArea,
    })),
  },
]
export default areas.map((area) => contribute(workspaceAreasFacet, () => area))
