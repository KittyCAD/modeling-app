import { lazy } from 'react'
import { contribute } from 'plankton'
import { tokenSession } from '@src/lib/apiAccount/registry/tokenSession'
import {
  workspaceAreasFacet,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'

const apiAreas: AreaContribution[] = [
  {
    id: 'interface',
    scope: 'global',
    label: 'Interface',
    mnemonic: 'i',
    icon: 'layout',
    Component: lazy(async () => ({
      default: (await import('@src/lib/apiAccount/Interface')).Interface,
    })),
  },
  {
    id: 'api.tokens',
    scope: 'global',
    label: 'API tokens',
    mnemonic: 'k',
    icon: 'code',
    Component: lazy(async () => ({
      default: (await import('@src/lib/apiAccount/ApiAreas')).ApiTokens,
    })),
  },
  {
    id: 'api.usage',
    scope: 'global',
    label: 'API usage',
    mnemonic: 'u',
    icon: 'logs',
    Component: lazy(async () => ({
      default: (await import('@src/lib/apiAccount/ApiAreas')).ApiUsage,
    })),
  },
  {
    id: 'api.integrations',
    scope: 'global',
    label: 'Integrations',
    mnemonic: 'g',
    icon: 'link',
    Component: lazy(async () => ({
      default: (await import('@src/lib/apiAccount/Integrations'))
        .IntegrationsPanel,
    })),
  },
  {
    id: 'api.analytics',
    scope: 'global',
    label: 'Analytics',
    mnemonic: 'y',
    icon: 'scales',
    Component: lazy(async () => ({
      default: (await import('@src/lib/apiAccount/Analytics')).AnalyticsArea,
    })),
  },
  {
    // Preserve the placement ID in existing user-defined workspaces.
    id: 'api.playground',
    scope: 'global',
    label: 'API reference',
    mnemonic: 'r',
    icon: 'layout',
    Component: lazy(async () => ({
      default: (await import('@src/lib/apiAccount/ApiReference')).ApiReference,
    })),
  },
]

export default [
  tokenSession,
  ...apiAreas.map((area) => contribute(workspaceAreasFacet, () => area)),
]
