import { personalResources } from '@src/lib/zookeeper/registry/resources'
import { chatBehavior } from '@src/lib/zookeeper/registry/chatBehavior'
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
import { computed } from '@preact/signals-core'
import { DefaultLayoutPaneID } from '@src/lib/layout/configs/default'
import { getOpenPanes } from '@src/lib/layout/utils'
import { projectNaming } from '@src/lib/zookeeper/registry/projectNaming'
import { zookeeperRuntimeRegistryItem } from '@src/lib/zookeeper/registry/runtime'

import {
  nullableStatusBarItem,
  statusBarLocalItemsFacet,
} from '@src/lib/statusBar/registry/contract'
import {
  factory as defineFactory,
  contribute,
  type Extension,
  type Factory,
} from 'plankton'
import { createElement, lazy, Suspense } from 'react'
import { observations as layoutObservations } from '@src/lib/layout/registry/contract'

const ZookeeperCreditsMenu = lazy(async () => {
  const { ZookeeperCreditsMenu } = await import(
    '@src/components/ZookeeperCreditsMenu'
  )
  return { default: ZookeeperCreditsMenu }
})

const ZookeeperCreditsStatusBarItem = () =>
  createElement(
    Suspense,
    { fallback: null },
    createElement(ZookeeperCreditsMenu)
  )
const zookeeperCreditsStatusBarItem = defineFactory({
  dependencies: { layout: layoutObservations },
  key: 'zookeeper.credits-status-bar-item',
  create: ({ layout: layoutInputs }) => {
    const layout = computed(() => layoutInputs.layoutService.current.value)
    const item = computed(() => {
      const layoutSystem = layout.value

      return nullableStatusBarItem(
        layoutSystem &&
          getOpenPanes({ rootLayout: layoutSystem.signal.value }).includes(
            DefaultLayoutPaneID.Zookeeper
          )
          ? {
              id: 'zookeeper-credits',
              scopes: ['file'],
              component: ZookeeperCreditsStatusBarItem,
            }
          : null
      )
    })

    return {
      items: [contribute(statusBarLocalItemsFacet, () => item.value)],
    }
  },
}) satisfies Factory

// Home and project workspaces depend on these areas throughout the app lifetime.
const zookeeper = [
  zookeeperRuntimeRegistryItem,
  zookeeperCreditsStatusBarItem,
  contribute(workspaceAreasFacet, () => zookeeperArea),
  contribute(workspaceAreasFacet, () => homeComposerArea),
  composerDrafts,
  personalResources,
  projectNaming,
  chatBehavior,
  recentChatsArea,
  zookeeperDocking,
  composerLauncher,
  homeComposerHandoff,
] satisfies Extension

export default zookeeper
