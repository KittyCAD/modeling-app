import {
  leaves,
  updateLayout,
  type Layout,
  type LayoutLeaf,
} from '@src/lib/workspaces/layout'

export const edges = ['left', 'right', 'above', 'below'] as const
export type Edge = (typeof edges)[number]
export type Destination = Edge | 'swap'

/** Removing the final child of a split is different from clearing an Area's type. */
function detach(root: Layout, id: string): Layout | undefined {
  if (root.id === id) return
  if (root.kind === 'area') return root
  const children: Layout[] = []
  const sizes: number[] = []
  for (const [i, child] of root.children.entries()) {
    const next = detach(child, id)
    if (next) {
      children.push(next)
      sizes.push(root.sizes[i])
    }
  }
  if (!children.length) return
  if (children.length === 1 && root.children.length > 1) return children[0]
  return { ...root, children, sizes }
}

export function removeArea(root: Layout, id: string): Layout {
  return leaves(root).some((a) => a.id === id)
    ? (detach(root, id) ?? root)
    : root
}

export function insertArea(
  root: Layout,
  target: string,
  item: LayoutLeaf,
  edge: Edge
): Layout {
  const direction =
    edge === 'left' || edge === 'right' ? 'horizontal' : 'vertical'
  const before = edge === 'left' || edge === 'above'
  function insert(node: Layout): Layout {
    if (node.kind === 'area') {
      if (node.id !== target) return node
      return {
        kind: 'split',
        id: crypto.randomUUID(),
        direction,
        sizes: [1, 1],
        children: before ? [item, node] : [node, item],
      }
    }
    const index = node.children.findIndex(
      (c) => c.kind === 'area' && c.id === target
    )
    if (index >= 0 && node.direction === direction) {
      const children = [...node.children],
        sizes = [...node.sizes]
      children.splice(index + (before ? 0 : 1), 0, item)
      const half = sizes[index] / 2
      sizes.splice(index, 1, half, half)
      return { ...node, children, sizes }
    }
    return { ...node, children: node.children.map(insert) }
  }
  return insert(root)
}

export function duplicateArea(root: Layout, id: string, edge: Edge): Layout {
  const source = leaves(root).find((a) => a.id === id)
  return source
    ? insertArea(
        root,
        id,
        { ...source, id: crypto.randomUUID(), collapsed: false },
        edge
      )
    : root
}

export function moveArea(
  root: Layout,
  id: string,
  target: string,
  destination: Destination
): Layout {
  const items = leaves(root)
  const source = items.find((a) => a.id === id)
  const other = items.find((a) => a.id === target)
  if (!source || !other || id === target) return root
  if (destination === 'swap') {
    const swap = (node: Layout): Layout => {
      if (node.kind === 'area')
        return node === source ? other : node === other ? source : node
      return { ...node, children: node.children.map(swap) }
    }
    return swap(root)
  }
  return insertArea(removeArea(root, id), target, source, destination)
}

export function changeType(
  root: Layout,
  id: string,
  area: Pick<LayoutLeaf, 'scope' | 'areaId' | 'binding'>
) {
  return updateLayout(root, id, (node) =>
    node.kind === 'area'
      ? {
          ...node,
          ...area,
          binding: area.binding,
          config:
            node.areaId === area.areaId && node.scope === area.scope
              ? node.config
              : undefined,
        }
      : node
  )
}
