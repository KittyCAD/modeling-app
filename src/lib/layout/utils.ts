import type { TooltipProps } from '@src/components/Tooltip'
import { LAYOUT_SAVE_THROTTLE } from '@src/lib/constants'
import {
  defaultLayoutConfig,
  exportModelAction,
  exportProjectArchiveAction,
  featureTreePaneConfig,
  isDefaultLayoutPaneID,
  namedViewsPaneConfig,
} from '@src/lib/layout/configs/default'
import { parseLayoutInner } from '@src/lib/layout/parse'
import type {
  Direction,
  Layout,
  LayoutContribution,
  LayoutContributionPlacement,
  LayoutContributionResult,
  LayoutMatcher,
  LayoutMigration,
  LayoutMigrationMap,
  LayoutTransformation,
  LayoutWithMetadata,
  Orientation,
  PaneLayout,
  Side,
  SplitLayout,
  PaneOpenBehavior,
} from '@src/lib/layout/types'
import { ActionType, AreaType, LayoutType } from '@src/lib/layout/types'
import { isErr } from '@src/lib/trap'
import { capitaliseFC, isArray, throttle } from '@src/lib/utils'
import type React from 'react'

/** Most recent layout system version */
export const LATEST_LAYOUT_VERSION: LayoutWithMetadata['version'] = 'v5'

export const defaultLayout = defaultLayoutConfig

/**
 * Enforce the tab preference at the layout service boundary. Prefer a newly
 * opened tab when replacing a layout; otherwise keep its first open tab.
 * Unchanged nodes retain their identity so settings updates do not resave them.
 */
export function applyPaneOpenBehavior<T extends Layout>(
  layout: T,
  behavior: PaneOpenBehavior,
  previousLayout?: Layout
): T {
  if (behavior === 'multiple' || layout.type === LayoutType.Simple) {
    return layout
  }

  const children = layout.children.map((child) =>
    applyPaneOpenBehavior(child, behavior, previousLayout)
  )
  const result = children.some(
    (child, index) => child !== layout.children[index]
  )
    ? { ...layout, children }
    : layout
  if (
    result.type !== LayoutType.Panes ||
    result.allowMultipleOpen ||
    result.activeIndices.length <= 1
  ) {
    return result
  }

  const previous = previousLayout
    ? findLayoutChildNode({
        rootLayout: previousLayout,
        targetNodeId: result.id,
      })
    : undefined
  const previouslyOpenIds = new Set(
    previous?.type === LayoutType.Panes
      ? previous.activeIndices.map((index) => previous.children[index]?.id)
      : []
  )
  const selectedIndex =
    result.activeIndices.find(
      (index) => !previouslyOpenIds.has(result.children[index]?.id)
    ) ?? result.activeIndices[0]

  return { ...result, activeIndices: [selectedIndex], sizes: [100] }
}

export function getOppositeSide(side: Side): Side {
  switch (side) {
    case 'inline-start':
      return 'inline-end'
    case 'inline-end':
      return 'inline-start'
    case 'block-start':
      return 'block-end'
    case 'block-end':
      return 'block-start'
  }
}

/**
 * Converts from CSS logical properties, which the layout Side type uses,
 * to the traditional "side" description that our Tooltip component uses.
 */
export function logicalSideToTooltipPosition(
  side: Side
): TooltipProps['position'] {
  switch (side) {
    case 'inline-start':
      return 'left'
    case 'inline-end':
      return 'right'
    case 'block-start':
      return 'top'
    case 'block-end':
      return 'bottom'
  }
}
/**
 * Direction is simpler than Orientation, which uses CSS logical properties.
 * The split layout library we use takes a Direction though.
 */
export function orientationToDirection(o: Orientation): Direction {
  return o === 'inline' ? 'horizontal' : 'vertical'
}

/**
 * Gets the Tailwind className that corresponds to a Side
 */
export function sideToTailwindLayoutDirection(
  side: Side
): React.HTMLProps<HTMLElement>['className'] {
  switch (side) {
    case 'inline-start':
      return 'flex-row'
    case 'inline-end':
      return 'flex-row-reverse'
    case 'block-start':
      return 'flex-col'
    case 'block-end':
      return 'flex-col-reverse'
  }
}

/**
 * Gets the corresponding flex direction for a given Side.
 */
export function sideToTailwindTabDirection(
  side: Side
): React.HTMLProps<HTMLElement>['className'] {
  if (side.includes('inline')) {
    return 'flex-col'
  }

  return 'flex-row'
}

export function sideToSplitDirection(side: Side): Direction {
  if (side.includes('inline')) {
    return 'horizontal'
  }

  return 'vertical'
}

export function getOppositionDirection(direction: Direction): Direction {
  return direction === 'horizontal' ? 'vertical' : 'horizontal'
}

export function sideToOrientation(side: Side): Orientation {
  if (side.includes('inline')) {
    return 'inline'
  }

  return 'block'
}

