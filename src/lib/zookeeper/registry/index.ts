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
import { zookeeperRuntimeRegistryItem } from '@src/lib/zookeeper/registry/runtime'

import {
  nullableStatusBarItem,
  statusBarLocalItemsFacet,
} from '@src/lib/statusBar/registry/contract'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { factory as defineFactory, contribute, type Factory } from 'plankton'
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
const zookeeper = createZdsPlugin({
  id: 'zookeeper',
  title: 'Zookeeper',
  description: 'AI-assisted modeling conversation and project editing tools.',
  items: [
    zookeeperRuntimeRegistryItem,
    zookeeperCreditsStatusBarItem,
    [
      contribute(workspaceAreasFacet, () => zookeeperArea),
      contribute(workspaceAreasFacet, () => homeComposerArea),
      composerDrafts,
      recentChatsArea,
      zookeeperDocking,
      composerLauncher,
      homeComposerHandoff,
    ],
  ],
  defaultSetting: 'core',
})

export default zookeeper
