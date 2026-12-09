import { DefaultLayoutToolbarID } from '@src/lib/layout/configs/default'
import { AreaType, LayoutType } from '@src/lib/layout/types'
import type {
  Layout,
  Orientation,
  PaneChild,
  PaneLayout,
  SplitLayout,
} from '@src/lib/layout/types'
import {
  findLayoutChildNode,
  findLayoutParentNode,
  hasPaneGroups,
  togglePaneLayoutNode,
  wrapModelingSceneInPane,
} from '@src/lib/layout/utils'

export type PaneDock = 'left' | 'right' | 'top' | 'bottom' | 'stack'

export function paneDockAt(x: number, y: number): PaneDock {
  const distance = Math.min(x, 1 - x, y, 1 - y)
  if (distance > 0.34) return 'stack'
  if (distance === x) return 'left'
  if (distance === 1 - x) return 'right'
  return distance === y ? 'top' : 'bottom'
}

function asPaneChild(node: Layout): PaneChild | undefined {
  if ('icon' in node) return node as PaneChild
  if (
    node.type === LayoutType.Simple &&
    node.areaType === AreaType.ModelingScene
  ) {
    return { ...node, icon: 'model' }
  }
}

function removeChild(parent: PaneLayout, id: string) {
  const index = parent.children.findIndex((child) => child.id === id)
  parent.children.splice(index, 1)
  parent.activeIndices = parent.activeIndices.map((i) =>
    i > index ? i - 1 : i
  )
  if (parent.minimizedPaneIds) {
    const replacement = parent.tabGroups
      ?.find((tabs) => tabs.includes(id))
      ?.find((tabId) => tabId !== id)
    parent.minimizedPaneIds = [
      ...new Set(
        parent.minimizedPaneIds.flatMap((item) =>
          item !== id ? [item] : replacement ? [replacement] : []
        )
      ),
    ]
  }
  parent.tabGroups = parent.tabGroups
    ?.map((group) => group.filter((item) => item !== id))
    .filter((group) => group.length > 1)
}

export function railDockAnchor(
  layout: Layout,
  sourceId: string,
  targetId: string
) {
  const group = findLayoutParentNode({
    rootLayout: layout,
    targetNodeId: targetId,
  })
  if (group?.type !== LayoutType.Panes) return
  if (sourceId !== targetId) return targetId
  return group.tabGroups
    ?.find((ids) => ids.includes(targetId))
    ?.find((id) => id !== sourceId)
}

export function dockPaneInRail(
  original: Layout,
  sourceId: string,
  targetId: string,
  before: boolean
): Layout {
  const anchor = railDockAnchor(original, sourceId, targetId)
  if (!anchor) return original
  const root = structuredClone(original)
  const source = findLayoutChildNode({
    rootLayout: root,
    targetNodeId: sourceId,
  })
  const sourceParent = findLayoutParentNode({
    rootLayout: root,
    targetNodeId: sourceId,
  })
  const group = findLayoutParentNode({ rootLayout: root, targetNodeId: anchor })
  const pane = source && asPaneChild(source)
  if (
    !source ||
    !pane ||
    !sourceParent ||
    group?.type !== LayoutType.Panes ||
    findLayoutChildNode({ rootLayout: source, targetNodeId: anchor })
  )
    return original

  const sourceTabs =
    sourceParent.type === LayoutType.Panes
      ? sourceParent.tabGroups?.find((ids) => ids.includes(sourceId))
      : undefined
  const minimized =
    sourceParent.type === LayoutType.Panes &&
    sourceParent.minimizedPaneIds?.some(
      (id) => id === sourceId || sourceTabs?.includes(id)
    )
  let next = detachPane(root, sourceId, sourceParent, group)
  const tabs = group.tabGroups?.find((ids) => ids.includes(anchor))
  let insert = group.children.findIndex(({ id }) =>
    (tabs ?? [anchor]).includes(id)
  )
  if (!before) {
    insert++
    while (tabs?.includes(group.children[insert]?.id)) insert++
  }
  group.children.splice(insert, 0, pane)
  group.activeIndices = group.activeIndices.map((index) =>
    index >= insert ? index + 1 : index
  )
  if (minimized) {
    group.minimizedPaneIds = [...(group.minimizedPaneIds ?? []), sourceId]
  } else {
    next = togglePaneLayoutNode({
      rootLayout: next,
      targetNodeId: sourceId,
      shouldExpand: true,
      paneOpenBehavior: 'multiple',
    })
  }
  return mergeAlignedPaneSplits(original, next)
}