/**
 * @example - `inline-start` -> `InlineStart`
 * @example - `block-end` -> `BlockEnd`
 */
export function sideToReactCss(side: Side): string {
  return side.split('-').map(capitaliseFC).join('')
}

/**
 * @example - `inline` -> `Inline`
 */
export function orientationToReactCss(orientation: Orientation): string {
  return capitaliseFC(orientation)
}

export interface IRootAndTargetID {
  rootLayout: Layout
  targetNodeId: string
}
interface IRootAndTargetLayout {
  rootLayout: Layout
  targetNode: Layout
}

/**
 * Find and return a reference to a layout child node by `id`, if it exists
 */
export function findLayoutChildNode({
  rootLayout,
  targetNodeId,
}: IRootAndTargetID): Layout | undefined {
  if (rootLayout.id === targetNodeId) {
    return rootLayout
  }

  if ('children' in rootLayout && rootLayout.children) {
    for (const child of rootLayout.children) {
      const found = findLayoutChildNode({ rootLayout: child, targetNodeId })
      if (found) {
        return found
      }
    }
  }

  return undefined
}

/**
 * Find the parent node of a `targetNode`` by its `id`, if it exists
 */
export function findLayoutParentNode({
  rootLayout,
  targetNodeId,
}: IRootAndTargetID): Layout | undefined {
  if (rootLayout.id === targetNodeId) {
    // There is no parent because our target is the root
    return undefined
  }

  if ('children' in rootLayout && rootLayout.children) {
    for (const child of rootLayout.children) {
      if (child.id === targetNodeId) {
        return rootLayout
      }
      const found = findLayoutParentNode({ rootLayout: child, targetNodeId })
      if (found) {
        return found
      }
    }
  }

  return undefined
}

export interface IReplaceLayoutChildNode {
  rootLayout: Layout
  targetNodeId: string
  newNode: Layout
}

/**
 * Mutate and return a layout after attempting to
 * find-and-replace a child node by `targetNodeId`
 */
export function findAndReplaceLayoutChildNode({
  rootLayout,
  targetNodeId,
  newNode,
}: IReplaceLayoutChildNode): Layout {
  if (rootLayout.id === targetNodeId) {
    const newNodeParsed = parseLayoutInner(newNode)
    if (isErr(newNodeParsed)) {
      console.error(newNodeParsed)
      return rootLayout
    }

    return newNodeParsed
  }

  if ('children' in rootLayout && rootLayout.children) {
    rootLayout.children = rootLayout.children.map((child) =>
      child.id === targetNodeId
        ? newNode
        : findAndReplaceLayoutChildNode({
            rootLayout: child,
            targetNodeId,
            newNode,
          })
    )
  }

  return rootLayout
}

export interface IUpdateNodeSizes extends IRootAndTargetID {
  newSizes: number[]
}

/*
 * Mutate rootLayout at targetNode in-place, if found, to have newSizes.
 */
export function findAndUpdateSplitSizes({
  rootLayout,
  targetNodeId,
  newSizes,
}: IUpdateNodeSizes) {
  const foundNode = findLayoutChildNode({ rootLayout, targetNodeId })
  if (foundNode && 'sizes' in foundNode) {
    foundNode.sizes = newSizes
  }

  return rootLayout
}

function getInsertionIndex(
  ids: readonly string[],
  placement: LayoutContributionPlacement
) {
  if (
    typeof placement.index === 'number' &&
    Number.isInteger(placement.index)
  ) {
    return Math.min(Math.max(placement.index, 0), ids.length)
  }

  if (placement.beforeId) {
    const beforeIndex = ids.indexOf(placement.beforeId)
    if (beforeIndex >= 0) {
      return beforeIndex
    }
  }

  if (placement.afterId) {
    const afterIndex = ids.indexOf(placement.afterId)
    if (afterIndex >= 0) {
      return afterIndex + 1
    }
  }

  return placement.position === 'start' ? 0 : ids.length
}

function actionExists(rootLayout: Layout, actionId: string): boolean {
  if (
    rootLayout.type === LayoutType.Panes &&
    rootLayout.actions?.some((action) => action.id === actionId)
  ) {
    return true
  }

  if ('children' in rootLayout && rootLayout.children) {
    return rootLayout.children.some((child) => actionExists(child, actionId))
  }

  return false
}

