import { lazy } from 'react'
import { contribute } from 'plankton'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import {
  workspaceAreasFacet,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'

const apiAreas: AreaContribution[] = [
  {
    id: 'api.tokens',
    scope: 'global',
    label: 'API tokens',
    icon: 'code',
    Component: lazy(async () => ({
      default: (await import('@src/lib/apiAccount/ApiAreas')).ApiTokens,
    })),
  },
  {
    id: 'api.usage',
    scope: 'global',
    label: 'API usage',
    icon: 'logs',
    Component: lazy(async () => ({
      default: (await import('@src/lib/apiAccount/ApiAreas')).ApiUsage,
    })),
  },
  {
    id: 'api.integrations',
    scope: 'global',
    label: 'Integrations',
    icon: 'link',
    Component: lazy(async () => ({
      default: (await import('@src/lib/apiAccount/Integrations'))
        .IntegrationsArea,
    })),
  },
  {
    id: 'api.analytics',
    scope: 'global',
    label: 'Analytics',
    icon: 'scales',
    Component: lazy(async () => ({
      default: (await import('@src/lib/apiAccount/Analytics')).AnalyticsArea,
    })),
  },
]

export default withProjectShellFeature(
  apiAreas.map((area) => contribute(workspaceAreasFacet, () => area)),
  'apiAccount.areas'
)
