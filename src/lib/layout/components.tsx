import { Popover, Switch } from '@headlessui/react'
import { useSignals } from '@preact/signals-react/runtime'
import {
  ContextMenu,
  ContextMenuDivider,
  ContextMenuItem,
  type ContextMenuProps,
} from '@src/components/ContextMenu'
import { CustomIcon } from '@src/components/CustomIcon'
import { DockPanelHeaderTarget } from '@src/components/layout/Panel/headerTarget'
import Tooltip from '@src/components/Tooltip'
import usePlatform from '@src/hooks/usePlatform'
import type { ArtifactGraph } from '@src/lang/wasm'
import { hotkeyDisplay } from '@src/lib/hotkeys'
import { isDesktop } from '@src/lib/isDesktop'
import { workspaceMenuItems } from '@src/menu/layoutMenu'
import { DefaultLayoutToolbarID } from '@src/lib/layout/configs/default'
import {
  canDockAtWorkspaceDivider,
  dockPane,
  dockPaneInRail,
  dockPaneAtWorkspaceDivider,
  dockPaneAtWorkspaceEdge,
  mergeAlignedPaneSplits,
  paneDockAt,
  planWorkspaceEdgeDock,
  railDockAnchor,
} from '@src/lib/layout/docking'
import type {
  PaneDock,
  WorkspaceDivider,
  WorkspaceDockEdge,
} from '@src/lib/layout/docking'
import { PaneLayoutMotion } from '@src/lib/layout/PaneLayoutMotion'
import { collapseUnfocusedPanes } from '@src/lib/layout/paneFocus'
import type { PaneFocusSession } from '@src/lib/layout/registry/contract'
import { ActionType, AreaType, LayoutType } from '@src/lib/layout/types'
import type {
  Action,
  ActionLibrary,
  ActionTypeDefinition,
  AreaLibrary,
  AreaTypeDefinition,
  Closeable,
  Direction,
  Layout,
  PaneChild,
  PaneLayout as PaneLayoutType,
  Side,
  SimpleLayout,
  SplitLayout as SplitLayoutType,
  PaneOpenBehavior,
  WorkspacePreset,
} from '@src/lib/layout/types'
import {
  closeAllPanes,
  defaultLayout,
  findAndReplaceLayoutChildNode,
  findAndUpdateSplitSizes,
  findLayoutChildNode,
  findLayoutParentNode,
  getOppositeSide,
  getOppositionDirection,
  hasPaneGroups,
  isCollapsedPaneLayout,
  isFullyCollapsed,
  logicalSideToTooltipPosition,
  orientationToDirection,
  orientationToReactCss,
  shouldDisableFlex,
  shouldEnableResizeHandle,
  sideToOrientation,
  sideToReactCss,
  sideToSplitDirection,
  sideToTailwindLayoutDirection,
  sideToTailwindTabDirection,
  togglePaneLayoutNode,
  wrapModelingSceneInPane,
} from '@src/lib/layout/utils'
import type {
  IReplaceLayoutChildNode,
  ITogglePane,
  IUpdateNodeSizes,
} from '@src/lib/layout/utils'
import type { SettingsType } from '@src/lib/settings/initialSettings'
import { isArray } from '@src/lib/utils'
import {
  Fragment,
  createContext,
  useCallback,
  memo,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { DOMAttributes, PointerEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import isEqual from 'react-fast-compare'
import { useHotkeys } from 'react-hotkeys-hook'
import type { ImperativePanelGroupHandle } from 'react-resizable-panels'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'

type WithoutRootLayout<T> = Omit<T, 'rootLayout'>
type DockPreview = {
  bounds: Pick<DOMRect, 'top' | 'left' | 'width' | 'height'>
} & (
  | { fullSplit: false; targetId: string; dock: PaneDock }
  | { fullSplit: true; dock: WorkspaceDockEdge; divider?: WorkspaceDivider }
  | { fullSplit: false; targetId: string; dock: 'rail'; before: boolean }
)

type PaneGripEvents = Pick<
  DOMAttributes<HTMLButtonElement>,
  | 'onPointerDown'
  | 'onPointerMove'
  | 'onPointerUp'
  | 'onPointerCancel'
  | 'onLostPointerCapture'
  | 'onClickCapture'
  | 'onDragStart'
>

interface LayoutState {
  docking?: {
    scope: string
    grip: (id: string) => PaneGripEvents
  }
  paneHeaders?: boolean
  paneNameAlwaysShow?: boolean
  focusedPaneId?: string
  hideDockedPane?: (
    id: string,
    action: 'collapse' | 'close' | 'close-split'
  ) => void
  addDockedPane?: (id: string, targetId: string, dock: PaneDock) => void
  dockablePanes?: (PaneChild & { alreadyOpen: boolean })[]
  headerHosts?: Map<string, HTMLElement>
  areaHosts?: Map<string, HTMLElement>
  areaLibrary: AreaLibrary
  actionLibrary: ActionLibrary
  updateSplitSizes: (props: WithoutRootLayout<IUpdateNodeSizes>) => void
  replaceLayoutNode: (props: WithoutRootLayout<IReplaceLayoutChildNode>) => void
  togglePane: (props: WithoutRootLayout<ITogglePane>) => void
  /** Kind of a feature flag, remove in future */
  enableContextMenus: boolean
}

const missingAreaDefinition = {
  hide: () => false,
  Component: () => <></>,
} satisfies AreaTypeDefinition

const missingActionDefinition = {
  execute: () => {},
  useHidden: () => true,
} satisfies ActionTypeDefinition

const nullAreaLibrary: AreaLibrary = {}
const nullActionLibrary: ActionLibrary = {}

const LayoutStateContext = createContext<LayoutState>({
  areaLibrary: nullAreaLibrary,
  actionLibrary: nullActionLibrary,
  updateSplitSizes: () => {},
  replaceLayoutNode: () => {},
  togglePane: () => {},
  /** Kind of a feature flag, remove in future */
  enableContextMenus: false,
})

export const useLayoutState = () => useContext(LayoutStateContext)

interface LayoutRootNodeProps {
  areaLibrary?: LayoutState['areaLibrary']
  actionLibrary?: LayoutState['actionLibrary']
  layout: Layout
  getLayout: () => Layout | undefined
  setLayout: (layout: Layout) => void
  // Values that affect the layout (pane buttons, menus, etc).
  paneOpenBehavior?: PaneOpenBehavior
  paneNameAlwaysShow?: boolean
  showDebugPanel: SettingsType['debug']['showPanel']['current']
  notifications: boolean[]
  artifactGraph: ArtifactGraph
  layoutName?: string
  /** Kind of a feature flag, remove in future */
  enableContextMenus?: boolean
  enablePaneDocking?: boolean
  paneHeaders?: boolean
  attachPaneFocus?: (
    toggle: () => void,
    session?: PaneFocusSession
  ) => () => void
}

export const LayoutRootNode = memo(
  function LayoutRootNode({
    areaLibrary,
    actionLibrary,
    layout,
    getLayout,
    setLayout,
    showDebugPanel,
    paneOpenBehavior = 'multiple',
    paneNameAlwaysShow = false,
    enableContextMenus = false,
    enablePaneDocking = false,
    paneHeaders = false,
    attachPaneFocus,
  }: LayoutRootNodeProps) {
    const scope = useId()
    const workspaceRef = useRef<HTMLDivElement>(null)
    const gesture = useRef<
      | {
          id: string
          pointerId: number
          x: number
          y: number
          moved: boolean
        }
      | undefined
    >(undefined)
    const suppressClick = useRef(false)
    const [preview, setPreview] = useState<DockPreview>()
    const [headerHosts] = useState(() => new Map<string, HTMLElement>())
    const [areaHosts] = useState(() => new Map<string, HTMLElement>())
    const [selectedPaneId, setSelectedPaneId] = useState<string>()
    const [zoomedLayout, setZoomedLayout] = useState<{
      layout: Layout
      paneId: string
    }>()
    const availablePanes =
      paneHeaders && enablePaneDocking
        ? openDockPanes(layout, areaLibrary ?? nullAreaLibrary)
        : []
    const focusedPane =
      availablePanes.find(({ pane }) => pane.id === selectedPaneId) ??
      availablePanes.find(({ pane }) => pane.id === 'modeling-scene') ??
      availablePanes[0]
    const focusedPaneId = focusedPane?.pane.id
    const focusLayout = useMemo(
      () =>
        zoomedLayout?.layout === layout
          ? collapseUnfocusedPanes(layout, zoomedLayout.paneId)
          : undefined,
      [layout, zoomedLayout]
    )

    useEffect(() => {
      if (!paneHeaders || !enablePaneDocking) return
      const selectPane = (event: Event) => {
        const pane = event
          .composedPath()
          .find(
            (element): element is HTMLElement =>
              element instanceof HTMLElement &&
              element.dataset.paneDockScope === scope &&
              element.dataset.paneVisibility === 'open'
          )
        if (pane?.dataset.paneDockId) setSelectedPaneId(pane.dataset.paneDockId)
      }
      document.addEventListener('pointerdown', selectPane, true)
      document.addEventListener('focusin', selectPane, true)
      return () => {
        document.removeEventListener('pointerdown', selectPane, true)
        document.removeEventListener('focusin', selectPane, true)
      }
    }, [paneHeaders, enablePaneDocking, scope])

    useEffect(() => {
      if (!focusedPaneId || (!focusLayout && availablePanes.length < 2)) return
      return attachPaneFocus?.(() => {
        setZoomedLayout((current) =>
          current?.layout === layout
            ? undefined
            : { layout, paneId: focusedPaneId }
        )
      }, focusLayout && { base: layout, projected: focusLayout })
    }, [
      attachPaneFocus,
      availablePanes.length,
      focusedPaneId,
      focusLayout,
      layout,
    ])

    const getLayoutWithFallback = () => getLayout() || defaultLayout
    const getEditableLayout = () => {
      const current = getLayoutWithFallback()
      return focusLayout && (current === layout || isEqual(current, layout))
        ? focusLayout
        : current
    }

    function applyLayoutEdit(current: Layout, next: Layout) {
      if (isEqual(current, next)) return
      setZoomedLayout(undefined)
      setLayout(next)
    }

    function updateSplitSizes(props: WithoutRootLayout<IUpdateNodeSizes>) {
      const current = getEditableLayout()
      applyLayoutEdit(
        current,
        findAndUpdateSplitSizes({
          rootLayout: structuredClone(current),
          ...props,
        })
      )
    }

    function replaceLayoutNode(
      props: WithoutRootLayout<IReplaceLayoutChildNode>
    ) {
      const rootLayout = getLayoutWithFallback()
      setLayout(
        findAndReplaceLayoutChildNode({
          rootLayout: structuredClone(rootLayout),
          ...props,
        })
      )
    }

    function togglePane(props: WithoutRootLayout<ITogglePane>) {
      if (paneHeaders && props.shouldExpand)
        setSelectedPaneId(props.targetNodeId)
      const current = getEditableLayout()
      applyLayoutEdit(
        current,
        togglePaneLayoutNode({
          rootLayout: structuredClone(current),
          paneOpenBehavior,
          ...props,
        })
      )
    }

    function hideDockedPane(
      id: string,
      action: 'collapse' | 'close' | 'close-split'
    ) {
      const original = getEditableLayout()
      const current = structuredClone(original)
      const parent = findLayoutParentNode({
        rootLayout: current,
        targetNodeId: id,
      })
      const group =
        parent?.type === LayoutType.Panes
          ? parent
          : wrapModelingSceneInPane(current, id)
      if (!group) return
      if (action === 'close-split') {
        group.minimizedPaneIds = []
        group.tabGroups = undefined
        applyLayoutEdit(
          original,
          mergeAlignedPaneSplits(original, closeAllPanes(current, group.id))
        )
        return
      }
      if (action === 'collapse') {
        group.minimizedPaneIds = [
          ...new Set([...(group.minimizedPaneIds ?? []), id]),
        ]
      } else {
        const tabs = group.tabGroups?.find((tabs) => tabs.includes(id))
        const replacement = tabs?.find((tabId) => tabId !== id)
        if (
          replacement &&
          group.activeIndices.some((index) => group.children[index]?.id === id)
        ) {
          togglePaneLayoutNode({
            rootLayout: current,
            targetNodeId: replacement,
            shouldExpand: true,
            paneOpenBehavior,
          })
        }
        group.tabGroups = group.tabGroups
          ?.map((tabs) => tabs.filter((tabId) => tabId !== id))
          .filter((tabs) => tabs.length > 1)
        group.minimizedPaneIds = group.minimizedPaneIds?.flatMap((paneId) =>
          paneId !== id ? [paneId] : replacement ? [replacement] : []
        )
      }
      const next = togglePaneLayoutNode({
        rootLayout: current,
        targetNodeId: id,
        shouldExpand: false,
        paneOpenBehavior,
      })
      applyLayoutEdit(
        original,
        action === 'close' ? mergeAlignedPaneSplits(original, next) : next
      )
    }

    function grip(id: string): PaneGripEvents {
      function hitTest(event: PointerEvent<HTMLButtonElement>) {
        return hitTestPane(
          getEditableLayout(),
          scope,
          id,
          event.clientX,
          event.clientY,
          workspaceRef.current
        )
      }

      function finish(event: PointerEvent<HTMLButtonElement>, commit: boolean) {
        const drag = gesture.current
        if (!drag || drag.pointerId !== event.pointerId) return
        gesture.current = undefined
        setPreview(undefined)
        if (!drag.moved) return
        suppressClick.current = true
        if (!commit) return
        const current = getEditableLayout()
        const target = hitTest(event)
        if (!target) return
        const next = target.fullSplit
          ? target.divider
            ? dockPaneAtWorkspaceDivider(current, drag.id, target.divider)
            : dockPaneAtWorkspaceEdge(current, drag.id, target.dock)
          : target.dock === 'rail'
            ? dockPaneInRail(current, drag.id, target.targetId, target.before)
            : dockPane(current, drag.id, target.targetId, target.dock)
        applyLayoutEdit(current, next)
      }

      return {
        onPointerDown(event) {
          if (event.button !== 0 || !event.isPrimary) return
          suppressClick.current = false
          gesture.current = {
            id,
            pointerId: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            moved: false,
          }
          event.currentTarget.setPointerCapture(event.pointerId)
        },
        onPointerMove(event) {
          const drag = gesture.current
          if (!drag || drag.pointerId !== event.pointerId) return
          if (
            !drag.moved &&
            Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5
          )
            return
          drag.moved = true
          const next = hitTest(event)
          setPreview((previous) => (isEqual(previous, next) ? previous : next))
        },
        onPointerUp: (event) => finish(event, true),
        onPointerCancel: (event) => finish(event, false),
        onLostPointerCapture: (event) => finish(event, false),
        onDragStart: (event) => event.preventDefault(),
        onClickCapture(event) {
          if (!suppressClick.current || event.detail === 0) return
          suppressClick.current = false
          event.preventDefault()
          event.stopPropagation()
        },
      }
    }

    function addDockedPane(id: string, targetId: string, dock: PaneDock) {
      const current = getEditableLayout()
      const pane = getDockablePanes(current).find((choice) => choice.id === id)
      if (!pane || pane.alreadyOpen || id === targetId) return
      const next = dockPane(current, id, targetId, dock)
      if (next === current) return
      setSelectedPaneId(id)
      applyLayoutEdit(current, next)
    }

    function getDockablePanes(current = getEditableLayout()) {
      const library = areaLibrary ?? nullAreaLibrary
      const open = new Set(
        mountedAreas(current, library).map(
          ({ paneId, area }) => paneId ?? area.id
        )
      )
      const panes = paneGroups(current).flatMap((group) => group.children)
      const scene = findLayoutChildNode({
        rootLayout: current,
        targetNodeId: 'modeling-scene',
      })
      if (
        scene?.type === LayoutType.Simple &&
        !panes.some((pane) => pane.id === scene.id)
      ) {
        panes.unshift({ ...scene, icon: 'model' })
      }
      return panes
        .filter((pane) => !hasPaneGroups(pane) && !isHiddenPane(pane, library))
        .map((pane) => ({ ...pane, alreadyOpen: open.has(pane.id) }))
    }

    const providerValue = useMemo(
      () => ({
        areaLibrary: areaLibrary || nullAreaLibrary,
        actionLibrary: actionLibrary || nullActionLibrary,
        updateSplitSizes,
        replaceLayoutNode,
        togglePane,
        enableContextMenus,
        paneHeaders,
        paneNameAlwaysShow,
        focusedPaneId,
        hideDockedPane,
        addDockedPane,
        dockablePanes: paneHeaders ? getDockablePanes() : undefined,
        headerHosts: paneHeaders ? headerHosts : undefined,
        areaHosts: enablePaneDocking ? areaHosts : undefined,
        docking: enablePaneDocking ? { scope, grip } : undefined,
        // More API here if needed within nested layout components
        // The other properties are all callbacks which are set once.
      }),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [
        enableContextMenus,
        enablePaneDocking,
        paneHeaders,
        paneNameAlwaysShow,
        focusedPaneId,
        focusLayout,
        headerHosts,
        areaHosts,
        scope,
        areaLibrary,
        actionLibrary,
        togglePane,
        showDebugPanel,
        paneOpenBehavior,
      ]
    )

    return (
      <LayoutStateContext.Provider value={providerValue}>
        {paneHeaders && enablePaneDocking ? (
          <div
            ref={workspaceRef}
            data-pane-workspace
            className="flex min-h-0 min-w-0 flex-1"
          >
            <PaneLayoutMotion
              layout={focusLayout ?? layout}
              focusExpanded={Boolean(focusLayout)}
            >
              <LayoutNode layout={focusLayout ?? layout} spansWorkspaceWidth />
            </PaneLayoutMotion>
          </div>
        ) : (
          <LayoutNode layout={layout} />
        )}
        {preview &&
          createPortal(
            <div
              aria-hidden
              data-pane-dock-preview={preview.dock}
              className="pointer-events-none fixed z-40"
              style={{
                top: preview.bounds.top,
                left: preview.bounds.left,
                width: preview.bounds.width,
                height: preview.bounds.height,
              }}
            >
              {preview.dock === 'rail' ? (
                <div className="absolute inset-0 rounded-full bg-primary" />
              ) : preview.fullSplit ? (
                <div
                  className={`absolute bg-primary ${splitEdgePreviewClass[preview.dock]}`}
                />
              ) : (
                <div
                  className={`absolute rounded-sm border border-primary bg-primary/15 ${panePreviewClass[preview.dock]}`}
                />
              )}
            </div>,
            document.body
          )}
        {enablePaneDocking &&
          mountedAreas(layout, areaLibrary ?? nullAreaLibrary).map(
            ({ area, paneId, primary }) => {
              let host = areaHosts.get(area.id)
              if (!host) {
                host = document.createElement('div')
                host.style.display = 'contents'
                areaHosts.set(area.id, host)
              }
              const headerId = paneId ?? area.id
              let headerHost = headerHosts.get(headerId)
              if (paneHeaders && primary && !headerHost) {
                headerHost = document.createElement('div')
                headerHost.className = 'contents'
                headerHosts.set(headerId, headerHost)
              }
              return createPortal(
                <DockPanelHeaderTarget.Provider
                  value={
                    paneHeaders ? (primary ? headerHost : null) : undefined
                  }
                >
                  <SimpleArea
                    layout={area}
                    onClose={
                      paneId
                        ? (id) =>
                            togglePane({
                              targetNodeId: id ?? paneId,
                              shouldExpand: false,
                            })
                        : undefined
                    }
                  />
                </DockPanelHeaderTarget.Provider>,
                host,
                area.id
              )
            }
          )}
      </LayoutStateContext.Provider>
    )
  },
  (oldProps, newProps) =>
    isEqual(oldProps.layout, newProps.layout) &&
    oldProps.areaLibrary === newProps.areaLibrary &&
    oldProps.actionLibrary === newProps.actionLibrary &&
    oldProps.enableContextMenus === newProps.enableContextMenus &&
    oldProps.enablePaneDocking === newProps.enablePaneDocking &&
    oldProps.paneHeaders === newProps.paneHeaders &&
    oldProps.paneNameAlwaysShow === newProps.paneNameAlwaysShow &&
    oldProps.attachPaneFocus === newProps.attachPaneFocus &&
    oldProps.showDebugPanel === newProps.showDebugPanel &&
    isEqual(oldProps.notifications, newProps.notifications) &&
    isEqual(oldProps.artifactGraph, newProps.artifactGraph)
)

/*
 * A layout is a nested set of Areas (Splits or Panes),
 * ending in leaf nodes that contain UI components.
 */
function LayoutNode({
  layout,
  onClose,
  collapsedRailDirection,
  spansWorkspaceWidth = false,
}: {
  layout: Layout
  collapsedRailDirection?: Direction
  spansWorkspaceWidth?: boolean
} & Partial<Closeable>) {
  const { areaHosts } = useLayoutState()
  if (collapsedRailDirection) {
    return (
      <CollapsedPaneRail layout={layout} direction={collapsedRailDirection} />
    )
  }
  switch (layout.type) {
    case LayoutType.Splits:
      return (
        <SplitLayout
          layout={layout}
          key={`node-${layout.id}`}
          onClose={onClose}
          spansWorkspaceWidth={spansWorkspaceWidth}
        />
      )
    case LayoutType.Panes:
      return (
        <PaneLayout
          layout={layout}
          key={`node-${layout.id}`}
          spansWorkspaceWidth={spansWorkspaceWidth}
        />
      )
    case LayoutType.Simple:
      return areaHosts ? (
        <AreaSlot id={layout.id} hosts={areaHosts} />
      ) : (
        <SimpleArea layout={layout} onClose={onClose} />
      )
  }
}

function SimpleArea({
  layout,
  onClose,
}: { layout: SimpleLayout } & Partial<Closeable>) {
  const { areaLibrary } = useLayoutState()
  const { Component, ...props } =
    areaLibrary[layout.areaType] ?? missingAreaDefinition
  return <Component areaConfig={props} layout={layout} onClose={onClose} />
}

function AreaSlot({
  id,
  hosts,
}: {
  id: string
  hosts: Map<string, HTMLElement>
}) {
  const mount = useCallback(
    (slot: HTMLDivElement | null) => {
      const host = hosts.get(id)
      if (host && slot) slot.appendChild(host)
    },
    [hosts, id]
  )
  return <div className="contents" ref={mount} />
}

function mountedAreas(
  layout: Layout,
  library: AreaLibrary,
  paneId?: string,
  primary = true
): { area: SimpleLayout; paneId?: string; primary: boolean }[] {
  if (layout.type === LayoutType.Simple)
    return [{ area: layout, paneId, primary }]
  if (layout.type === LayoutType.Splits) {
    return layout.children.flatMap((child, index) =>
      mountedAreas(
        child,
        library,
        paneId,
        paneId ? primary && index === 0 : true
      )
    )
  }
  const activeIds = new Set([
    ...layout.activeIndices.map((i) => layout.children[i]?.id),
    ...(layout.minimizedPaneIds ?? []),
  ])
  for (const group of layout.tabGroups ?? []) {
    if (group.some((id) => activeIds.has(id)))
      for (const id of group) activeIds.add(id)
  }
  return layout.children.flatMap((child) =>
    activeIds.has(child.id) && !isHiddenPane(child, library)
      ? mountedAreas(child, library, child.id)
      : []
  )
}

type OpenDockPane = { pane: Layout; group?: PaneLayoutType }

function openDockPanes(layout: Layout, library: AreaLibrary): OpenDockPane[] {
  if (layout.type === LayoutType.Simple) {
    return layout.areaType === AreaType.ModelingScene ? [{ pane: layout }] : []
  }
  if (layout.type === LayoutType.Splits) {
    return layout.children.flatMap((child) => openDockPanes(child, library))
  }
  return layout.activeIndices.flatMap((index) => {
    const pane = layout.children[index]
    if (!pane || isHiddenPane(pane, library)) return []
    return hasPaneGroups(pane)
      ? openDockPanes(pane, library)
      : [{ pane, group: layout }]
  })
}

function isHiddenPane(pane: PaneChild, library: AreaLibrary) {
  if (pane.type !== LayoutType.Simple) return false
  const area = library[pane.areaType]
  return area === undefined || area.hide()
}

function orderedPaneSlots(group: PaneLayoutType, library: AreaLibrary) {
  const openSizes = new Map(
    group.activeIndices.map((index, sizeIndex) => [
      group.children[index]?.id,
      sizeIndex,
    ])
  )
  const visible = group.children.filter((pane) => !isHiddenPane(pane, library))
  const seenStacks = new Set<string[]>()
  return group.children.flatMap((pane) => {
    const tabs = group.tabGroups?.find((ids) => ids.includes(pane.id))
    if (tabs && seenStacks.has(tabs)) return []
    if (tabs) seenStacks.add(tabs)

    // A stack keeps its first tab's position while a different tab is selected.
    const members = tabs
      ? visible.filter(({ id }) => tabs.includes(id))
      : visible.filter(({ id }) => id === pane.id)
    const item =
      members.find(({ id }) => openSizes.has(id)) ??
      members.find(({ id }) => group.minimizedPaneIds?.includes(id))
    return item ? [{ item, sizeIndex: openSizes.get(item.id) }] : []
  })
}

function paneTabs(
  pane: Layout,
  group: PaneLayoutType | undefined,
  library: AreaLibrary
) {
  const tabs = group?.tabGroups?.find((ids) => ids.includes(pane.id))
  return tabs && group
    ? group.children.filter(
        (child) => tabs.includes(child.id) && !isHiddenPane(child, library)
      )
    : [pane]
}

function collapsedSplitPanes(
  layout: Layout,
  library: AreaLibrary,
  group?: PaneLayoutType
): Layout[] {
  if (group && !hasPaneGroups(layout)) return paneTabs(layout, group, library)
  if (layout.type === LayoutType.Panes) {
    return orderedPaneSlots(layout, library).flatMap(({ item }) =>
      collapsedSplitPanes(item, library, layout)
    )
  }
  if (layout.type === LayoutType.Splits) {
    return layout.children.flatMap((child) =>
      collapsedSplitPanes(child, library)
    )
  }
  return []
}

type HeaderTabs = { before: Layout[]; after: Layout[] }
const HeaderTabsContext = createContext<ReadonlyMap<string, HeaderTabs>>(
  new Map()
)

function horizontalHeaderTabs(
  children: Layout[],
  collapsed: boolean[],
  library: AreaLibrary,
  group?: PaneLayoutType
) {
  const hosts = children.flatMap((child, index) => {
    if (collapsed[index]) return []
    const panes =
      group && !hasPaneGroups(child)
        ? [child]
        : openDockPanes(child, library).map(({ pane }) => pane)
    return panes.length
      ? [{ index, first: panes[0].id, last: panes.at(-1)!.id }]
      : []
  })
  const attachments = new Map<string, HeaderTabs>()
  const tabbedIds = new Set<string>()
  if (!hosts.length) return { attachments, tabbedIds }

  for (const [index, child] of children.entries()) {
    // An independent vertical stack still has its own vertical rail.
    const horizontal =
      group ||
      (child.type === LayoutType.Panes
        ? child.splitOrientation === 'inline' && !child.collapsedRailOrientation
        : child.type === LayoutType.Splits && child.orientation === 'inline')
    if (!collapsed[index] || !horizontal) continue
    const panes = collapsedSplitPanes(child, library, group)
    if (!panes.length) continue
    const next = hosts.find((host) => host.index > index)
    const hostId = next?.first ?? hosts.at(-1)!.last
    const tabs = attachments.get(hostId) ?? { before: [], after: [] }
    tabs[next ? 'before' : 'after'].push(...panes)
    attachments.set(hostId, tabs)
    tabbedIds.add(child.id)
  }
  return { attachments, tabbedIds }
}

function containsSeparateRails(
  split: SplitLayoutType,
  library: AreaLibrary
): boolean {
  return split.children.some((child) => {
    if (child.type === LayoutType.Splits)
      return containsSeparateRails(child, library)
    if (child.type !== LayoutType.Panes) return false
    const slots = orderedPaneSlots(child, library)
    return (
      slots.length > 0 &&
      (child.splitOrientation !== split.orientation || slots.length > 1)
    )
  })
}

type CollapsedRailSection = { weight: number } & (
  | { group: PaneLayoutType; panes: PaneChild[] }
  | {
      branchId: string
      slotId?: string
      sections: CollapsedRailSection[]
    }
)

function collapsedRailSections(
  layout: Layout,
  direction: Direction,
  library: AreaLibrary,
  outlineRailGroups = false
): CollapsedRailSection[] {
  if (layout.type === LayoutType.Simple) return []
  if (layout.type === LayoutType.Panes) {
    const sections: CollapsedRailSection[] = []
    for (const { item } of orderedPaneSlots(layout, library)) {
      if (hasPaneGroups(item)) {
        // A collapsed nested split occupies one slot on its parent's rail.
        const branch = collapsedRailSections(
          item,
          direction,
          library,
          outlineRailGroups
        )
        if (branch.length) {
          sections.push({
            branchId: item.id,
            slotId: item.id,
            sections: branch,
            weight: 1,
          })
        }
      } else {
        const previous = sections.at(-1)
        if (previous && 'group' in previous) previous.panes.push(item)
        else sections.push({ group: layout, panes: [item], weight: 1 })
      }
    }
    return sections.map((section) => ({
      ...section,
      weight: 1 / sections.length,
    }))
  }

  // Preserve the proportions of collapsed branches that share the rail's axis.
  const aligned = orientationToDirection(layout.orientation) === direction
  const branches = layout.children.flatMap((child, index) => {
    const branch = collapsedRailSections(
      child,
      direction,
      library,
      outlineRailGroups
    )
    if (!branch.length) return []
    const sections: CollapsedRailSection[] =
      child.type === LayoutType.Splits ||
      (outlineRailGroups &&
        child.type === LayoutType.Panes &&
        orderedPaneSlots(child, library).length > 1)
        ? [{ branchId: child.id, sections: branch, weight: 1 }]
        : branch
    const savedSize =
      child.type === LayoutType.Panes ? child.onExpandSize : undefined
    const size = aligned ? (savedSize ?? layout.sizes[index]) : 1
    return [{ sections, size: size > 0 ? size : 1 }]
  })
  const total = branches.reduce((sum, { size }) => sum + size, 0)
  return branches.flatMap(({ sections, size }) =>
    sections.map((section) => ({
      ...section,
      weight: section.weight * (size / total),
    }))
  )
}

function CollapsedPaneRail({
  layout,
  direction,
  outlineRailGroups = false,
}: {
  layout: Layout
  direction: Direction
  outlineRailGroups?: boolean
}) {
  const { areaLibrary } = useLayoutState()
  return (
    <PaneRail
      direction={direction}
      sections={collapsedRailSections(
        layout,
        direction,
        areaLibrary,
        outlineRailGroups
      )}
      fitThickness={
        layout.type === LayoutType.Panes && !!layout.collapsedRailOrientation
      }
    />
  )
}

function PaneRail({
  direction,
  sections,
  outlined = false,
  fitThickness = false,
}: {
  direction: Direction
  sections: CollapsedRailSection[]
  outlined?: boolean
  fitThickness?: boolean
}) {
  const { docking, paneNameAlwaysShow } = useLayoutState()
  if (!sections.length) return null

  const vertical = direction === 'vertical'
  const labeledRows = vertical && paneNameAlwaysShow
  const flex = fitThickness && vertical ? 'flex-none' : 'flex-1'
  const horizontalAlignment = fitThickness && !vertical ? 'self-start' : ''
  const width = vertical ? (labeledRows ? 'w-max max-w-48' : 'w-9') : ''
  return (
    <div
      data-pane-rail={direction}
      data-pane-dock-scope={docking?.scope}
      className={`flex min-h-0 min-w-0 bg-2 scrollbar-hide ${flex} ${horizontalAlignment} ${vertical ? 'flex-col overflow-y-auto overflow-x-hidden' : 'overflow-x-auto overflow-y-hidden'} ${width} ${outlined ? 'gap-1' : ''}`}
    >
      {sections.map((section, index) => (
        <Fragment
          key={'branchId' in section ? section.branchId : section.panes[0].id}
        >
          {index > 0 &&
          !outlined &&
          !('branchId' in section) &&
          !('branchId' in sections[index - 1]) ? (
            <span
              aria-hidden
              data-pane-rail-divider
              className={`shrink-0 self-center b-4 ${vertical ? 'my-1.5 h-px w-4 border-t' : 'mx-1.5 h-4 w-px border-l'}`}
            />
          ) : null}
          <div
            data-pane-dock-group
            className={`flex ${vertical ? 'flex-none flex-col' : 'min-w-max basis-0 shrink-0'}`}
            style={vertical ? undefined : { flexGrow: section.weight }}
          >
            {'branchId' in section ? (
              <div
                data-pane-rail-branch={section.branchId}
                data-pane-rail-slot={section.slotId}
                className={`flex shrink-0 rounded-sm outline outline-1 -outline-offset-1 outline-color-4 ${labeledRows ? 'self-stretch' : 'self-start'} ${vertical ? 'my-0.5' : 'mx-0.5'}`}
              >
                <PaneRail
                  direction={direction}
                  sections={section.sections}
                  outlined
                />
              </div>
            ) : (
              section.panes.map((pane) => (
                <DockPaneHeader
                  key={pane.id}
                  pane={pane}
                  group={section.group}
                  minimized
                  railDirection={direction}
                />
              ))
            )}
          </div>
        </Fragment>
      ))}
    </div>
  )
}

/**
 * Need to see if we should just roll our own resizable component?
 */
function SplitLayout({
  layout,
  onClose,
  spansWorkspaceWidth,
}: {
  layout: SplitLayoutType
  onClose?: (id: string) => void
  spansWorkspaceWidth: boolean
}) {
  return (
    <SplitLayoutContents
      direction={orientationToDirection(layout.orientation)}
      layout={layout}
      onClose={onClose}
      spansWorkspaceWidth={spansWorkspaceWidth}
    />
  )
}

/**
 * A Split layout is a flexbox container with N areas and
 * drag handles at the interior boundaries between them,
 * which the user can drag to resize.
 */
function SplitLayoutContents({
  layout,
  direction,
  onClose,
  paneHeaderGroup,
  paneSizeIndices,
  spansWorkspaceWidth = false,
}: {
  direction: Direction
  paneHeaderGroup?: PaneLayoutType
  paneSizeIndices?: (number | undefined)[]
  layout: Layout
  onClose?: (id: string) => void
  spansWorkspaceWidth?: boolean
}) {
  const ref = useRef<ImperativePanelGroupHandle>(null)
  const { updateSplitSizes, docking, paneHeaders, areaLibrary } =
    useLayoutState()
  const children = 'children' in layout ? layout.children : undefined
  const savedSizes =
    'sizes' in layout &&
    isArray(layout.sizes) &&
    layout.sizes.every(Number.isFinite)
      ? layout.sizes
      : undefined
  const collapsedChildren = useMemo(
    () =>
      paneHeaders
        ? children?.map(
            (child, index) =>
              (paneSizeIndices !== undefined &&
                paneSizeIndices[index] === undefined) ||
              isFullyCollapsed(child)
          )
        : undefined,
    [children, paneHeaders, paneSizeIndices]
  )
  const inheritedTabs = useContext(HeaderTabsContext)
  const headerTabs = useMemo(
    () =>
      docking && direction === 'horizontal' && children && collapsedChildren
        ? horizontalHeaderTabs(
            children,
            collapsedChildren,
            areaLibrary,
            paneHeaderGroup
          )
        : undefined,
    [
      areaLibrary,
      children,
      collapsedChildren,
      direction,
      docking,
      paneHeaderGroup,
    ]
  )
  const tabsByHost = useMemo(() => {
    if (!headerTabs?.attachments.size) return inheritedTabs
    const tabsByHost = new Map(inheritedTabs)
    for (const [id, tabs] of headerTabs.attachments) {
      const inherited = inheritedTabs.get(id)
      tabsByHost.set(
        id,
        inherited
          ? {
              before: [...inherited.before, ...tabs.before],
              after: [...tabs.after, ...inherited.after],
            }
          : tabs
      )
    }
    return tabsByHost
  }, [headerTabs, inheritedTabs])
  const lastExpanded = collapsedChildren?.lastIndexOf(false)
  const hasExpandedChild = lastExpanded !== undefined && lastExpanded >= 0
  // Independent rail bands keep their proportions only when the entire split
  // is collapsed. An open sibling gets the space beyond the rail itself.
  const compactChildren = useMemo(
    () =>
      collapsedChildren?.map((collapsed, index) => {
        const child = children?.[index]
        return (
          collapsed &&
          (hasExpandedChild ||
            !(
              layout.type === LayoutType.Splits &&
              child?.type === LayoutType.Splits &&
              containsSeparateRails(child, areaLibrary)
            ))
        )
      }),
    [areaLibrary, children, collapsedChildren, hasExpandedChild, layout.type]
  )
  const lastFlexible = compactChildren?.lastIndexOf(false)
  const hasFixedPanels =
    (lastFlexible ?? -1) >= 0 && compactChildren?.includes(true)
  const openSize =
    savedSizes?.reduce(
      (total, size, index) => total + (compactChildren?.[index] ? 0 : size),
      0
    ) ?? 0
  const sizes = useMemo(() => {
    if (!hasFixedPanels || !savedSizes || !compactChildren) return savedSizes
    const openCount = compactChildren.filter((compact) => !compact).length
    return savedSizes.map((size, index) => {
      if (compactChildren[index]) return 0
      return openSize ? (size / openSize) * 100 : 100 / openCount
    })
  }, [compactChildren, hasFixedPanels, openSize, savedSizes])
  const childrenSpanWorkspaceWidth =
    spansWorkspaceWidth && direction === 'vertical'
  const showCollapsedTitles =
    direction === 'vertical' &&
    !childrenSpanWorkspaceWidth &&
    (layout.type !== LayoutType.Splits ||
      !containsSeparateRails(layout, areaLibrary)) &&
    hasExpandedChild

  useEffect(() => {
    const currentLayout = ref.current?.getLayout()
    if (!currentLayout?.length || !sizes) {
      return
    }

    if (sizes.length === currentLayout.length) {
      ref.current?.setLayout(sizes)
    } else {
      console.error(
        `Attempted to set Split layout sizes imperatively to a mismatched array of sizes. ID: ${layout.id}, real sizes: ${currentLayout}, attempted: ${sizes}`
      )
    }
  }, [sizes, layout.id])

  if (!children || !savedSizes || !sizes) {
    return <></>
  }

  function onHandleDrag(isDragging: boolean) {
    if (isDragging) return
    const resized = ref.current?.getLayout()
    if (!resized || resized.length !== children?.length) return
    // Keep the saved sizes of collapsed panels so reopening can restore them.
    const newSizes = hasFixedPanels
      ? resized.map((size, index) =>
          compactChildren?.[index]
            ? openSize > 0
              ? (savedSizes?.[index] ?? 0)
              : 0
            : (size * (openSize || 100)) / 100
        )
      : resized
    const activeSizes: number[] = paneSizeIndices ? [] : newSizes
    paneSizeIndices?.forEach((sizeIndex, slotIndex) => {
      if (sizeIndex !== undefined) activeSizes[sizeIndex] = newSizes[slotIndex]
    })
    updateSplitSizes({ targetNodeId: layout.id, newSizes: activeSizes })
  }

  return (
    children.length && (
      <HeaderTabsContext.Provider value={tabsByHost}>
        <PanelGroup
          id={layout.id}
          direction={direction}
          className="bg-3"
          ref={ref}
        >
          {children.map((a, i, arr) => {
            const tabbed = headerTabs?.tabbedIds.has(a.id)
            const minimized =
              paneSizeIndices !== undefined && paneSizeIndices[i] === undefined
            const disableResize =
              lastExpanded !== undefined
                ? Boolean(collapsedChildren?.[i]) || i >= lastExpanded
                : !shouldEnableResizeHandle(a, i, arr)
            const fixed = hasFixedPanels && compactChildren?.[i]
            const disableFlex =
              shouldDisableFlex(a, layout) || compactChildren?.[i]
            const isCollapsed = isCollapsedPaneLayout(a) || compactChildren?.[i]
            const railOrientation =
              a.type === LayoutType.Panes
                ? a.collapsedRailOrientation
                : undefined
            // Shave off a strip along the edge shared with an open sibling.
            const collapsedRailDirection =
              !fixed && railOrientation
                ? orientationToDirection(railOrientation)
                : getOppositionDirection(direction)
            return (
              <Fragment key={a.id}>
                <Panel
                  id={a.id}
                  // New constraints must register with the group before they
                  // can be applied to a layout with different sibling panels.
                  key={fixed ? 'compact' : 'resizable'}
                  order={i}
                  defaultSize={fixed ? 0 : isCollapsed ? undefined : sizes[i]}
                  className={`flex bg-default ${disableFlex ? '!flex-none !overflow-visible' : ''} ${minimized ? 'items-start' : ''} ${minimized && direction === 'horizontal' ? 'w-max' : ''}`}
                  style={tabbed ? { display: 'none' } : undefined}
                  minSize={fixed ? 0 : 2}
                  maxSize={fixed ? 0 : undefined}
                >
                  {tabbed ? null : fixed &&
                    a.type === LayoutType.Splits &&
                    containsSeparateRails(a, areaLibrary) ? (
                    <CollapsedPaneRail
                      layout={a}
                      direction={collapsedRailDirection}
                      outlineRailGroups
                    />
                  ) : minimized && paneHeaderGroup ? (
                    <div className="min-w-0 flex-1">
                      <DockPaneHeader
                        pane={a}
                        group={paneHeaderGroup}
                        minimized
                      />
                    </div>
                  ) : (
                    <PaneDockTarget
                      pane={a}
                      group={
                        layout.type === LayoutType.Panes
                          ? (paneHeaderGroup ?? layout)
                          : undefined
                      }
                      enabled={
                        Boolean(docking) &&
                        ((layout.type === LayoutType.Panes &&
                          (!paneHeaders || !hasPaneGroups(a))) ||
                          (a.type === LayoutType.Simple &&
                            a.areaType === AreaType.ModelingScene))
                      }
                    >
                      <LayoutNode
                        layout={a}
                        collapsedRailDirection={
                          paneHeaders &&
                          isCollapsed &&
                          (!showCollapsedTitles ||
                            a.type === LayoutType.Splits ||
                            railOrientation)
                            ? collapsedRailDirection
                            : undefined
                        }
                        spansWorkspaceWidth={childrenSpanWorkspaceWidth}
                        onClose={(idOverride?: unknown) => {
                          onClose?.(
                            typeof idOverride === 'string' ? idOverride : a.id
                          )
                        }}
                      />
                    </PaneDockTarget>
                  )}
                </Panel>
                <ResizeHandle
                  direction={direction}
                  id={`handle-${a.id}`}
                  disabled={disableResize}
                  hidden={tabbed}
                  layout={layout}
                  currentIndex={i}
                  onDragging={onHandleDrag}
                />
              </Fragment>
            )
          })}
        </PanelGroup>
      </HeaderTabsContext.Provider>
    )
  )
}

const panePreviewClass: Record<PaneDock, string> = {
  left: 'inset-y-0 left-0 w-1/2',
  right: 'inset-y-0 right-0 w-1/2',
  top: 'inset-x-0 top-0 h-1/2',
  bottom: 'inset-x-0 bottom-0 h-1/2',
  stack: 'inset-1/4',
}

const splitEdgePreviewClass: Record<Exclude<PaneDock, 'stack'>, string> = {
  left: 'inset-y-0 left-0 w-1.5 -translate-x-1/2',
  right: 'inset-y-0 right-0 w-1.5 translate-x-1/2',
  top: 'inset-x-0 top-0 h-1.5 -translate-y-1/2',
  bottom: 'inset-x-0 bottom-0 h-1.5 translate-y-1/2',
}

const fullSpanSnapDistance = 6

function railAtEnd(
  workspace: HTMLElement | null,
  scope: string,
  x: number,
  y: number
) {
  const rails =
    workspace?.querySelectorAll<HTMLElement>('[data-pane-rail]') ?? []
  return Array.from(rails).find((rail) => {
    if (rail.dataset.paneDockScope !== scope) return false
    const { top, bottom, left, right, width, height } =
      rail.getBoundingClientRect()
    if (!width || !height) return false
    const atEnd = (position: number, start: number, end: number) =>
      (position < start && start - position <= fullSpanSnapDistance) ||
      (position > end && position - end <= fullSpanSnapDistance)
    return rail.dataset.paneRail === 'vertical'
      ? x >= left && x <= right && atEnd(y, top, bottom)
      : y >= top && y <= bottom && atEnd(x, left, right)
  })
}

function hitTestRail(
  layout: Layout,
  rail: HTMLElement,
  sourceId: string,
  x: number,
  y: number
): DockPreview | undefined {
  const vertical = rail.dataset.paneRail === 'vertical'
  const position = vertical ? y : x
  const railBounds = rail.getBoundingClientRect()
  if (!railBounds.width || !railBounds.height) return
  const endOfRail = vertical ? railBounds.bottom : railBounds.right
  const startOfRail = vertical ? railBounds.top : railBounds.left
  const slots = Array.from(
    rail.querySelectorAll<HTMLElement>(
      '[data-pane-rail-slot], [data-pane-rail-branch]'
    )
  ).flatMap((slot) => {
    if (slot.closest('[data-pane-rail]') !== rail) return []
    const id = slot.dataset.paneRailSlot
    const { top, bottom, left, right } = slot.getBoundingClientRect()
    const start = vertical ? top : left
    const end = vertical ? bottom : right
    return end > start && end > startOfRail && start < endOfRail
      ? [{ id, element: slot, start, end }]
      : []
  })
  if (slots.some(({ start, end }) => position >= start && position <= end))
    return

  const following = slots.findIndex(({ start }) => start > position)
  const next = slots[following]
  const previous = slots[following === -1 ? slots.length - 1 : following - 1]
  // A shared gap consistently inserts before the following slot.
  const nextAnchor = next?.id && railDockAnchor(layout, sourceId, next.id)
  const targetId =
    nextAnchor ||
    (previous?.id && railDockAnchor(layout, sourceId, previous.id))
  if (!targetId) return

  let marker: number
  if (next && previous) {
    const divider = Array.from(
      rail.querySelectorAll('[data-pane-rail-divider]')
    )
      .filter((element) => element.closest('[data-pane-rail]') === rail)
      .map((element) => {
        const { top, height, left, width } = element.getBoundingClientRect()
        return vertical ? top + height / 2 : left + width / 2
      })
      .find(
        (coordinate) => coordinate > previous.end && coordinate < next.start
      )
    marker = (divider ?? (previous.end + next.start) / 2) - 1
  } else {
    const slot = next ?? previous
    const visibleIcons = Array.from(
      slot.element.querySelectorAll('button[data-pane-tab-id]')
    )
      .filter((button) => button.closest('[data-pane-rail]') === rail)
      .map((button) => {
        const { top, bottom, left, right } = button.getBoundingClientRect()
        return vertical
          ? { start: top, end: bottom }
          : { start: left, end: right }
      })
      .filter(
        ({ start, end }) =>
          end > start && end > startOfRail && start < endOfRail
      )
    const icon = visibleIcons.at(next ? 0 : -1) ?? slot
    marker = next ? icon.start - 2 : icon.end
  }
  marker = Math.max(startOfRail, Math.min(endOfRail - 2, marker))
  return {
    dock: 'rail',
    targetId,
    before: Boolean(nextAnchor),
    fullSplit: false,
    bounds: vertical
      ? {
          left: railBounds.left + 4,
          top: marker,
          width: railBounds.width - 8,
          height: 2,
        }
      : {
          left: marker,
          top: railBounds.top + 4,
          width: 2,
          height: railBounds.height - 8,
        },
  }
}

function fullSpanDividerAt(
  workspace: HTMLElement,
  bounds: DOMRect,
  x: number,
  y: number
) {
  let closest:
    | {
        handle: HTMLElement
        vertical: boolean
        position: number
        distance: number
      }
    | undefined
  for (const handle of workspace.querySelectorAll<HTMLElement>(
    '[data-panel-resize-handle-enabled="true"]'
  )) {
    const divider = handle.getBoundingClientRect()
    const vertical = handle.dataset.panelGroupDirection === 'horizontal'
    const spansWorkspace = vertical
      ? Math.abs(divider.top - bounds.top) <= 2 &&
        Math.abs(divider.bottom - bounds.bottom) <= 2
      : Math.abs(divider.left - bounds.left) <= 2 &&
        Math.abs(divider.right - bounds.right) <= 2
    if (!spansWorkspace) continue

    const position = vertical
      ? divider.left + divider.width / 2
      : divider.top + divider.height / 2
    const distance = Math.abs((vertical ? x : y) - position)
    if (
      distance <= fullSpanSnapDistance &&
      (!closest || distance < closest.distance)
    ) {
      closest = { handle, vertical, position, distance }
    }
  }
  return closest
}

function hitTestPane(
  layout: Layout,
  scope: string,
  sourceId: string,
  x: number,
  y: number,
  workspaceElement: HTMLElement | null
): DockPreview | undefined {
  const hit = document.elementFromPoint(x, y)
  const rail =
    hit?.closest<HTMLElement>('[data-pane-rail]') ??
    railAtEnd(workspaceElement, scope, x, y)
  if (rail?.dataset.paneDockScope === scope) {
    return hitTestRail(layout, rail, sourceId, x, y)
  }
  const paneAt = (px: number, py: number) => {
    const pane = (
      px === x && py === y ? hit : document.elementFromPoint(px, py)
    )?.closest<HTMLElement>('[data-pane-dock-id]')
    return pane?.dataset.paneDockScope === scope &&
      !pane.closest('[data-pane-rail]')
      ? pane
      : undefined
  }
  const pane = paneAt(x, y)
  const workspace = workspaceElement?.getBoundingClientRect()
  if (
    workspace &&
    workspace.width > 0 &&
    workspace.height > 0 &&
    x >= workspace.left - fullSpanSnapDistance &&
    x <= workspace.right + fullSpanSnapDistance &&
    y >= workspace.top - fullSpanSnapDistance &&
    y <= workspace.bottom + fullSpanSnapDistance
  ) {
    const distances = [
      ['left', x - workspace.left],
      ['right', workspace.right - x],
      ['top', y - workspace.top],
      ['bottom', workspace.bottom - y],
    ] as const
    const nearest = Math.min(
      ...distances.map(([, distance]) => Math.abs(distance))
    )
    const edge = distances.find(
      ([, distance]) => Math.abs(distance) === nearest
    )
    if (edge && nearest <= fullSpanSnapDistance) {
      const plan = planWorkspaceEdgeDock(
        layout,
        sourceId,
        edge[0],
        pane?.dataset.paneDockId
      )
      if (!plan) return
      if (!plan.targetId)
        return { dock: plan.dock, fullSplit: true, bounds: workspace }
      const { targetId, dock } = plan
      const target = Array.from(
        workspaceElement?.querySelectorAll<HTMLElement>(
          '[data-pane-dock-id]'
        ) ?? []
      ).find(
        (element) =>
          element.dataset.paneDockScope === scope &&
          element.dataset.paneDockId === targetId
      )
      if (target?.closest('[data-pane-rail]')) return
      const bounds = target?.getBoundingClientRect()
      if (bounds?.width && bounds.height)
        return { targetId, dock, fullSplit: false, bounds }
      return
    }
  }

  if (
    workspaceElement &&
    workspace?.width &&
    workspace.height &&
    x >= workspace.left &&
    x <= workspace.right &&
    y >= workspace.top &&
    y <= workspace.bottom
  ) {
    const divider = fullSpanDividerAt(workspaceElement, workspace, x, y)
    if (divider) {
      const splitId = divider.handle.dataset.panelGroupId
      const beforeId =
        divider.handle.previousElementSibling?.getAttribute('data-panel-id')
      if (
        splitId &&
        beforeId &&
        canDockAtWorkspaceDivider(layout, sourceId, { splitId, beforeId })
      ) {
        return {
          dock: divider.vertical ? 'left' : 'top',
          divider: { splitId, beforeId },
          fullSplit: true,
          bounds: divider.vertical
            ? {
                left: divider.position,
                top: workspace.top,
                width: 0,
                height: workspace.height,
              }
            : {
                left: workspace.left,
                top: divider.position,
                width: workspace.width,
                height: 0,
              },
        }
      }
      const before = (divider.vertical ? x : y) < divider.position
      const probe = (offset: number) =>
        divider.vertical
          ? paneAt(divider.position + offset, y)
          : paneAt(x, divider.position + offset)
      const offset = before ? -2 : 2
      const target = [pane, probe(offset), probe(-offset)].find(
        (candidate) => candidate && candidate.dataset.paneDockId !== sourceId
      )
      const targetId = target?.dataset.paneDockId
      if (target && targetId) {
        const rect = target.getBoundingClientRect()
        const group = findLayoutParentNode({
          rootLayout: layout,
          targetNodeId: targetId,
        })
        const alongSplit =
          group?.type === LayoutType.Panes &&
          group.splitOrientation === (divider.vertical ? 'inline' : 'block')
        const dock = alongSplit
          ? divider.vertical
            ? rect.left >= divider.position
              ? 'left'
              : 'right'
            : rect.top >= divider.position
              ? 'top'
              : 'bottom'
          : divider.vertical
            ? y < rect.top + rect.height / 2
              ? 'top'
              : 'bottom'
            : x < rect.left + rect.width / 2
              ? 'left'
              : 'right'
        if (rect.width && rect.height)
          return { targetId, dock, fullSplit: false, bounds: rect }
      }
    }
  }
  const targetId = pane?.dataset.paneDockId
  if (!pane || !targetId || targetId === sourceId) return
  const rect = pane.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  const dock = paneDockAt(
    (x - rect.left) / rect.width,
    (y - rect.top) / rect.height
  )
  return {
    targetId,
    dock,
    fullSplit: false,
    bounds: {
      top: rect.top,
      left: rect.left,
      width: rect.width,
      height: rect.height,
    },
  }
}

function PaneDockTarget({
  pane,
  group,
  enabled,
  children,
}: {
  pane: Layout
  group?: PaneLayoutType
  enabled: boolean
  children: ReactNode
}) {
  const { docking, paneHeaders } = useLayoutState()
  if (!enabled || !docking) return children
  return (
    <div
      data-pane-motion-id={pane.id}
      data-pane-motion-kind="expanded"
      data-pane-visibility="open"
      data-pane-dock-id={pane.id}
      data-pane-dock-scope={docking.scope}
      className={`group/pane-dock relative flex min-w-0 min-h-0 flex-1 ${paneHeaders ? 'flex-col' : ''}`}
    >
      {paneHeaders ? <DockPaneHeader pane={pane} group={group} /> : null}
      {paneHeaders ? (
        <div className="relative flex min-w-0 min-h-0 flex-1">{children}</div>
      ) : (
        children
      )}
      {!paneHeaders ? (
        <button
          type="button"
          title={`Drag ${pane.label}`}
          aria-label={`Drag ${pane.label}`}
          {...docking.grip(pane.id)}
          className="absolute left-1/2 top-0 z-10 -translate-x-1/2 touch-none cursor-grab rounded-sm bg-2 p-0.5 opacity-0 group-hover/pane-dock:opacity-100 focus-visible:opacity-100 active:cursor-grabbing"
        >
          <CustomIcon name="sixDots" className="size-4 rotate-90" aria-hidden />
        </button>
      ) : null}
    </div>
  )
}

function paneGroups(layout: Layout): PaneLayoutType[] {
  if (layout.type === LayoutType.Simple) return []
  const nested = layout.children.flatMap(paneGroups)
  return layout.type === LayoutType.Panes ? [layout, ...nested] : nested
}

export function ViewLayoutControls({
  layout,
  areaLibrary,
  togglePane,
  selectWorkspace,
}: {
  layout: Layout
  areaLibrary: AreaLibrary
  selectWorkspace: (preset: WorkspacePreset) => void
  togglePane: (id: string, shouldExpand: boolean) => void
}) {
  const panes = paneGroups(layout).flatMap((group) =>
    group.children.flatMap((pane, index) =>
      hasPaneGroups(pane) || isHiddenPane(pane, areaLibrary)
        ? []
        : [
            {
              pane,
              open: group.activeIndices.includes(index),
              shortcut:
                pane.type === LayoutType.Simple
                  ? areaLibrary[pane.areaType]?.shortcut
                  : undefined,
            },
          ]
    )
  )
  const scene = findLayoutChildNode({
    rootLayout: layout,
    targetNodeId: 'modeling-scene',
  })
  if (
    scene?.type === LayoutType.Simple &&
    !panes.some(({ pane }) => pane.id === scene.id)
  ) {
    panes.unshift({
      pane: { ...scene, icon: 'model' },
      open: true,
      shortcut: undefined,
    })
  }
  const shortcuts = panes.map(({ pane, open, shortcut }) => (
    <LayoutMenuShortcut
      key={pane.id}
      shortcut={shortcut}
      invoke={() => togglePane(pane.id, !open)}
    />
  ))
  if (isDesktop()) return <>{shortcuts}</>
  return (
    <Popover className="relative flex items-center">
      {shortcuts}
      <Popover.Button
        data-testid="view-menu-toggle"
        data-onboarding-id="view-menu"
        className="flex items-center gap-1 rounded-sm px-2 py-1 text-sm hover:bg-3"
      >
        View <CustomIcon name="caretDown" className="size-3" aria-hidden />
      </Popover.Button>
      <Popover.Panel className="absolute top-full right-0 z-10 max-h-[70vh] min-w-48 overflow-auto rounded border b-4 bg-1 p-1 shadow-lg">
        {({ close }) => (
          <>
            <details className="p-1">
              <summary className="cursor-pointer text-sm">Panes</summary>
              {panes.map(({ pane, open }) => (
                <button
                  type="button"
                  key={pane.id}
                  data-testid={`${pane.id}-pane-button`}
                  aria-pressed={open}
                  onClick={() => {
                    togglePane(pane.id, !open)
                    close()
                  }}
                  className="flex min-h-8 w-full items-center gap-2 rounded-sm px-2 text-left text-sm hover:bg-3"
                >
                  <CustomIcon
                    name={open ? 'checkmark' : pane.icon}
                    className="size-4"
                    aria-hidden
                  />
                  {pane.label}
                </button>
              ))}
            </details>
            <details className="p-1">
              <summary className="cursor-pointer text-sm">Workspace</summary>
              {workspaceMenuItems.map(({ preset, label }) => (
                <button
                  type="button"
                  key={preset}
                  className="flex min-h-8 w-full items-center rounded-sm px-2 text-left text-sm hover:bg-3"
                  onClick={() => {
                    selectWorkspace(preset)
                    close()
                  }}
                >
                  {label}
                </button>
              ))}
            </details>
          </>
        )}
      </Popover.Panel>
    </Popover>
  )
}

function LayoutMenuShortcut({
  shortcut,
  invoke,
}: {
  shortcut?: string
  invoke: () => void
}) {
  useHotkeys(
    shortcut || '',
    invoke,
    { scopes: ['modeling'], enabled: Boolean(shortcut) },
    [invoke]
  )
  return null
}

const existingProjectActions: string[] = [
  ActionType.AddFile,
  ActionType.Export,
  ActionType.ExportProjectArchive,
  ActionType.Make,
]

export function ProjectLayoutActions({
  layout,
  actionLibrary,
  close,
}: {
  layout: Layout
  actionLibrary: ActionLibrary
  close?: () => void
}) {
  const actions = paneGroups(layout).flatMap(({ actions }) => actions ?? [])
  return actions.map((action) => {
    const definition = actionLibrary[action.actionType]
    if (!definition) return null
    if (!close)
      return (
        <LayoutMenuShortcut
          key={action.id}
          shortcut={definition.shortcut}
          invoke={definition.execute}
        />
      )
    if (existingProjectActions.includes(action.actionType)) return null
    return (
      <ProjectLayoutAction
        key={action.id}
        action={action}
        definition={definition}
        close={close}
      />
    )
  })
}

function ProjectLayoutAction({
  action,
  definition,
  close,
}: {
  action: Action
  definition: ActionTypeDefinition
  close: () => void
}) {
  useSignals()
  const hidden = definition.useHidden?.()
  const disabledReason = definition.useDisabled?.()
  if (hidden) return null
  return (
    <li>
      <button
        type="button"
        disabled={disabledReason !== undefined}
        title={disabledReason}
        className="flex min-h-8 w-full items-center gap-2 rounded-sm px-2 text-left text-sm hover:bg-3 disabled:opacity-60"
        onClick={() => {
          definition.execute()
          close()
        }}
      >
        <CustomIcon
          name={definition.icon ?? action.icon}
          className="size-4"
          aria-hidden
        />
        {definition.label ?? action.label}
      </button>
    </li>
  )
}

const paneAddActions = [
  { dock: 'left', label: 'Split Left', icon: 'arrowLeft' },
  { dock: 'right', label: 'Split Right', icon: 'arrowRight' },
  { dock: 'top', label: 'Split Up', icon: 'arrowUp' },
  { dock: 'bottom', label: 'Split Down', icon: 'arrowDown' },
  { dock: 'stack', label: 'Add Tab', icon: 'plus' },
] as const

function DockPaneHeader({
  pane,
  group,
  minimized = false,
  railDirection,
}: {
  pane: Layout
  group?: PaneLayoutType
  minimized?: boolean
  railDirection?: Direction
}) {
  const {
    areaLibrary,
    docking,
    togglePane,
    hideDockedPane,
    addDockedPane,
    dockablePanes,
    focusedPaneId,
    headerHosts,
    paneNameAlwaysShow,
  } = useLayoutState()
  const header = useRef<HTMLDivElement>(null)
  const onRail = railDirection !== undefined
  const showName = !onRail || paneNameAlwaysShow
  const labeledRow = railDirection === 'vertical' && paneNameAlwaysShow
  const railSlotLayout = labeledRow
    ? 'min-w-0 flex-1 flex-col items-stretch'
    : `shrink-0 items-center ${railDirection === 'vertical' ? 'flex-col' : ''}`
  const contextTabId = useRef(pane.id)
  const [addAction, setAddAction] = useState<(typeof paneAddActions)[number]>()
  const selectContextTab = useCallback(
    (event: MouseEvent) => {
      contextTabId.current =
        (event.target instanceof Element &&
          event.target.closest<HTMLElement>('[data-pane-tab-id]')?.dataset
            .paneTabId) ||
        pane.id
      setAddAction(undefined)
    },
    [pane.id]
  )
  const isFocused = !minimized && pane.id === focusedPaneId
  const toggleLabel = `${minimized ? 'Expand' : 'Collapse'} ${pane.label}`
  const tabs = paneTabs(pane, group, areaLibrary)
  const attached = useContext(HeaderTabsContext).get(pane.id)
  const headerTabs = [
    ...(attached?.before ?? []).map((tab) => ({ tab, tucked: true })),
    ...tabs.map((tab) => ({ tab, tucked: false })),
    ...(attached?.after ?? []).map((tab) => ({ tab, tucked: true })),
  ]
  const outlinedTabs = onRail && tabs.length > 1
  const paneChoices = dockablePanes ?? []

  function activateTab(id: string) {
    if (id === pane.id && !minimized) hideDockedPane?.(id, 'collapse')
    else togglePane({ targetNodeId: id, shouldExpand: true })
  }

  const activeIndex = minimized
    ? -1
    : headerTabs.findIndex(({ tab }) => tab.id === pane.id)
  const leadingTabs = activeIndex < 0 ? [] : headerTabs.slice(0, activeIndex)
  const paneTabsToShow =
    activeIndex < 0 ? headerTabs : [headerTabs[activeIndex]]
  const trailingTabs = activeIndex < 0 ? [] : headerTabs.slice(activeIndex + 1)
  const adjacentTabWidth =
    leadingTabs.length && trailingTabs.length ? 'max-w-[33%]' : 'max-w-[50%]'
  const adjacentTabsClass = `flex min-w-0 shrink-0 items-center gap-1 self-stretch overflow-x-auto border-b border-transparent ${adjacentTabWidth}`

  function renderTab({ tab, tucked }: (typeof headerTabs)[number]) {
    const isOpen = tab.id === pane.id && !minimized
    const isCollapsedZookeeper =
      (minimized || tucked) &&
      tab.type === LayoutType.Simple &&
      tab.areaType === AreaType.Zookeeper
    const tabColor =
      isCollapsedZookeeper && !tucked
        ? 'bg-ml-green !text-chalkboard-100 hover:bg-ml-green hover:brightness-95'
        : 'bg-transparent hover:bg-3'
    const icon =
      (tab.type === LayoutType.Simple
        ? areaLibrary[tab.areaType]?.icon
        : undefined) ?? ('icon' in tab ? (tab as PaneChild).icon : 'model')
    return (
      <button
        key={tab.id}
        type="button"
        {...docking?.grip(tab.id)}
        data-pane-tab-id={tab.id}
        data-pane-collapsed-tab={tucked || undefined}
        aria-expanded={isOpen}
        aria-label={
          tucked
            ? `Expand ${tab.label}`
            : onRail
              ? `Restore ${tab.label}`
              : undefined
        }
        title={
          minimized || tucked
            ? `Expand ${tab.label}`
            : isOpen
              ? `Collapse ${tab.label}`
              : `Show ${tab.label}`
        }
        onClick={() => activateTab(tab.id)}
        className={`m-0 inline-flex min-w-0 shrink-0 touch-none cursor-grab items-center rounded-sm border-0 text-xs ${labeledRow ? '!px-1 !py-0' : '!p-0'} ${onRail && showName && !labeledRow ? 'max-w-48' : ''} ${tabColor}`}
      >
        <span
          className={`inline-flex size-7 shrink-0 items-center justify-center ${isCollapsedZookeeper && tucked ? 'rounded-sm bg-ml-green text-chalkboard-100' : ''}`}
        >
          <CustomIcon
            name={icon}
            className="block size-4 shrink-0"
            aria-hidden
          />
        </span>
        {showName && <span className="truncate pr-2">{tab.label}</span>}
        {tucked ? (
          <CustomIcon
            name="plus"
            className="mr-2 size-3 shrink-0"
            aria-hidden
          />
        ) : null}
      </button>
    )
  }

  return (
    <div
      ref={header}
      data-onboarding-id={`${pane.id}-pane-button`}
      data-pane-motion-id={minimized ? pane.id : undefined}
      data-pane-motion-kind={
        minimized ? (onRail ? 'rail' : 'title') : undefined
      }
      data-pane-dock-id={minimized ? pane.id : undefined}
      data-pane-dock-scope={minimized ? docking?.scope : undefined}
      data-pane-focused={isFocused || undefined}
      className={`flex min-w-0 shrink-0 items-center gap-1 ${labeledRow ? '' : 'px-1'} ${onRail ? '' : 'bg-2'}`}
    >
      {leadingTabs.length ? (
        <div className={adjacentTabsClass}>{leadingTabs.map(renderTab)}</div>
      ) : null}
      <div
        className={`flex min-w-0 items-center gap-1 border-b py-0.5 ${onRail && !labeledRow ? 'shrink-0' : 'flex-1'} ${isFocused ? 'border-primary' : 'border-transparent'}`}
      >
        <div
          data-pane-rail-slot={onRail ? pane.id : undefined}
          data-pane-rail-stack={outlinedTabs || undefined}
          className={
            onRail
              ? `flex gap-1 ${railSlotLayout} ${outlinedTabs ? `rounded-sm outline outline-1 outline-color-4 ${labeledRow ? '-outline-offset-1' : ''}` : ''}`
              : 'flex min-w-0 flex-1 items-center gap-1 overflow-auto'
          }
        >
          {paneTabsToShow.map(renderTab)}
        </div>
        {!minimized && headerHosts ? (
          <div className="flex shrink-0 items-center gap-1">
            <AreaSlot id={pane.id} hosts={headerHosts} />
          </div>
        ) : null}
        {!onRail ? (
          <button
            type="button"
            title={toggleLabel}
            aria-label={toggleLabel}
            aria-expanded={!minimized}
            className="m-0 inline-flex size-7 shrink-0 items-center justify-center rounded-sm border-0 !p-0 hover:bg-3"
            onClick={() => activateTab(pane.id)}
          >
            <CustomIcon
              name={minimized ? 'plus' : 'horizontalDash'}
              className="block size-4 shrink-0"
              aria-hidden
            />
          </button>
        ) : null}
      </div>
      {trailingTabs.length ? (
        <div className={adjacentTabsClass}>{trailingTabs.map(renderTab)}</div>
      ) : null}
      {hideDockedPane ? (
        <ContextMenu
          menuTargetElement={header}
          callback={selectContextTab}
          items={
            addAction
              ? [
                  <ContextMenuItem
                    key="back"
                    icon="arrowLeft"
                    onClick={(event) => {
                      event.stopPropagation()
                      setAddAction(undefined)
                    }}
                  >
                    Back
                  </ContextMenuItem>,
                  <ContextMenuDivider key="choose-divider" />,
                  ...paneChoices.map((choice) => (
                    <ContextMenuItem
                      key={choice.id}
                      icon={choice.icon}
                      disabled={
                        choice.alreadyOpen || choice.id === contextTabId.current
                      }
                      onClick={() =>
                        addDockedPane?.(
                          choice.id,
                          contextTabId.current,
                          addAction.dock
                        )
                      }
                    >
                      {choice.label}
                    </ContextMenuItem>
                  )),
                ]
              : [
                  ...paneAddActions.map((action) => (
                    <ContextMenuItem
                      key={action.dock}
                      icon={action.icon}
                      disabled={paneChoices.length === 0}
                      onClick={(event) => {
                        event.stopPropagation()
                        setAddAction(action)
                      }}
                    >
                      {action.label}
                    </ContextMenuItem>
                  )),
                  <ContextMenuDivider key="close-divider" />,
                  <ContextMenuItem
                    key="close"
                    icon="close"
                    onClick={() =>
                      hideDockedPane(contextTabId.current, 'close')
                    }
                  >
                    Close Pane
                  </ContextMenuItem>,
                  <ContextMenuItem
                    key="close-split"
                    icon="close"
                    onClick={() =>
                      hideDockedPane(contextTabId.current, 'close-split')
                    }
                  >
                    Close All Panes in Split
                  </ContextMenuItem>,
                ]
          }
        />
      ) : null}
    </div>
  )
}

/**
 * A Pane layout is a wrapper around a Split layout that
 * includes a toolbar that can allow a user to set how many
 * active splits there are in the internal Split layout.
 *
 * The toolbar can be on any side of the layout container,
 * the split direction can be set independently of toolbar side.
 *
 * The toolbar can specify an array of "actions" that appear after
 * the pane UI buttons and invoke fire-and-forget actions.
 */
function PaneLayout({
  layout,
  spansWorkspaceWidth,
}: {
  layout: PaneLayoutType
  spansWorkspaceWidth: boolean
}) {
  const {
    togglePane,
    areaLibrary,
    docking,
    paneHeaders,
    enableContextMenus,
    replaceLayoutNode,
  } = useLayoutState()
  const paneBarRef = useRef<HTMLUListElement>(null)
  const barBorderWidthProp = `border${orientationToReactCss(sideToOrientation(layout.side))}Width`
  const shouldHide = (pane: PaneChild) => isHiddenPane(pane, areaLibrary)
  const activePanes = layout.activeIndices
    .map((itemIndex) => ({
      activeIndex: itemIndex,
      item: layout.children[itemIndex],
    }))
    .filter(({ item }) => item !== undefined && !shouldHide(item))
  const drawerPane =
    !paneHeaders && docking && layout.id === DefaultLayoutToolbarID.Right
      ? areaLibrary[AreaType.Zookeeper]
      : undefined
  const [onlyPane] = layout.children
  const RightToolbar =
    !paneHeaders &&
    layout.side === 'inline-end' &&
    layout.children.length === 1 &&
    !layout.actions?.length &&
    onlyPane?.type === LayoutType.Simple &&
    !shouldHide(onlyPane)
      ? areaLibrary[onlyPane.areaType]?.RightToolbar
      : undefined
  const DockedProjectDrawer = !RightToolbar
    ? drawerPane?.RightToolbar
    : undefined

  const onToggleItem = (checked: boolean, targetNodeId: string) => {
    togglePane({
      targetNodeId,
      shouldExpand: checked,
    })
  }
  const paneButtons = layout.children.map((pane, childIndex) =>
    shouldHide(pane) ? null : (
      <PaneButton
        key={`pane-${pane.id}`}
        pane={pane}
        childIndex={childIndex}
        parentActiveIndices={layout.activeIndices}
        side={layout.side}
        onChange={(checked) => onToggleItem(checked, pane.id)}
      />
    )
  )

  // Remove any hidden-but-active panes from the layout on mount.
  // The File explorer is hidden in the browser but is a part of the default layout.
  // We clear it here (as opposed to earlier in the life cycle at layout parsing)
  // so that we can better ensure we have any dependencies required by `hide()`.
  useEffect(() => {
    if (activePanes.length !== layout.activeIndices.length) {
      const newNode = structuredClone(layout)
      newNode.activeIndices = activePanes.map(({ activeIndex }) => activeIndex)
      replaceLayoutNode({ targetNodeId: layout.id, newNode })
    }
  }, [activePanes, layout, replaceLayoutNode])

  const renderedTabGroups = new Set<string[]>()
  const toolbarItems = paneButtons.map((button, index) => {
    if (!button) return null
    const group = layout.tabGroups?.find((ids) =>
      ids.includes(layout.children[index].id)
    )
    if (!group) return button
    if (renderedTabGroups.has(group)) return null
    renderedTabGroups.add(group)
    return (
      <li
        key={group[0]}
        aria-label="Stacked panes"
        className={`flex list-none rounded-sm border b-4 ${sideToTailwindTabDirection(layout.side)}`}
      >
        {paneButtons.filter((_, index) =>
          group.includes(layout.children[index].id)
        )}
      </li>
    )
  })

  const renderToolbar = () => {
    if (RightToolbar) return <RightToolbar paneToggle={paneButtons[0]} />
    return (
      <ul
        ref={paneBarRef}
        className={`flex border-solid b-4 ${sideToTailwindTabDirection(layout.side)}`}
        style={{ [barBorderWidthProp]: '1px' }}
        data-pane-toolbar
      >
        {toolbarItems}
        {layout.children.length && layout.actions?.length ? (
          <hr
            className={`bg-3 border-none ${sideToSplitDirection(layout.side) === 'vertical' ? 'w-[1px] h-full' : 'h-[1px] w-full'}`}
          />
        ) : null}
        {layout.actions?.map((action) => (
          <ActionButton key={action.id} action={action} side={layout.side} />
        ))}
        {enableContextMenus ? (
          <PaneLayoutContextMenu
            layout={layout}
            menuTargetElement={paneBarRef}
          />
        ) : null}
      </ul>
    )
  }

  if (paneHeaders) {
    const slots = orderedPaneSlots(layout, areaLibrary)
    const direction = orientationToDirection(layout.splitOrientation)
    return (
      <div data-pane-dock-group className="flex min-h-0 min-w-0 flex-1">
        {activePanes.length ? (
          <SplitLayoutContents
            direction={direction}
            layout={{
              ...layout,
              children: slots.map(({ item }) => item),
              sizes: slots.map(({ sizeIndex }) =>
                sizeIndex === undefined ? 0 : layout.sizes[sizeIndex]
              ),
            }}
            paneHeaderGroup={layout}
            paneSizeIndices={slots.map(({ sizeIndex }) => sizeIndex)}
            spansWorkspaceWidth={spansWorkspaceWidth}
            onClose={(id) => onToggleItem(false, id)}
          />
        ) : slots.length ? (
          <div
            className={`flex min-h-0 min-w-0 flex-1 overflow-auto ${direction === 'vertical' ? 'flex-col' : 'items-start'}`}
          >
            {slots.map(({ item }) => (
              <DockPaneHeader
                key={item.id}
                pane={item}
                group={layout}
                minimized
              />
            ))}
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <div
      data-pane-dock-group
      className={`min-w-0 flex-1 flex ${sideToTailwindLayoutDirection(layout.side)}`}
    >
      {renderToolbar()}
      {DockedProjectDrawer ? <DockedProjectDrawer paneToggle={null} /> : null}
      {activePanes.length === 0 ? (
        <></>
      ) : (
        <SplitLayoutContents
          direction={
            orientationToDirection(layout.splitOrientation) ||
            getOppositionDirection(sideToSplitDirection(layout.side))
          }
          layout={{
            ...layout,
            children: activePanes.map(({ item }) => item),
          }}
          onClose={(id) => onToggleItem(false, id)}
        />
      )}
    </div>
  )
}

/**
 * Our custom styling atop of the react-resizable-panels headless component
 */
function ResizeHandle({
  direction,
  id,
  disabled,
  hidden,
  onDragging,
}: {
  direction: Direction
  id: string
  disabled: boolean
  hidden?: boolean
  layout: Layout
  currentIndex: number
  onDragging: (isDragging: boolean) => void
}) {
  return (
    <PanelResizeHandle
      disabled={disabled}
      style={hidden ? { display: 'none' } : undefined}
      className={`relative group/handle ${direction === 'vertical' ? 'h-[1px]' : 'w-[1px]'} ${disabled ? 'bg-default' : ''}`}
      id={id}
      onDragging={onDragging}
    >
      <div
        className={`hidden group-data-[resize-handle-state=hover]/handle:grid place-content-center z-10 py-1 absolute top-1/2 -translate-y-1/2 left-1/2 -translate-x-1/2 rounded-sm bg-3 border b-5 ${direction === 'horizontal' ? '' : 'rotate-90'}`}
      >
        <CustomIcon className="w-4 h-4 -mx-0.5 rotate-90" name="sixDots" />
      </div>
    </PanelResizeHandle>
  )
}

function PaneButton({
  pane,
  parentActiveIndices,
  side,
  childIndex,
  onChange,
}: {
  pane: PaneChild
  parentActiveIndices: number[]
  side: Side
  childIndex: number
  onChange: (checked: boolean) => void
}) {
  const platform = usePlatform()
  const { areaLibrary, docking } = useLayoutState()
  const buttonBorderWidthProp = `border${sideToReactCss(getOppositeSide(side))}Width`
  const isActiveIndex = parentActiveIndices.indexOf(childIndex) >= 0
  const resolvedAreaType =
    pane.type === LayoutType.Simple ? areaLibrary[pane.areaType] : undefined
  const icon = resolvedAreaType?.icon ?? pane.icon
  useHotkeys(
    resolvedAreaType?.shortcut || '',
    () => {
      onChange(!isActiveIndex)
    },
    {
      scopes: ['modeling'],
      enabled: !!resolvedAreaType?.shortcut,
    }
  )
  return (
    <div
      id={`${pane.id}-button-holder`}
      className="relative"
      data-onboarding-id={`${pane.id}-pane-button`}
      key={`${pane.id}-button-holder`}
    >
      <Switch
        id={pane.id}
        checked={parentActiveIndices.includes(childIndex)}
        aria-pressed={parentActiveIndices.includes(childIndex)}
        aria-details={`tooltip-${pane.id}`}
        onChange={(checked) => onChange(checked)}
        {...docking?.grip(pane.id)}
        className={`ui-checked:border-primary dark:ui-checked:border-primary hover:b-3 border-transparent dark:border-transparent p-2 m-0 rounded-none border-0 hover:bg-2 ${docking ? 'touch-none' : ''} ${resolvedAreaType?.cssClassOverrides?.button || ''}`}
        style={{ [buttonBorderWidthProp]: '2px' }}
        data-testid={`${pane.id}-pane-button`}
      >
        <CustomIcon
          name={icon}
          className={`w-5 h-5 ${icon === 'loading' ? 'animate-spin' : ''}`}
          aria-hidden
        />
        <span className="sr-only">{pane.label}</span>
      </Switch>
      <Tooltip
        id={`tooltip-${pane.id}`}
        position={logicalSideToTooltipPosition(getOppositeSide(side))}
        contentClassName="text-xs max-w-none flex items-center gap-4"
        hoverOnly
      >
        <span className="flex-1">{pane.label}</span>
        {resolvedAreaType?.shortcut ? (
          <kbd className="hotkey text-xs capitalize">
            {hotkeyDisplay(resolvedAreaType.shortcut, platform)}
          </kbd>
        ) : null}
      </Tooltip>
      <NotificationBadge pane={pane} />
    </div>
  )
}

function NotificationBadge({ pane }: { pane: PaneChild }) {
  const { areaLibrary } = useLayoutState()
  const paneIsSimpleArea = pane.type === LayoutType.Simple
  const resolvedAreaType = paneIsSimpleArea
    ? areaLibrary[pane.areaType]
    : undefined
  const notifications = resolvedAreaType?.useNotifications?.()
  const { value, onClick, title } = notifications || {
    value: undefined,
    onClick: () => {},
    title: undefined,
  }

  return value ? (
    <p
      id={`${pane.id}-badge`}
      className={
        'absolute m-0 p-0 top-0 right-0 min-w-3 h-3 flex items-center justify-center text-[10px] font-semibold text-white bg-primary hue-rotate-90 rounded-bl border border-chalkboard-10 dark:border-chalkboard-80 z-50 hover:cursor-pointer hover:scale-[2]'
      }
      onClick={onClick}
      title={
        title
          ? title
          : `Click to view ${value} notification${Number(value) > 1 ? 's' : ''}`
      }
    >
      <span className="sr-only">&nbsp;has&nbsp;</span>
      {typeof value === 'number' || typeof value === 'string' ? (
        <span>{value}</span>
      ) : (
        <span className="sr-only">a</span>
      )}
      {typeof value === 'number' && (
        <span className="sr-only">
          &nbsp;notification{Number(value) > 1 ? 's' : ''}
        </span>
      )}
    </p>
  ) : null
}

function ActionButton({ action, side }: { action: Action; side: Side }) {
  const { actionLibrary } = useLayoutState()
  const resolvedAction =
    actionLibrary[action.actionType] ?? missingActionDefinition
  const resolvedActionState =
    resolvedAction === missingActionDefinition ? 'missing' : 'active'

  return (
    <ResolvedActionButton
      key={`${action.actionType}-${resolvedActionState}`}
      action={action}
      side={side}
      resolvedAction={resolvedAction}
    />
  )
}

function ResolvedActionButton({
  action,
  side,
  resolvedAction,
}: {
  action: Action
  side: Side
  resolvedAction: ActionTypeDefinition
}) {
  useSignals()
  const platform = usePlatform()
  const disabledReason = resolvedAction.useDisabled?.()
  const hidden = resolvedAction.useHidden?.()
  const label = resolvedAction.label ?? action.label
  const shortcutLabel = hotkeyDisplay(
    resolvedAction.shortcutKeystrokes ?? resolvedAction.shortcut,
    platform
  )
  useHotkeys(resolvedAction.shortcut || '', () => resolvedAction.execute(), {
    scopes: ['modeling'],
    enabled: !!resolvedAction.shortcut?.length,
  })

  return (
    !hidden && (
      <div
        id={`${action.id}-button-holder`}
        className="relative"
        data-onboarding-id={`${action.id}-pane-button`}
        key={`${action.id}-button-holder`}
      >
        <button
          key={action.id}
          type="button"
          aria-details={`tooltip-${action.id}`}
          className="hover:b-3 border-transparent p-2 m-0 rounded-none border-0 hover:bg-2 focus-visible:outline"
          disabled={disabledReason !== undefined}
          onClick={() => resolvedAction.execute()}
          data-testid={`${action.id}-pane-button`}
        >
          <CustomIcon
            name={resolvedAction.icon ?? action.icon}
            className="w-5 h-5"
            aria-hidden
          />
          <span className="sr-only">{label}</span>
        </button>
        <Tooltip
          id={`tooltip-${action.id}`}
          position={logicalSideToTooltipPosition(getOppositeSide(side))}
          contentClassName={`text-xs max-w-none flex flex-col gap-2 ${
            side === 'inline-start'
              ? 'text-left'
              : side === 'inline-end'
                ? 'text-right'
                : ''
          }`}
          hoverOnly
        >
          <div className="flex items-center gap-4">
            <span className="flex-1">{label}</span>
            {shortcutLabel ? (
              <kbd className="hotkey text-xs capitalize">{shortcutLabel}</kbd>
            ) : null}
          </div>
          {disabledReason !== undefined && (
            <span className="text-3">{disabledReason}</span>
          )}
        </Tooltip>
      </div>
    )
  )
}

/**
 * A context menu that lets the user set the toolbar side and
 * split direction of a Pane type layout.
 */
function PaneLayoutContextMenu({
  layout,
  ...props
}: Omit<ContextMenuProps, 'items'> & { layout: Layout }) {
  const { replaceLayoutNode } = useLayoutState()
  if (layout.type !== LayoutType.Panes) {
    return <></>
  }
  return (
    <ContextMenu
      {...props}
      items={[
        <ContextMenuItem
          key="set-left"
          icon={layout.side === 'inline-start' ? 'checkmark' : 'arrowLeft'}
          onClick={() =>
            replaceLayoutNode({
              targetNodeId: layout.id,
              newNode: { ...layout, side: 'inline-start' },
            })
          }
        >
          Set to left side
        </ContextMenuItem>,
        <ContextMenuItem
          key="set-right"
          icon={layout.side === 'inline-end' ? 'checkmark' : 'arrowRight'}
          onClick={() =>
            replaceLayoutNode({
              targetNodeId: layout.id,
              newNode: { ...layout, side: 'inline-end' },
            })
          }
        >
          Set to right side
        </ContextMenuItem>,
        <ContextMenuItem
          key="set-top"
          icon={layout.side === 'block-start' ? 'checkmark' : 'arrowUp'}
          onClick={() =>
            replaceLayoutNode({
              targetNodeId: layout.id,
              newNode: { ...layout, side: 'block-start' },
            })
          }
        >
          Set to top side
        </ContextMenuItem>,
        <ContextMenuItem
          key="set-bottom"
          icon={layout.side === 'block-end' ? 'checkmark' : 'arrowDown'}
          onClick={() =>
            replaceLayoutNode({
              targetNodeId: layout.id,
              newNode: { ...layout, side: 'block-end' },
            })
          }
        >
          Set to bottom side
        </ContextMenuItem>,
        <ContextMenuDivider key="pane-menu-divider" />,
        <ContextMenuItem
          key="orient-inline"
          icon={
            layout.splitOrientation === 'inline' ? 'checkmark' : 'horizontal'
          }
          onClick={() =>
            replaceLayoutNode({
              targetNodeId: layout.id,
              newNode: { ...layout, splitOrientation: 'inline' },
            })
          }
        >
          Horizontal splits
        </ContextMenuItem>,
        <ContextMenuItem
          key="orient-block"
          icon={layout.splitOrientation === 'block' ? 'checkmark' : 'vertical'}
          onClick={() =>
            replaceLayoutNode({
              targetNodeId: layout.id,
              newNode: { ...layout, splitOrientation: 'block' },
            })
          }
        >
          Vertical splits
        </ContextMenuItem>,
      ]}
    />
  )
}