function recomputePaneActiveState({
  paneLayout,
  activePaneIds,
  sizeByPaneId,
  insertedPaneId,
  initiallyOpen,
  paneOpenBehavior = 'multiple',
}: {
  paneLayout: Extract<Layout, { type: LayoutType.Panes }>
  activePaneIds: string[]
  sizeByPaneId: Map<string, number>
  insertedPaneId: string
  initiallyOpen: boolean
  paneOpenBehavior?: PaneOpenBehavior
}) {
  const mustFilter = paneOpenBehavior === 'single'
  const nextActivePaneIds =
    initiallyOpen && !activePaneIds.includes(insertedPaneId)
      ? [...activePaneIds, insertedPaneId]
      : activePaneIds

  const preparedActivePaneIds = nextActivePaneIds
    .map((id) => paneLayout.children.findIndex((child) => child.id === id))
    .filter((index) => index >= 0)
    .sort((a, b) => a - b)
  paneLayout.activeIndices = mustFilter
    ? preparedActivePaneIds.slice(0, 1)
    : preparedActivePaneIds

  if (!initiallyOpen && !mustFilter) {
    paneLayout.sizes = paneLayout.activeIndices.map((activeIndex) => {
      const paneId = paneLayout.children[activeIndex]?.id
      return paneId ? (sizeByPaneId.get(paneId) ?? 0) : 0
    })
    return
  }

  const openPaneCount = paneLayout.activeIndices.length
  paneLayout.sizes = openPaneCount
    ? new Array(openPaneCount).fill(100 / openPaneCount)
    : []
}

export function applyLayoutContribution({
  rootLayout,
  contribution,
  config = {
    paneOpenBehavior: 'multiple', // TODO: in future, derive these
  },
}: {
  rootLayout: Layout
  contribution: LayoutContribution
  config?: {
    paneOpenBehavior: PaneOpenBehavior
  }
}): LayoutContributionResult {
  if (contribution.kind === 'area') {
    if (
      findLayoutChildNode({ rootLayout, targetNodeId: contribution.pane.id })
    ) {
      return { applied: false, reason: 'already-present' }
    }

    const target = findLayoutChildNode({
      rootLayout,
      targetNodeId: contribution.placement.targetPaneId,
    })

    if (!target) {
      return { applied: false, reason: 'target-not-found' }
    }

    if (target.type !== LayoutType.Panes) {
      return { applied: false, reason: 'invalid-target' }
    }

    const activePaneIds = target.activeIndices
      .map((activeIndex) => target.children[activeIndex]?.id)
      .filter((id) => id !== undefined)
    const sizeByPaneId = new Map(
      target.activeIndices.map((activeIndex, sizeIndex) => [
        target.children[activeIndex]?.id,
        target.sizes[sizeIndex],
      ])
    )
    const insertionIndex = getInsertionIndex(
      target.children.map((child) => child.id),
      contribution.placement
    )

    target.children.splice(
      insertionIndex,
      0,
      structuredClone(contribution.pane)
    )
    recomputePaneActiveState({
      paneLayout: target,
      activePaneIds,
      sizeByPaneId: new Map(
        Array.from(sizeByPaneId.entries()).filter(
          (entry): entry is [string, number] =>
            entry[0] !== undefined && entry[1] !== undefined
        )
      ),
      insertedPaneId: contribution.pane.id,
      initiallyOpen: contribution.initiallyOpen ?? false,
      paneOpenBehavior: config.paneOpenBehavior,
    })

    return { applied: true, reason: 'applied' }
  }

  if (actionExists(rootLayout, contribution.action.id)) {
    return { applied: false, reason: 'already-present' }
  }

  const target = findLayoutChildNode({
    rootLayout,
    targetNodeId: contribution.placement.targetPaneId,
  })

  if (!target) {
    return { applied: false, reason: 'target-not-found' }
  }

  if (target.type !== LayoutType.Panes) {
    return { applied: false, reason: 'invalid-target' }
  }

  const actions = target.actions ?? []
  const insertionIndex = getInsertionIndex(
    actions.map((action) => action.id),
    contribution.placement
  )

  target.actions = [...actions]
  target.actions.splice(insertionIndex, 0, structuredClone(contribution.action))

  return { applied: true, reason: 'applied' }
}

/** Legacy prefix for localStorage persisted layout data */
export function getLayoutPersistKey(id = 'default') {
  return `layout-${id}`
}

export function createLayoutWithMetadata(layout: Layout): LayoutWithMetadata {
  return {
    version: LATEST_LAYOUT_VERSION,
    layout,
  }
}

export function parseLayoutWithMigrations(
  layoutWithMetadata: unknown
): LayoutWithMetadata | Error {
  if (
    !layoutWithMetadata ||
    typeof layoutWithMetadata !== 'object' ||
    !('version' in layoutWithMetadata) ||
    !('layout' in layoutWithMetadata) ||
    typeof layoutWithMetadata.version !== 'string' ||
    !layoutWithMetadata.layout
  ) {
    return new Error('Invalid layout persistence metadata')
  }

  const migrationResult = applyLayoutMigrationMap(
    layoutWithMetadata as LayoutWithMetadata,
    getLayoutMigrations()
  )
  const parseResult = parseLayoutInner(migrationResult.layout)

  if (isErr(parseResult)) {
    return parseResult
  }

  return {
    ...migrationResult,
    layout: parseResult,
  }
}

export function parseLayoutJsonWithMigrations(
  layoutString: string
): LayoutWithMetadata | Error {
  try {
    return parseLayoutWithMigrations(JSON.parse(layoutString))
  } catch (e) {
    return new Error(`Failed to parse layout from disk ${String(e)}`)
  }
}

