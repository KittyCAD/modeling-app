import {
  defaultLayoutConfig,
  DefaultLayoutPaneID,
  DefaultLayoutToolbarID,
} from '@src/lib/layout/configs/default'
import { zookeeperFocusConfig } from '@src/lib/layout/configs/zookeeperFocus'
import { AreaType, LayoutType } from '@src/lib/layout/types'
import type { Layout } from '@src/lib/layout/types'

export function createAiCadWorkspace(): Layout {
  const defaults = structuredClone(defaultLayoutConfig)
  if (
    defaults.type !== LayoutType.Splits ||
    zookeeperFocusConfig.type !== LayoutType.Splits
  ) {
    return defaults
  }
  const left = defaults.children.find(
    (child) => child.id === DefaultLayoutToolbarID.Left
  )
  const scene = defaults.children.find(
    (child) =>
      child.type === LayoutType.Simple &&
      child.areaType === AreaType.ModelingScene
  )
  const right =
    defaults.children.find(
      (child) => child.id === DefaultLayoutToolbarID.Right
    ) ??
    structuredClone(
      zookeeperFocusConfig.children.find(
        (child) => child.id === DefaultLayoutToolbarID.Right
      )
    )
  if (
    left?.type !== LayoutType.Panes ||
    !scene ||
    right?.type !== LayoutType.Panes
  )
    return defaults
  left.children = left.children.filter(
    (child) => child.id !== DefaultLayoutPaneID.Zookeeper
  )
  left.side = 'inline-start'
  left.activeIndices = []
  left.sizes = []
  return {
    ...defaults,
    orientation: 'inline',
    sizes: [0, 50, 50],
    children: [left, scene, right],
  }
}
