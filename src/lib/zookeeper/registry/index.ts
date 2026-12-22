import { composerDrafts } from '@src/lib/zookeeper/registry/drafts'
import { zookeeperDocking } from '@src/lib/zookeeper/registry/docking'
import { recentChatsArea } from '@src/lib/zookeeper/registry/recentChats'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import {
  composerLauncher,
  homeComposerHandoff,
} from '@src/lib/zookeeper/registry/composer'
import {
  homeComposerArea,
  zookeeperArea,
} from '@src/lib/zookeeper/registry/area'
import { useSignals } from '@preact/signals-react/runtime'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { observations as authInputs } from '@src/lib/auth/registry/contract'
import { BillingTransition } from '@src/lib/billing/machine'
import { observations as billingInputs } from '@src/lib/billing/registry/contract'
import { zookeeperRuntimeRegistryItem } from '@src/lib/zookeeper/registry/runtime'

import {
  factory as defineFactory,
  contribute,
  type Extension,
  type Factory,
} from 'plankton'
import { createElement, lazy, Suspense, useEffect } from 'react'

const ZookeeperCreditsMenu = lazy(async () => {
  const { ZookeeperCreditsMenu } = await import(
    '@src/components/ZookeeperCreditsMenu'
  )
  return { default: ZookeeperCreditsMenu }
})

const zookeeperCredits = defineFactory({
  dependencies: { billing: billingInputs, auth: authInputs },
  key: 'zookeeper.credits-header',
  create: ({ billing, auth }) => {
    function Credits() {
      useSignals()
      const service = billing.billingService.current.value
      const apiToken = auth.authService.current.value?.token.value
      useEffect(() => {
        // Direct project links can bypass Home's initial balance request.
        if (!service || !apiToken) return
        const current = service.context.peek()
        if (!current.lastFetch && !current.updateApiToken)
          service.send({ type: BillingTransition.Update, apiToken })
      }, [service, apiToken])
      const billingContext = service?.context.value
      if (!billingContext) return null
      return createElement(
        Suspense,
        { fallback: null },
        createElement(ZookeeperCreditsMenu, { billingContext })
      )
    }
    return {
      items: [
        contribute(appHeaderEndItemsFacet, () => ({
          id: 'zookeeper-credits',
          order: 990,
          Component: Credits,
        })),
      ],
    }
  },
}) satisfies Factory

// Home and project workspaces depend on these areas throughout the app lifetime.
const zookeeper = [
  zookeeperRuntimeRegistryItem,
  zookeeperCredits,
  contribute(workspaceAreasFacet, () => zookeeperArea),
  contribute(workspaceAreasFacet, () => homeComposerArea),
  composerDrafts,
  recentChatsArea,
  zookeeperDocking,
  composerLauncher,
  homeComposerHandoff,
] satisfies Extension

export default zookeeper