/**
 * Load a layout's legacy localStorage persisted JSON and parse and validate it.
 * User layout persistence now lives in the hidden `layout.configs` user setting;
 * this remains for migration from pre-settings layout storage.
 */
export function loadLayout(id: string): Layout | Error {
  if (!globalThis.localStorage) {
    return Error('No localStorage to load from')
  }
  const layoutString = globalThis.localStorage.getItem(getLayoutPersistKey(id))
  if (!layoutString) {
    return new Error('No persisted layout found')
  }
  const parsedLayout = parseLayoutJsonWithMigrations(layoutString)
  return isErr(parsedLayout) ? parsedLayout : parsedLayout.layout
}

interface ISaveLayout {
  layout: Layout
  layoutName?: string
}

type LayoutSaveHandler = (
  props: ISaveLayout & { value: LayoutWithMetadata }
) => void

let layoutSaveHandler: LayoutSaveHandler | undefined

export function setLayoutSaveHandler(handler: LayoutSaveHandler | undefined) {
  layoutSaveHandler = handler
}

/**
 * Wrap the layout data in a versioned object and hand it to the app-provided
 * persistence handler.
 */
function saveLayoutInner({ layout, layoutName = 'default' }: ISaveLayout) {
  layoutSaveHandler?.({
    layout,
    layoutName,
    value: createLayoutWithMetadata(layout),
  })
}
export const saveLayout = throttle(saveLayoutInner, LAYOUT_SAVE_THROTTLE)

/**
 * Have the panes not been resized at all, just divided evenly?
 * @example - [25, 25, 25, 25] --> true
 * @example - [40, 60] --> false
 */
export function areSplitSizesNatural(sizes: number[]) {
  const epsilon = 0.1
  return sizes.every((size) => Math.abs(100 / sizes.length - size) < epsilon)
}

function findOpenSplitNeighbor(layout: SplitLayout, index: number) {
  for (let offset = 1; offset < layout.children.length; offset++) {
    const before = index - offset
    const after = index + offset
    if (before >= 0 && !isCollapsedPaneLayout(layout.children[before])) {
      return before
    }
    if (
      after < layout.children.length &&
      !isCollapsedPaneLayout(layout.children[after])
    ) {
      return after
    }
  }
  return -1
}

/**
 * Mutates a layout by expanding the size of a Pane layout
 * within its Split layout parent, making it its last-known size,
 * if the Pane layout is on a side that is in-line with the flow of the parent Split layout.
 */
export function expandSplitChildPaneNode({
  rootLayout,
  targetNode: panesLayoutNode,
}: IRootAndTargetLayout) {
  if (!panesLayoutNode || panesLayoutNode.type !== LayoutType.Panes) {
    return rootLayout
  }

  const splitsLayoutNode = findLayoutParentNode({
    rootLayout,
    targetNodeId: panesLayoutNode.id,
  })
  if (!splitsLayoutNode || splitsLayoutNode.type !== LayoutType.Splits) {
    return rootLayout
  }

  const indexOfSplit = splitsLayoutNode.children.findIndex(
    (child) => child.id === panesLayoutNode.id
  )

  /**
   * Only need to expand if the child pane node is on a side that is the same
   * as its parent's orientation.
   */
  const paneToolbarIsInLineWithSplit = panesLayoutNode.side.includes(
    splitsLayoutNode.orientation
  )
  if (!paneToolbarIsInLineWithSplit || indexOfSplit < 0) {
    return rootLayout
  }

  const neighbor = findOpenSplitNeighbor(splitsLayoutNode, indexOfSplit)
  const previousSize = panesLayoutNode.onExpandSize ?? 0
  if (neighbor === -1) {
    const total = splitsLayoutNode.sizes.reduce((sum, size) => sum + size, 0)
    splitsLayoutNode.sizes = splitsLayoutNode.sizes.map((_, index) =>
      index === indexOfSplit ? total : 0
    )
  } else {
    const available =
      splitsLayoutNode.sizes[indexOfSplit] + splitsLayoutNode.sizes[neighbor]
    const restoredSize =
      previousSize > 0 && previousSize < available
        ? previousSize
        : available / 2
    splitsLayoutNode.sizes[indexOfSplit] = restoredSize
    splitsLayoutNode.sizes[neighbor] = available - restoredSize
  }
  panesLayoutNode.onExpandSize = undefined
  splitsLayoutNode.children[indexOfSplit] = panesLayoutNode

  return rootLayout
}

/**
 * Mutate the rootLayout to collapse a pane layout that is a child of a split layout
 * if the pane layout's orientation is in-line with the parent split layout.
 */
