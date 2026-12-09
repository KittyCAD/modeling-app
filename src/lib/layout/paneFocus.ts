import { LayoutType } from '@src/lib/layout/types'
import type { Layout, Orientation } from '@src/lib/layout/types'
import { hasPaneGroups, isFullyCollapsed } from '@src/lib/layout/utils'

export function collapseUnfocusedPanes(
  layout: Layout,
  focusedPaneId: string
): Layout {
  function collapse(
    node: Layout,
    parent?: { orientation: Orientation; size: number }
  ): Layout {
    if (node.id === focusedPaneId) return node
    if (node.type === LayoutType.Simple) {
      return {
        id: `pane-focus-${node.id}`,
        label: node.label,
        type: LayoutType.Panes,
        side: `${parent?.orientation ?? 'block'}-start`,
        splitOrientation: parent?.orientation === 'block' ? 'inline' : 'block',
        onExpandSize: parent?.size,
        children: [{ ...node, icon: 'model' }],
        activeIndices: [],
        sizes: [],
        minimizedPaneIds: [node.id],
      }
    }
    if (node.type === LayoutType.Panes) {
      const children = [...node.children]
      const activeIndices: number[] = []
      const sizes: number[] = []
      const minimizedPaneIds = new Set(node.minimizedPaneIds)
      for (const [position, index] of node.activeIndices.entries()) {
        const pane = node.children[index]
        if (!pane) continue
        const nested = hasPaneGroups(pane)
        if (nested) children[index] = { ...collapse(pane), icon: pane.icon }
        if (nested || pane.id === focusedPaneId) {
          activeIndices.push(index)
          sizes.push(node.sizes[position])
        } else {
          minimizedPaneIds.add(pane.id)
        }
      }
      const total = sizes.reduce((sum, size) => sum + size, 0)
      const result = {
        ...node,
        children,
        activeIndices,
        sizes: sizes.map((size) =>
          total > 0 ? (size * 100) / total : 100 / sizes.length
        ),
        minimizedPaneIds: [...minimizedPaneIds],
      }
      if (parent && !isFullyCollapsed(node) && isFullyCollapsed(result)) {
        result.onExpandSize = parent.size
      }
      return result
    }

    // The renderer fits collapsed rails to their contents. Keep the split sizes
    // so branches can reclaim their original space when reopened after an edit.
    return {
      ...node,
      children: node.children.map((child, index) =>
        collapse(child, {
          orientation: node.orientation,
          size: node.sizes[index],
        })
      ),
    }
  }

  return collapse(layout)
}