function removeSplitChild(root: Layout, childId: string) {
  const parent = findLayoutParentNode({
    rootLayout: root,
    targetNodeId: childId,
  })
  if (parent?.type !== LayoutType.Splits) return
  const index = parent.children.findIndex((child) => child.id === childId)
  parent.children.splice(index, 1)
  const [size] = parent.sizes.splice(index, 1)
  const neighbor = parent.sizes.findIndex((size) => size > 0)
  if (neighbor >= 0) parent.sizes[neighbor] += size
  if (!parent.children.length) removeSplitChild(root, parent.id)
}

function pruneUnarySplits(node: Layout, isRoot = true): Layout {
  if (node.type === LayoutType.Panes) {
    node.children = node.children.map((child) => {
      const pruned = pruneUnarySplits(child, false)
      return pruned === child ? child : { ...pruned, icon: child.icon }
    })
    return node
  }
  if (node.type !== LayoutType.Splits) return node
  node.children = node.children.map((child) => pruneUnarySplits(child, false))
  return !isRoot && node.children.length === 1 ? node.children[0] : node
}

function singleOpenPane(child: Layout | undefined, size: number | undefined) {
  if (!child || typeof size !== 'number' || !Number.isFinite(size) || size <= 0)
    return
  if (
    child.type === LayoutType.Simple &&
    child.areaType === AreaType.ModelingScene
  ) {
    return {
      pane: { ...child, icon: 'model' } satisfies PaneChild,
      group: undefined,
    }
  }
  // An action toolbar still owns its registered panes when they are closed.
  if (
    child.type !== LayoutType.Panes ||
    child.activeIndices.length !== 1 ||
    child.minimizedPaneIds?.length ||
    (child.actions?.length && child.children.length > 1)
  )
    return
  const pane = child.children[child.activeIndices[0]]
  if (
    pane &&
    !hasPaneGroups(pane) &&
    !child.tabGroups?.some((tabs) => tabs.length > 1 && tabs.includes(pane.id))
  ) {
    return { pane, group: child }
  }
}

function isEmptyPaneSlot(child: Layout, size: number) {
  return (
    size === 0 &&
    child.type === LayoutType.Panes &&
    !child.activeIndices.length &&
    !child.minimizedPaneIds?.length
  )
}

