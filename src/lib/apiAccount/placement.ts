import { leaves, type Layout } from '@src/lib/workspaces/layout'
import type { GlobalAreaProps } from '@src/lib/workspaces/registry/contract'

export function shortcutTarget(root: Layout, areaId: string) {
  const matches = leaves(root).filter((item) => item.areaId === areaId)
  return matches.find((item) => !item.collapsed) ?? matches[0]
}

export function receivesShortcut(
  placement: GlobalAreaProps['placement'],
  areaId: string
) {
  if (!placement) return true
  const target = shortcutTarget(placement.arrangement.get(), areaId)
  return target?.id === placement.id && !target.collapsed
}