export function collapseSplitChildPaneNode({
  rootLayout,
  targetNode: panesLayoutNode,
}: IRootAndTargetLayout) {
  if (!panesLayoutNode || panesLayoutNode.type !== LayoutType.Panes) {
    console.error(
      `Invalid panesLayoutNode, ID: ${panesLayoutNode?.id || 'undefined'}`
    )
    return rootLayout
  }

  const splitsLayoutNode = findLayoutParentNode({
    rootLayout,
    targetNodeId: panesLayoutNode.id,
  })
  if (!splitsLayoutNode || splitsLayoutNode.type !== LayoutType.Splits) {
    console.error(
      `Invalid splitsLayoutNode, ID: ${splitsLayoutNode?.id || null}`
    )
    return rootLayout
  }

  const indexOfSplit = splitsLayoutNode.children.findIndex(
    (child) => child.id === panesLayoutNode.id
  )
  splitsLayoutNode.children[indexOfSplit] = panesLayoutNode

  // Only need to collapse if the child pane node is on a side that is the same
  // as its parent's orientation.
  const shouldCollapse = panesLayoutNode.side.includes(
    splitsLayoutNode.orientation
  )
  if (!shouldCollapse || indexOfSplit < 0) {
    console.warn(
      `Not collapsing pane layout within split layout, ${panesLayoutNode.side} not in split orientation ${splitsLayoutNode.orientation}`
    )
    return rootLayout
  }

  const neighbor = findOpenSplitNeighbor(splitsLayoutNode, indexOfSplit)
  const size = splitsLayoutNode.sizes[indexOfSplit]
  panesLayoutNode.onExpandSize = size
  if (neighbor === -1) {
    // The final open slot may be holding space transferred from collapsed siblings.
    const borrowedSize = splitsLayoutNode.children.reduce(
      (total, child, index) =>
        child.type === LayoutType.Panes && splitsLayoutNode.sizes[index] === 0
          ? total + (child.onExpandSize ?? 0)
          : total,
      0
    )
    if (borrowedSize < size) panesLayoutNode.onExpandSize = size - borrowedSize
    return rootLayout
  }
  const newSizes = [...splitsLayoutNode.sizes]
  newSizes[neighbor] += newSizes[indexOfSplit]
  newSizes[indexOfSplit] = 0
  splitsLayoutNode.sizes = newSizes
  splitsLayoutNode.children[indexOfSplit] = panesLayoutNode

  return rootLayout
}

export const isCollapsedPaneLayout = (l: Layout | undefined) =>
  l?.type === LayoutType.Panes && l.activeIndices.length === 0

export function hasPaneGroups(layout: Layout): boolean {
  return (
    layout.type === LayoutType.Panes ||
    (layout.type === LayoutType.Splits && layout.children.some(hasPaneGroups))
  )
}

export function isFullyCollapsed(layout: Layout): boolean {
  if (layout.type === LayoutType.Splits)
    return layout.children.every(isFullyCollapsed)
  if (layout.type === LayoutType.Panes) {
    return layout.activeIndices.every((index) => {
      const child = layout.children[index]
      return !child || (hasPaneGroups(child) && isFullyCollapsed(child))
    })
  }
  return false
}

export function shouldEnableResizeHandle(
  currentSplitChild: Layout,
  index: number,
  allSplitChildren: Layout[]
): boolean {
  const isLastSplitChild = index >= allSplitChildren.length - 1
  const nextSplitChild = !isLastSplitChild
    ? allSplitChildren[index + 1]
    : undefined
  const nextIsCollapsed = isCollapsedPaneLayout(nextSplitChild)
  const thisIsCollapsed = isCollapsedPaneLayout(currentSplitChild)

  return !(isLastSplitChild || nextIsCollapsed || thisIsCollapsed)
}

export function shouldDisableFlex(
  currentSplitChild: Layout,
  parentLayout: Layout
): boolean {
  const isCollapsedPaneLayout =
    currentSplitChild.type === LayoutType.Panes &&
    currentSplitChild.activeIndices.length === 0
  const isParentSplit = parentLayout.type === LayoutType.Splits
  // Only need to collapse if the child pane node is on a side that is the same
  // as its parent's orientation.
  const isAlignedPaneChild =
    isCollapsedPaneLayout &&
    isParentSplit &&
    currentSplitChild.side.includes(parentLayout.orientation)
  return isAlignedPaneChild
}

export interface ITogglePane extends IRootAndTargetID {
  shouldExpand?: boolean
}

function prepareTogglePaneLayoutNode({
  rootLayout,
  targetNodeId,
}: ITogglePane) {
  const paneChildLayout = findLayoutChildNode({ rootLayout, targetNodeId })
  const paneLayout = findLayoutParentNode({ rootLayout, targetNodeId })
  if (!paneLayout || paneLayout.type !== LayoutType.Panes || !paneChildLayout) {
    return Error(
      `targetNode pane child not found, pane toggling didn't occur. Target ID: ${targetNodeId}`
    )
  }
  const indexInChildren = paneLayout.children.findIndex(
    (child) => child.id === targetNodeId
  )
  if (indexInChildren < 0) {
    return Error(
      `targetNode pane child is not a child of pane layout. Target ID: ${targetNodeId}`
    )
  }

  const indexInActiveItems = paneLayout.activeIndices
    .map((index) => paneLayout.children[index])
    .findIndex((activeItem) => activeItem.id === targetNodeId)
  const isInActiveItems = indexInActiveItems >= 0

  return {
    paneLayout,
    paneChildLayout,
    indexInChildren,
    indexInActiveItems,
    isInActiveItems,
  }
}