export function mergeAlignedPaneSplits(
  original: Layout,
  updated: Layout,
  newFullSpanId?: string
): Layout {
  const root = pruneUnarySplits(updated)

  function mergeChildren(node: Layout) {
    if (node.type === LayoutType.Simple) return
    node.children.forEach(mergeChildren)
    if (node.type !== LayoutType.Splits) return
    const previous = findLayoutChildNode({
      rootLayout: original,
      targetNodeId: node.id,
    })
    // A freshly created split already reflects the user's drop preview.
    if (previous?.type !== LayoutType.Splits) return

    const existingNeighbors = new Map<string, string>()
    let previousPaneId: string | undefined
    for (const [index, child] of previous.children.entries()) {
      const size = previous.sizes[index]
      if (isEmptyPaneSlot(child, size)) continue
      const paneId = singleOpenPane(child, size)?.pane.id
      if (previousPaneId && paneId)
        existingNeighbors.set(previousPaneId, paneId)
      previousPaneId = paneId
    }
    const slots = node.children.map((child, index) =>
      child.id === newFullSpanId
        ? undefined
        : singleOpenPane(child, node.sizes[index])
    )
    const children: Layout[] = []
    const sizes: number[] = []
    for (let index = 0; index < node.children.length; ) {
      let end = index + 1
      let paneId = slots[index]?.pane.id
      if (paneId) {
        // Siblings share the full cross axis. A closed, zero-sized group
        // between them keeps its pane definitions but has no visible edge.
        for (let next = end; next < slots.length; next++) {
          if (isEmptyPaneSlot(node.children[next], node.sizes[next])) continue
          const nextPaneId = slots[next]?.pane.id
          if (!nextPaneId || existingNeighbors.get(paneId) === nextPaneId) break
          paneId = nextPaneId
          end = next + 1
        }
      }
      if (end === index + 1) {
        children.push(node.children[index])
        sizes.push(node.sizes[index])
        index++
        continue
      }

      const combinedSize = node.sizes
        .slice(index, end)
        .reduce((sum, weight) => sum + weight, 0)
      const groups = node.children
        .slice(index, end)
        .filter((child) => child.type === LayoutType.Panes)
      const base =
        groups.find(({ id }) => id === DefaultLayoutToolbarID.Left) ??
        groups.find(({ id }) => id === DefaultLayoutToolbarID.Right) ??
        groups[0] ??
        paneDockGroup(slots[index]!.pane, node.orientation)
      const panes: PaneChild[] = []
      const activeIndices: number[] = []
      const paneSizes: number[] = []
      for (let member = index; member < end; member++) {
        const child = node.children[member]
        const slot = slots[member]
        if (slot) {
          activeIndices.push(panes.length + (slot.group?.activeIndices[0] ?? 0))
          paneSizes.push((node.sizes[member] / combinedSize) * 100)
        }
        if (child.type === LayoutType.Panes) panes.push(...child.children)
        else if (slot) panes.push(slot.pane)
      }
      children.push({
        ...base,
        side: `${node.orientation}-${index === 0 ? 'start' : 'end'}`,
        splitOrientation: node.orientation,
        collapsedRailOrientation: node.orientation,
        allowMultipleOpen: true,
        onExpandSize: undefined,
        children: panes,
        activeIndices,
        sizes: paneSizes,
        actions: groups.flatMap((group) => group.actions ?? []),
        tabGroups: groups.flatMap((group) => group.tabGroups ?? []),
      })
      sizes.push(combinedSize)
      index = end
    }
    node.children = children
    node.sizes = sizes
  }

  mergeChildren(root)
  return root
}

function detachPane(
  root: Layout,
  sourceId: string,
  sourceParent: Layout,
  keepGroup?: PaneLayout
): Layout {
  if (sourceParent.type === LayoutType.Panes) {
    const removeDock =
      sourceParent !== keepGroup &&
      findLayoutParentNode({ rootLayout: root, targetNodeId: sourceParent.id })
        ?.type === LayoutType.Splits &&
      sourceParent.children.length === 1 &&
      !sourceParent.actions?.length &&
      sourceParent.id !== DefaultLayoutToolbarID.Left &&
      sourceParent.id !== DefaultLayoutToolbarID.Right
    if (removeDock) {
      removeSplitChild(root, sourceParent.id)
    } else {
      const sourceTabs = sourceParent.tabGroups?.find((tabs) =>
        tabs.includes(sourceId)
      )
      const wasOpen = sourceParent.activeIndices.some(
        (i) => sourceParent.children[i]?.id === sourceId
      )
      const replacement = wasOpen
        ? sourceTabs?.find((id) => id !== sourceId)
        : undefined
      if (replacement) {
        root = togglePaneLayoutNode({
          rootLayout: root,
          targetNodeId: replacement,
          shouldExpand: true,
          paneOpenBehavior: 'multiple',
        })
      } else if (wasOpen) {
        root = togglePaneLayoutNode({
          rootLayout: root,
          targetNodeId: sourceId,
          shouldExpand: false,
          paneOpenBehavior: 'multiple',
        })
      }
      removeChild(sourceParent, sourceId)
    }
  } else if (sourceParent.type === LayoutType.Splits) {
    removeSplitChild(root, sourceId)
  }
  return root
}

