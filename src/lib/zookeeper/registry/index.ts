import { launchFacet } from '@src/lib/navigation/registry/launch'
import { promptLaunch } from '@src/lib/zookeeper/registry/launch'
import { composerDrafts } from '@src/lib/zookeeper/registry/drafts'
import { zookeeperDocking } from '@src/lib/zookeeper/registry/docking'
import { recentChatsArea } from '@src/lib/zookeeper/registry/recentChats'
import { chatBehavior } from '@src/lib/zookeeper/registry/chatBehavior'
import { skillResources } from '@src/lib/zookeeper/registry/skillResources'
import { projectNaming } from '@src/lib/zookeeper/registry/projectNaming'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import {
  composerLauncher,
  homeComposerHandoff,
} from '@src/lib/zookeeper/registry/composer'
import { homeComposerArea } from '@src/lib/zookeeper/registry/area'
import { useSignals } from '@preact/signals-react/runtime'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { observations as billingInputs } from '@src/lib/billing/registry/contract'
import { zookeeperRuntimeRegistryItem } from '@src/lib/zookeeper/registry/runtime'

import {
  factory as defineFactory,
  contribute,
  type Extension,
  type Factory,
} from 'plankton'
import { createElement, lazy, Suspense } from 'react'

const ZookeeperCreditsMenu = lazy(async () => {
  const { ZookeeperCreditsMenu } = await import(
    '@src/lib/zookeeper/ZookeeperCreditsMenu'
  )
  return { default: ZookeeperCreditsMenu }
})

const zookeeperCredits = defineFactory({
  dependencies: { billing: billingInputs },
  key: 'zookeeper.credits-header',
  create: ({ billing }) => {
    function Credits() {
      useSignals()
      const service = billing.billingService.current.value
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
  contribute(launchFacet, () => promptLaunch),
  zookeeperRuntimeRegistryItem,
  zookeeperCredits,
  contribute(workspaceAreasFacet, () => homeComposerArea),
  chatBehavior,
  projectNaming,
  skillResources,
  composerDrafts,
  recentChatsArea,
  zookeeperDocking,
  composerLauncher,
  homeComposerHandoff,
] satisfies Extension

export default zookeeper