export function wrapModelingSceneInPane(
  rootLayout: Layout,
  targetNodeId: string
) {
  const parent = findLayoutParentNode({ rootLayout, targetNodeId })
  const scene = findLayoutChildNode({ rootLayout, targetNodeId })
  if (
    parent?.type !== LayoutType.Splits ||
    scene?.type !== LayoutType.Simple ||
    scene.areaType !== AreaType.ModelingScene
  )
    return undefined
  const group: PaneLayout = {
    type: LayoutType.Panes,
    id: crypto.randomUUID(),
    label: scene.label,
    side: parent.orientation === 'inline' ? 'inline-start' : 'block-start',
    splitOrientation: parent.orientation === 'inline' ? 'block' : 'inline',
    children: [{ ...scene, icon: 'model' }],
    activeIndices: [0],
    sizes: [100],
  }
  findAndReplaceLayoutChildNode({ rootLayout, targetNodeId, newNode: group })
  return group
}

export function togglePaneLayoutNode(
  props: ITogglePane & { paneOpenBehavior: PaneOpenBehavior }
) {
  let parent = findLayoutParentNode(props)
  if (parent?.type === LayoutType.Splits) {
    const pane = findLayoutChildNode(props)
    if (
      pane?.type === LayoutType.Simple &&
      pane.areaType === AreaType.ModelingScene
    ) {
      if (props.shouldExpand === true) return props.rootLayout
      parent = wrapModelingSceneInPane(props.rootLayout, props.targetNodeId)
    }
  }
  const tabs =
    parent?.type === LayoutType.Panes
      ? parent.tabGroups?.find((group) => group.includes(props.targetNodeId))
      : undefined
  if (
    parent?.type === LayoutType.Panes &&
    parent.minimizedPaneIds &&
    props.shouldExpand !== false
  ) {
    parent.minimizedPaneIds = parent.minimizedPaneIds.filter(
      (id) => id !== props.targetNodeId && !tabs?.includes(id)
    )
  }
  if (
    parent?.type === LayoutType.Panes &&
    tabs &&
    props.shouldExpand !== false
  ) {
    const current = parent.activeIndices.findIndex((index) =>
      tabs.includes(parent.children[index]?.id)
    )
    const target = parent.children.findIndex(
      (child) => child.id === props.targetNodeId
    )
    if (
      current >= 0 &&
      target >= 0 &&
      parent.activeIndices[current] !== target
    ) {
      parent.activeIndices[current] = target
      return props.rootLayout
    }
  }

  return props.paneOpenBehavior === 'multiple' ||
    (parent?.type === LayoutType.Panes && parent.allowMultipleOpen)
    ? togglePaneLayoutNodeMultiple(props)
    : togglePaneLayoutNodeExclusive(props)
}

/**
 * Mutates a layout by toggling a Pane layout child either opened or closed,
 * and making any adjustments to a parent Split layout needed if there is one.
 */
function togglePaneLayoutNodeMultiple(props: ITogglePane): Layout {
  const prepOutcome = prepareTogglePaneLayoutNode(props)
  if (isErr(prepOutcome)) {
    // We treat toggle setup as a non-fatal error
    console.warn(prepOutcome)
    return props.rootLayout
  }
  const { shouldExpand, rootLayout } = props
  const { paneLayout, isInActiveItems, indexInChildren, indexInActiveItems } =
    prepOutcome

  // If the caller didn't pass in a shouldExpand override, toggle
  const open = shouldExpand === undefined ? !isInActiveItems : shouldExpand

  if (open === isInActiveItems) {
    return rootLayout
  }

  // Needs to open and isn't already in the opened panes
  if (open) {
    const slotOrder = (index: number) => {
      const id = paneLayout.children[index]?.id
      const group = paneLayout.tabGroups?.find((ids) => ids.includes(id))
      return group
        ? paneLayout.children.findIndex((child) => group.includes(child.id))
        : index
    }
    const openingSlot = slotOrder(indexInChildren)
    const nextSlot = paneLayout.activeIndices.findIndex(
      (index) => slotOrder(index) > openingSlot
    )
    const newActiveIndex =
      nextSlot < 0 ? paneLayout.activeIndices.length : nextSlot
    paneLayout.activeIndices.splice(newActiveIndex, 0, indexInChildren)

    // Already has open siblings, needs to calculate its size among them
    if (paneLayout.sizes.length > 1) {
      if (areSplitSizesNatural(paneLayout.sizes)) {
        paneLayout.sizes = Array(paneLayout.activeIndices.length).fill(
          100 / paneLayout.activeIndices.length
        )
      } else {
        const activeIndexToSplit = Math.max(0, newActiveIndex - 1)
        const halfSize = (paneLayout.sizes[activeIndexToSplit] || 2) / 2
        paneLayout.sizes[activeIndexToSplit] = halfSize
        paneLayout.sizes.splice(newActiveIndex, 0, halfSize)
      }

      // Has just one open sibling
    } else if (paneLayout.sizes.length === 1) {
      paneLayout.sizes = [50, 50]
    } else {
      // First opened pane, which means we probably need to expand the Pane layout in
      // its parent Split layout so we can see the opened pane child.
      paneLayout.sizes = [100]
      return expandSplitChildPaneNode({ rootLayout, targetNode: paneLayout })
    }

    return findAndReplaceLayoutChildNode({
      rootLayout,
      targetNodeId: paneLayout.id,
      newNode: paneLayout,
    })
  } else {
    // Close the pane
    paneLayout.activeIndices.splice(indexInActiveItems, 1)

    if (paneLayout.sizes.length > 1) {
      const removedSize = paneLayout.sizes.splice(indexInActiveItems, 1)
      paneLayout.sizes[indexInActiveItems === 0 ? 0 : indexInActiveItems - 1] +=
        removedSize[0]
    } else {
      paneLayout.activeIndices = []
      paneLayout.sizes = []
      return collapseSplitChildPaneNode({ rootLayout, targetNode: paneLayout })
    }

    return findAndReplaceLayoutChildNode({
      rootLayout,
      targetNodeId: paneLayout.id,
      newNode: paneLayout,
    })
  }
}