export type WorkspaceDockEdge = Exclude<PaneDock, 'stack'>
export type WorkspaceDivider = { splitId: string; beforeId: string }

function paneDockGroup(
  pane: PaneChild,
  orientation: Orientation,
  end = false
): PaneLayout {
  return {
    id: crypto.randomUUID(),
    label: pane.label,
    type: LayoutType.Panes,
    side: `${orientation}-${end ? 'end' : 'start'}`,
    splitOrientation: orientation === 'inline' ? 'block' : 'inline',
    children: [pane],
    activeIndices: [0],
    sizes: [100],
  }
}

function edgeStartsSplit(edge: WorkspaceDockEdge) {
  return edge === 'top' || edge === 'left'
}

function edgeOrientation(edge: WorkspaceDockEdge) {
  return edge === 'left' || edge === 'right' ? 'inline' : 'block'
}

function dockAlongWorkspaceSplit(edge: WorkspaceDockEdge): WorkspaceDockEdge {
  const before = edgeStartsSplit(edge)
  if (edgeOrientation(edge) === 'inline') return before ? 'top' : 'bottom'
  return before ? 'left' : 'right'
}

function* visiblePaneIds(
  node: Layout,
  movingPaneId?: string
): Generator<string> {
  if (node.type === LayoutType.Splits) {
    for (const child of node.children)
      yield* visiblePaneIds(child, movingPaneId)
    return
  }
  if (node.type === LayoutType.Panes) {
    const open = new Set(
      node.activeIndices.map((index) => node.children[index]?.id)
    )
    if (movingPaneId && open.delete(movingPaneId)) {
      const replacement = node.tabGroups
        ?.find((ids) => ids.includes(movingPaneId))
        ?.find((id) => id !== movingPaneId)
      if (replacement) open.add(replacement)
    }
    for (const child of node.children) {
      const { id } = child
      if (
        id === movingPaneId ||
        !(open.has(id) || node.minimizedPaneIds?.includes(id))
      )
        continue
      if (hasPaneGroups(child)) yield* visiblePaneIds(child, movingPaneId)
      else yield id
    }
    return
  }
  if (node.id !== movingPaneId && asPaneChild(node)) yield node.id
}

function hasVisiblePane(node: Layout, movingPaneId?: string) {
  return !visiblePaneIds(node, movingPaneId).next().done
}

function staysExpanded(node: Layout, movingPaneId?: string): boolean {
  if (node.id === movingPaneId) return false
  if (node.type === LayoutType.Simple) return true
  if (node.type === LayoutType.Splits) {
    return node.children.some((child) => staysExpanded(child, movingPaneId))
  }
  return node.activeIndices.some((index) => {
    const child = node.children[index]
    if (!child) return false
    if (child.id === movingPaneId) {
      return node.tabGroups?.some(
        (tabs) => tabs.includes(child.id) && tabs.length > 1
      )
    }
    return !hasPaneGroups(child) || staysExpanded(child, movingPaneId)
  })
}

function hasCrossStack(
  node: Layout,
  orientation: Orientation,
  includeCollapsed = false
): boolean {
  if (node.type === LayoutType.Panes) {
    const slots = new Set(
      node.activeIndices.map((index) => node.children[index]).filter(staysOpen)
    )
    if (includeCollapsed) {
      for (const id of node.minimizedPaneIds ?? []) {
        const pane = node.children.find((child) => child.id === id)
        const tabs = node.tabGroups?.find((ids) => ids.includes(id))
        if (pane && ![...slots].some((slot) => tabs?.includes(slot.id)))
          slots.add(pane)
      }
      for (const index of node.activeIndices) {
        const child = node.children[index]
        if (child && hasPaneGroups(child) && hasVisiblePane(child))
          slots.add(child)
      }
    }
    if (slots.size === 1)
      return hasCrossStack([...slots][0], orientation, includeCollapsed)
    return node.splitOrientation !== orientation && slots.size > 1
  }
  if (node.type === LayoutType.Splits) {
    const open = node.children.filter((child) =>
      includeCollapsed ? hasVisiblePane(child) : staysExpanded(child)
    )
    if (open.length === 1)
      return hasCrossStack(open[0], orientation, includeCollapsed)
    return node.orientation !== orientation && open.length > 1
  }
  return false
}

