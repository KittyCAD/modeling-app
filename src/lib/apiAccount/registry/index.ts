import { createElement, lazy } from 'react'
import { contribute, factory } from 'plankton'
import { createPlaygrounds } from '@src/lib/apiAccount/playgrounds'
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
const Recipes = lazy(async () => ({
  default: (await import('@src/lib/apiAccount/Recipes')).RecipesArea,
}))
const Playground = lazy(async () => ({
  default: (await import('@src/lib/apiAccount/ApiPlayground')).PlaygroundArea,
}))

// Share the focused Playground only between these two Areas in this registry.
const playgrounds = factory({
  key: 'api.playgrounds',
  create: () => {
    const targets = createPlaygrounds()
    const areas: AreaContribution[] = [
      {
        id: 'api.recipes',
        scope: 'global',
        label: 'API Recipes',
        icon: 'clipboard',
        Component: () => createElement(Recipes, { targets }),
      },
      {
        id: 'api.playground',
        scope: 'global',
        label: 'API Playground',
        icon: 'play',
        Component: () => createElement(Playground, { targets }),
      },
    ]
    return {
      items: areas.map((area) => contribute(workspaceAreasFacet, () => area)),
    }
  },
})

export default withProjectShellFeature(
  [
    ...apiAreas.map((area) => contribute(workspaceAreasFacet, () => area)),
    playgrounds,
  ],
  'apiAccount.areas'
)