/*
 * Mutates a layout by toggling a Pane layout child either opened or closed,
 * replacing any other pane children that were open.
 */
function togglePaneLayoutNodeExclusive(props: ITogglePane): Layout {
  const prepOutcome = prepareTogglePaneLayoutNode(props)
  if (isErr(prepOutcome)) {
    // We treat toggle setup as a non-fatal error
    console.warn(prepOutcome)
    return props.rootLayout
  }
  const { rootLayout, shouldExpand } = props
  const { paneLayout, isInActiveItems, indexInChildren } = prepOutcome
  const open = shouldExpand === undefined ? !isInActiveItems : shouldExpand

  // Closing has the same sizing and split-collapse behavior in either mode.
  if (!open) {
    return togglePaneLayoutNodeMultiple({ ...props, shouldExpand: false })
  }

  if (isInActiveItems && paneLayout.activeIndices.length === 1) {
    return rootLayout
  }

  const wasClosed = paneLayout.activeIndices.length === 0
  paneLayout.activeIndices = [indexInChildren]
  paneLayout.sizes = [100]

  if (wasClosed) {
    return expandSplitChildPaneNode({ rootLayout, targetNode: paneLayout })
  }

  return findAndReplaceLayoutChildNode({
    rootLayout,
    targetNodeId: paneLayout.id,
    newNode: paneLayout,
  })
}

export function getOpenPanes({ rootLayout }: { rootLayout: Layout }): string[] {
  if (rootLayout.type === LayoutType.Simple) return []
  if (rootLayout.type === LayoutType.Splits) {
    return rootLayout.children.flatMap((child) =>
      getOpenPanes({ rootLayout: child })
    )
  }
  return rootLayout.activeIndices.flatMap((index) => {
    const child = rootLayout.children[index]
    return child ? [child.id, ...getOpenPanes({ rootLayout: child })] : []
  })
}

/**
 * Mutate a Layout to close all of a given pane set's panes
 */
export function closeAllPanes(
  rootLayout: Layout,
  paneLayoutID: string
): Layout {
  const paneLayout = findLayoutChildNode({
    rootLayout,
    targetNodeId: paneLayoutID,
  })
  if (!paneLayout || paneLayout.type !== LayoutType.Panes) {
    console.warn(
      `Pane layout with ID: ${paneLayoutID} not found to close all of its panes`
    )
    return rootLayout
  }

  const activePaneIds = paneLayout.activeIndices.map(
    (activeIndex) => paneLayout.children[activeIndex]?.id
  )

  for (const childId of activePaneIds) {
    if (!childId) {
      continue
    }

    togglePaneLayoutNode({
      rootLayout,
      targetNodeId: childId,
      shouldExpand: false,
      paneOpenBehavior: 'multiple', // Doesn't matter, we're closing
    })
  }

  return rootLayout
}

/**
 * Mutate a Layout to find and open any panes within their parent Pane layout
 * Always uses a "multiple" pane opening strategy, because this is like an assertion of the state.
 */