function staysOpen(pane: PaneChild | undefined): pane is PaneChild {
  return !!pane && (!hasPaneGroups(pane) || staysExpanded(pane))
}

export function canDockAtWorkspaceDivider(
  layout: Layout,
  sourceId: string,
  { splitId, beforeId }: WorkspaceDivider
): boolean {
  const split = findLayoutChildNode({
    rootLayout: layout,
    targetNodeId: splitId,
  })
  if (split?.type !== LayoutType.Splits) return false
  const source = findLayoutChildNode({
    rootLayout: layout,
    targetNodeId: sourceId,
  })
  if (
    !source ||
    !asPaneChild(source) ||
    findLayoutChildNode({ rootLayout: source, targetNodeId: splitId })
  )
    return false
  const index = split.children.findIndex(({ id }) => id === beforeId)
  const after =
    index >= 0
      ? split.children.slice(index + 1).find((child) => hasVisiblePane(child))
      : undefined
  if (!after) return false
  return [split.children[index], after].every(
    (child) =>
      hasCrossStack(child, split.orientation) && staysExpanded(child, sourceId)
  )
}

export function dockPaneAtWorkspaceDivider(
  original: Layout,
  sourceId: string,
  divider: WorkspaceDivider
): Layout {
  if (!canDockAtWorkspaceDivider(original, sourceId, divider)) return original
  const root = structuredClone(original)
  const source = findLayoutChildNode({
    rootLayout: root,
    targetNodeId: sourceId,
  })
  const parent = findLayoutParentNode({
    rootLayout: root,
    targetNodeId: sourceId,
  })
  const pane = source && asPaneChild(source)
  if (!pane || !parent) return original
  const next = detachPane(root, sourceId, parent)
  const split = findLayoutChildNode({
    rootLayout: next,
    targetNodeId: divider.splitId,
  })
  if (split?.type !== LayoutType.Splits) return original
  const index = split.children.findIndex(({ id }) => id === divider.beforeId)
  if (index < 0) return original
  const group = paneDockGroup(pane, split.orientation)
  insertFullSpanPane(split, group, index + 1)
  return mergeAlignedPaneSplits(original, next, group.id)
}

const fullSpanPaneSize = 25

function insertFullSpanPane(
  split: SplitLayout,
  group: PaneLayout,
  index: number
) {
  split.children.splice(index, 0, group)
  split.sizes = split.sizes.map(
    (existing) => (existing * (100 - fullSpanPaneSize)) / 100
  )
  split.sizes.splice(index, 0, fullSpanPaneSize)
}

export function planWorkspaceEdgeDock(
  layout: Layout,
  sourceId: string,
  edge: WorkspaceDockEdge,
  hoveredPaneId?: string
): { dock: WorkspaceDockEdge; targetId?: string } | undefined {
  const first = edgeStartsSplit(edge)
  const orientation = edgeOrientation(edge)
  let candidateLayout: Layout | undefined = layout
  if (layout.type === LayoutType.Splits) {
    if (layout.orientation === orientation) {
      const isVisible = (child: Layout) => hasVisiblePane(child)
      const edgeStack = first
        ? layout.children.find(isVisible)
        : layout.children.findLast(isVisible)
      if (
        edgeStack &&
        hasCrossStack(edgeStack, orientation, true) &&
        hasVisiblePane(edgeStack, sourceId)
      )
        return { dock: edge }
      candidateLayout = edgeStack
    } else if (
      layout.children.filter((child) => hasVisiblePane(child, sourceId))
        .length >= 2
    ) {
      return { dock: edge }
    }
  } else if (
    hasCrossStack(layout, orientation, true) &&
    hasVisiblePane(layout, sourceId)
  ) {
    return { dock: edge }
  }
  const candidates = candidateLayout
    ? Array.from(visiblePaneIds(candidateLayout)).filter(
        (id) => id !== sourceId
      )
    : []
  const targetId =
    hoveredPaneId && candidates.includes(hoveredPaneId)
      ? hoveredPaneId
      : candidates.at(first ? 0 : -1)
  if (targetId) {
    const group = findLayoutParentNode({
      rootLayout: layout,
      targetNodeId: targetId,
    })
    const dock =
      group?.type === LayoutType.Panes && group.splitOrientation === orientation
        ? edge
        : dockAlongWorkspaceSplit(edge)
    return { targetId, dock }
  }
}

