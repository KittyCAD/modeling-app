import { lazy } from 'react'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
export const apiAreas: AreaContribution[] = [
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
]