export function setOpenPanes(rootLayout: Layout, paneIDs: string[]): Layout {
  function closeGroups(node: Layout) {
    if (node.type === LayoutType.Simple) return
    if (node.type === LayoutType.Panes) closeAllPanes(rootLayout, node.id)
    for (const child of node.children) closeGroups(child)
  }
  closeGroups(rootLayout)

  const deduplicatedPaneIDs = new Set(paneIDs)
  const validPaneIDs = Array.from(deduplicatedPaneIDs).filter(
    isDefaultLayoutPaneID
  )
  for (const id of validPaneIDs) {
    togglePaneLayoutNode({
      rootLayout,
      targetNodeId: id,
      shouldExpand: true,
      paneOpenBehavior: 'multiple', // We force it here, in case siblings have been requested opened
    })
  }
  return rootLayout
}

/**
 * Given a versioned layout, apply migrations defined for the version or successive output versions
 * until no more migrations are found.
 *
 * If an error occurs while migrating, bail out to returning our default layout.
 */
export function applyLayoutMigrationMap(
  layout: LayoutWithMetadata,
  migrations: LayoutMigrationMap
): LayoutWithMetadata {
  let newLayout = layout
  let versionMatch = migrations.get(newLayout.version)
  while (versionMatch !== undefined) {
    newLayout = applyLayoutMigration(newLayout, versionMatch)
    versionMatch = migrations.get(newLayout.version)
  }

  return newLayout
}

/**
 * Apply a single migration, taking a versioned layout to a targeted output version
 * by applying a set of migrations, which match on layout nodes and apply a defined
 * set of transformation functions on any matches.
 */
function applyLayoutMigration(
  layout: LayoutWithMetadata,
  migration: LayoutMigration
): LayoutWithMetadata {
  let newLayout = Object.assign(layout, { version: migration.newVersion })
  for (let transformationSet of migration.transformationSets) {
    const result = applyTransformationsToMatchedLayoutChildren(
      newLayout.layout,
      transformationSet.matcher,
      transformationSet.transformations
    )
    newLayout.layout = result ?? defaultLayoutConfig
  }
  return newLayout
}

/**
 * A recursive search through a Layout's node using a matcher function. If a match is found,
 * iterates through the provided transformations and replaces the matched node with the result.
 */
function applyTransformationsToMatchedLayoutChildren(
  layout: Layout,
  matcher: LayoutMatcher,
  transformations: LayoutTransformation[]
): Layout | null {
  let newLayout: Layout | null = structuredClone(layout)
  if (matcher === true || matcher(layout) === true) {
    newLayout = transformations.reduce<Layout | null>(
      (prevResult, transformation) =>
        prevResult === null ? null : transformation(prevResult),
      newLayout
    )
  }
  if (newLayout && 'children' in newLayout) {
    newLayout.children = newLayout.children
      .map((l) =>
        applyTransformationsToMatchedLayoutChildren(l, matcher, transformations)
      )
      .filter((c) => c !== null)
  }
  return newLayout
}

/** Get a Map of all layout migrations authored by developers. */
function getLayoutMigrations(): LayoutMigrationMap {
  const migrationMap: LayoutMigrationMap = new Map([
    // This first migration is going to do nothing: just increment the version.
    [
      'v1',
      {
        newVersion: 'v2',
        transformationSets: [{ matcher: true, transformations: [(l) => l] }],
      },
    ],
    [
      'v2',
      {
        newVersion: 'v3',
        transformationSets: [
          {
            matcher: (layout) =>
              layout.id === featureTreePaneConfig.id &&
              layout.type === LayoutType.Simple &&
              layout.areaType === AreaType.FeatureTree,
            transformations: [() => structuredClone(featureTreePaneConfig)],
          },
        ],
      },
    ],
    [
      'v3',
      {
        newVersion: 'v4',
        transformationSets: [
          {
            matcher: (layout) =>
              layout.type === LayoutType.Panes &&
              layout.children.some(
                (child) => child.id === featureTreePaneConfig.id
              ) &&
              !layout.children.some(
                (child) => child.id === namedViewsPaneConfig.id
              ),
            transformations: [
              (layout: Layout): Layout =>
                layout.type === LayoutType.Panes
                  ? {
                      ...layout,
                      children: [
                        ...layout.children,
                        structuredClone(namedViewsPaneConfig),
                      ],
                    }
                  : layout,
            ],
          },
        ],
      },
    ],
    [
      'v4',
      {
        newVersion: 'v5',
        transformationSets: [
          {
            matcher: (layout) => layout.type === LayoutType.Panes,
            transformations: [
              (layout) => {
                if (
                  layout.type !== LayoutType.Panes ||
                  !isArray(layout.actions)
                ) {
                  return layout
                }
                const index = layout.actions.findIndex(
                  (action) => action?.actionType === ActionType.Export
                )
                const exportAction = layout.actions[index]
                if (!exportAction) return layout

                exportAction.label = exportModelAction.label
                exportAction.icon = exportModelAction.icon

                if (
                  !layout.actions.some(
                    (action) => action?.id === exportProjectArchiveAction.id
                  )
                ) {
                  layout.actions.splice(index + 1, 0, {
                    ...exportProjectArchiveAction,
                  })
                }
                return layout
              },
            ],
          },
        ],
      },
    ],
  ])

  return migrationMap
}
