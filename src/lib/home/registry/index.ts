import { lazy } from 'react'
import { contribute, factory, provide } from 'plankton'
import { homeInvitation } from '@src/lib/home/registry/contract'
import { createHomeInvitation } from '@src/lib/home/startup'
import { authService } from '@src/lib/auth/registry/contract'
import { routerService } from '@src/registry/contracts/router'
import { settingsService } from '@src/registry/contracts/settings'
import { userFeaturesService } from '@src/registry/contracts/userFeatures'
import { observeService } from '@src/registry/inputs'
import {
  workspaceAreasFacet,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'

const homeAreas: AreaContribution[] = [
  {
    id: 'home.welcome',
    scope: 'global',
    label: 'Welcome',
    icon: 'person',
    Component: lazy(() => import('@src/lib/home/Welcome')),
  },
  {
    id: 'home.libraries',
    scope: 'global',
    label: 'Libraries',
    icon: 'library',
    Component: lazy(() => import('@src/lib/home/Libraries')),
  },
]

export default [
  ...homeAreas.map((area) => contribute(workspaceAreasFacet, () => area)),
  factory({
    dependencies: {
      router: observeService(routerService),
      auth: observeService(authService),
      settings: observeService(settingsService),
      features: observeService(userFeaturesService),
    },
    create({ router, auth, settings, features }) {
      const invitation = createHomeInvitation({
        location: () => router.current.value?.location.value,
        accountId: () => auth.current.value?.user.value?.id,
        settings: () => settings.current.value,
        features: () => features.current.value,
      })
      return {
        items: [provide(homeInvitation, invitation)],
        start: invitation.start,
      }
    },
  }),
]