export function dockPaneAtWorkspaceEdge(
  original: Layout,
  sourceId: string,
  edge: WorkspaceDockEdge
): Layout {
  const plan = planWorkspaceEdgeDock(original, sourceId, edge)
  if (!plan) return original
  if (plan.targetId)
    return dockPane(original, sourceId, plan.targetId, plan.dock)

  const root = structuredClone(original)
  const source = findLayoutChildNode({
    rootLayout: root,
    targetNodeId: sourceId,
  })
  const parent = findLayoutParentNode({
    rootLayout: root,
    targetNodeId: sourceId,
  })
  const pane = source && asPaneChild(source)
  if (!pane || !parent || parent.type === LayoutType.Simple) return original

  const rest = detachPane(root, sourceId, parent)
  if ('children' in rest && !rest.children.length) return original

  const first = edgeStartsSplit(edge)
  const orientation = edgeOrientation(edge)
  const group = paneDockGroup(pane, orientation, !first)
  if (rest.type === LayoutType.Splits && rest.orientation === orientation) {
    insertFullSpanPane(rest, group, first ? 0 : rest.children.length)
    return mergeAlignedPaneSplits(original, rest, group.id)
  }
  const size = fullSpanPaneSize
  const remainingSize = 100 - size
  return mergeAlignedPaneSplits(
    original,
    {
      id: crypto.randomUUID(),
      label: rest.label,
      type: LayoutType.Splits,
      orientation,
      children: first ? [group, rest] : [rest, group],
      sizes: first ? [size, remainingSize] : [remainingSize, size],
    },
    group.id
  )
}

function nestPaneInSlot(
  root: Layout,
  group: PaneLayout,
  targetId: string,
  moved: PaneChild,
  orientation: Orientation,
  before: boolean
) {
  const tabs = group.tabGroups?.find((ids) => ids.includes(targetId))
  const members = new Set(tabs ?? [targetId])
  const targetPanes = group.children.filter(({ id }) => members.has(id))
  const activeIds = group.activeIndices.map((index) => group.children[index].id)
  const activeTarget = activeIds.find((id) => members.has(id))
  const minimizedTarget = group.minimizedPaneIds?.find((id) => members.has(id))
  const target = targetPanes.find(({ id }) => id === targetId)!
  const targetSlot = paneDockGroup(target, orientation, before)
  targetSlot.children = targetPanes
  targetSlot.tabGroups = tabs ? [tabs] : undefined
  targetSlot.activeIndices = activeTarget
    ? [targetPanes.findIndex(({ id }) => id === activeTarget)]
    : []
  targetSlot.sizes = activeTarget ? [100] : []
  targetSlot.minimizedPaneIds = minimizedTarget ? [minimizedTarget] : undefined
  targetSlot.onExpandSize = activeTarget ? undefined : 50
  targetSlot.splitOrientation = orientation

  const incomingSlot = paneDockGroup(moved, orientation, !before)
  incomingSlot.splitOrientation = orientation
  const targetSize = activeTarget ? 50 : 0
  const nested: PaneChild = {
    id: crypto.randomUUID(),
    label: target.label,
    icon: target.icon,
    type: LayoutType.Splits,
    orientation,
    children: before ? [incomingSlot, targetSlot] : [targetSlot, incomingSlot],
    sizes: before
      ? [100 - targetSize, targetSize]
      : [targetSize, 100 - targetSize],
  }

  // Replace the whole tab slot at its original position, leaving other slots in place.
  const anchor = targetPanes[0].id
  const slotSizes = new Map<string, number>()
  activeIds.forEach((id, index) => {
    const slot = members.has(id) ? nested.id : id
    slotSizes.set(slot, (slotSizes.get(slot) ?? 0) + group.sizes[index])
  })
  group.children = group.children.flatMap((pane) =>
    pane.id === anchor ? [nested] : members.has(pane.id) ? [] : [pane]
  )
  group.activeIndices = [...slotSizes.keys()].map((id) =>
    group.children.findIndex((pane) => pane.id === id)
  )
  group.sizes = [...slotSizes.values()]
  group.minimizedPaneIds = group.minimizedPaneIds?.filter(
    (id) => !members.has(id)
  )
  group.tabGroups = group.tabGroups?.filter((ids) => ids !== tabs)

  return activeTarget
    ? root
    : togglePaneLayoutNode({
        rootLayout: root,
        targetNodeId: nested.id,
        shouldExpand: true,
        paneOpenBehavior: 'multiple',
      })
}

export function dockPane(
  original: Layout,
  sourceId: string,
  targetId: string,
  dock: PaneDock
): Layout {
  if (sourceId === targetId) return original
  let root = structuredClone(original)
  const source = findLayoutChildNode({
    rootLayout: root,
    targetNodeId: sourceId,
  })
  const target = findLayoutChildNode({
    rootLayout: root,
    targetNodeId: targetId,
  })
  const sourceParent = findLayoutParentNode({
    rootLayout: root,
    targetNodeId: sourceId,
  })
  const targetParent = findLayoutParentNode({
    rootLayout: root,
    targetNodeId: targetId,
  })
  if (
    !source ||
    !target ||
    !sourceParent ||
    findLayoutChildNode({ rootLayout: source, targetNodeId: targetId })
  )
    return original
  const moved = asPaneChild(source)
  if (!moved || !asPaneChild(target)) return original

  const group =
    targetParent?.type === LayoutType.Panes
      ? targetParent
      : wrapModelingSceneInPane(root, targetId)
  if (!group) return original
  const orientation = dock === 'left' || dock === 'right' ? 'inline' : 'block'
  const before = dock === 'left' || dock === 'top'
  const adjacent = group.splitOrientation === orientation

  root = detachPane(root, sourceId, sourceParent, group)

  if (dock === 'stack' || adjacent) {
    const index = group.children.findIndex((child) => child.id === targetId)
    const insert = index + (before ? 0 : 1)
    group.children.splice(insert, 0, moved)
    group.activeIndices = group.activeIndices.map((i) =>
      i >= insert ? i + 1 : i
    )
    if (dock === 'stack') {
      const tabs = group.tabGroups?.find((ids) => ids.includes(targetId))
      if (tabs) tabs.push(sourceId)
      else group.tabGroups = [...(group.tabGroups ?? []), [targetId, sourceId]]
    } else {
      const targetPosition = group.activeIndices.findIndex(
        (i) => group.children[i].id === targetId
      )
      if (targetPosition >= 0) {
        const position = targetPosition + (before ? 0 : 1)
        const size = group.sizes[targetPosition] / 2
        group.sizes[targetPosition] = size
        group.sizes.splice(position, 0, size)
        group.activeIndices.splice(position, 0, insert)
        return mergeAlignedPaneSplits(original, root)
      }
    }
    return mergeAlignedPaneSplits(
      original,
      togglePaneLayoutNode({
        rootLayout: root,
        targetNodeId: sourceId,
        shouldExpand: true,
        paneOpenBehavior: 'multiple',
      })
    )
  }

  return mergeAlignedPaneSplits(
    original,
    nestPaneInSlot(root, group, targetId, moved, orientation, before)
  )
}
