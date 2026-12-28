import { Switch } from '@headlessui/react'
import { useSignals } from '@preact/signals-react/runtime'
import {
  ContextMenu,
  ContextMenuDivider,
  ContextMenuItem,
  type ContextMenuProps,
} from '@src/components/ContextMenu'
import { CustomIcon } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'
import usePlatform from '@src/hooks/usePlatform'
import type { ArtifactGraph } from '@src/lang/wasm'
import { hotkeyDisplay } from '@src/lib/hotkeys'
import { LayoutType } from '@src/lib/layout/types'
import type { layoutPaneToolbarsFacet } from '@src/lib/layout/registry/contract'
import type { OutputOf } from 'plankton'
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
  SplitLayout as SplitLayoutType,
  PaneOpenBehavior,
} from '@src/lib/layout/types'
import {
  defaultLayout,
  findAndReplaceLayoutChildNode,
  findAndUpdateSplitSizes,
  getOppositeSide,
  getOppositionDirection,
  isCollapsedPaneLayout,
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
  memo,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import isEqual from 'react-fast-compare'
import { useHotkeys } from 'react-hotkeys-hook'
import type { ImperativePanelGroupHandle } from 'react-resizable-panels'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'

type WithoutRootLayout<T> = Omit<T, 'rootLayout'>
interface LayoutState {
  paneShortcuts?: ReadonlyMap<string, readonly string[]>
  areaLibrary: AreaLibrary
  actionLibrary: ActionLibrary
  paneToolbars: OutputOf<typeof layoutPaneToolbarsFacet>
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
const noPaneToolbars: LayoutState['paneToolbars'] = new Map()

const LayoutStateContext = createContext<LayoutState>({
  areaLibrary: nullAreaLibrary,
  actionLibrary: nullActionLibrary,
  paneToolbars: noPaneToolbars,
  updateSplitSizes: () => {},
  replaceLayoutNode: () => {},
  togglePane: () => {},
  /** Kind of a feature flag, remove in future */
  enableContextMenus: false,
})

export const useLayoutState = () => useContext(LayoutStateContext)

interface LayoutRootNodeProps {
  paneShortcuts?: LayoutState['paneShortcuts']
  areaLibrary?: LayoutState['areaLibrary']
  actionLibrary?: LayoutState['actionLibrary']
  paneToolbars?: LayoutState['paneToolbars']
  layout: Layout
  getLayout: () => Layout | undefined
  setLayout: (layout: Layout) => void
  // Values that affect the layout (pane buttons, menus, etc).
  paneOpenBehavior?: PaneOpenBehavior
  showDebugPanel: SettingsType['debug']['showPanel']['current']
  notifications: boolean[]
  artifactGraph: ArtifactGraph
  layoutName?: string
  /** Kind of a feature flag, remove in future */
  enableContextMenus?: boolean
}

export const LayoutRootNode = memo(
  function LayoutRootNode({
    areaLibrary,
    actionLibrary,
    paneShortcuts,
    paneToolbars = noPaneToolbars,
    layout,
    getLayout,
    setLayout,
    showDebugPanel,
    paneOpenBehavior = 'multiple',
    enableContextMenus = false,
  }: LayoutRootNodeProps) {
    const getLayoutWithFallback = () => getLayout() || defaultLayout

    function updateSplitSizes(props: WithoutRootLayout<IUpdateNodeSizes>) {
      const rootLayout = getLayoutWithFallback()
      setLayout(
        findAndUpdateSplitSizes({
          rootLayout: structuredClone(rootLayout),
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
      const rootLayout = getLayoutWithFallback()
      setLayout(
        togglePaneLayoutNode({
          rootLayout: structuredClone(rootLayout),
          paneOpenBehavior,
          ...props,
        })
      )
    }

    const providerValue = useMemo(
      () => ({
        paneShortcuts,
        areaLibrary: areaLibrary || nullAreaLibrary,
        actionLibrary: actionLibrary || nullActionLibrary,
        paneToolbars,
        updateSplitSizes,
        replaceLayoutNode,
        togglePane,
        enableContextMenus,
        // More API here if needed within nested layout components
        // The other properties are all callbacks which are set once.
      }),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [
        enableContextMenus,
        areaLibrary,
        actionLibrary,
        paneToolbars,
        paneShortcuts,
        togglePane,
        showDebugPanel,
        paneOpenBehavior,
      ]
    )

    return (
      <LayoutStateContext.Provider value={providerValue}>
        <LayoutNode layout={layout} />
      </LayoutStateContext.Provider>
    )
  },
  (oldProps, newProps) =>
    isEqual(oldProps.layout, newProps.layout) &&
    oldProps.paneShortcuts === newProps.paneShortcuts &&
    oldProps.areaLibrary === newProps.areaLibrary &&
    oldProps.actionLibrary === newProps.actionLibrary &&
    oldProps.paneToolbars === newProps.paneToolbars &&
    oldProps.enableContextMenus === newProps.enableContextMenus &&
    oldProps.paneOpenBehavior === newProps.paneOpenBehavior &&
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
}: { layout: Layout } & Partial<Closeable>) {
  const { areaLibrary } = useLayoutState()
  switch (layout.type) {
    case LayoutType.Splits:
      return (
        <SplitLayout
          layout={layout}
          key={`node-${layout.id}`}
          onClose={onClose}
        />
      )
    case LayoutType.Panes:
      return <PaneLayout layout={layout} key={`node-${layout.id}`} />
    case LayoutType.Simple:
    default: {
      const { Component, ...props } =
        areaLibrary[layout.areaType] ?? missingAreaDefinition
      return <Component areaConfig={props} layout={layout} onClose={onClose} />
    }
  }
}

/**
 * Need to see if we should just roll our own resizable component?
 */
function SplitLayout({
  layout,
  onClose,
}: {
  layout: SplitLayoutType
  onClose?: (id: string) => void
}) {
  return (
    <SplitLayoutContents
      direction={orientationToDirection(layout.orientation)}
      layout={layout}
      onClose={onClose}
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
}: {
  direction: Direction
  layout: Layout
  onClose?: (id: string) => void
}) {
  const ref = useRef<ImperativePanelGroupHandle>(null)
  const [newSizes, setNewSizes] = useState<number[]>([])
  const { updateSplitSizes } = useLayoutState()
  const hasValidChildren = 'children' in layout && isArray(layout.children)
  const hasValidSizes =
    'sizes' in layout &&
    isArray(layout.sizes) &&
    layout.sizes.every(Number.isFinite)
  const sizes = hasValidSizes ? layout.sizes : undefined

  // We don't want to fully rerender the layout and all its children on resize of split panes,
  // so we only rerender when IDs shift (look at the `key` on the Fragment below)
  // and instead we watch for changes here and imperatively resize this Split layout
  // via react-resizable-panels' imperative ref API.
  useEffect(() => {
    const currentLayout = ref.current?.getLayout()
    if (!currentLayout || !hasValidSizes || !sizes) {
      return
    }

    if (sizes.length === currentLayout.length) {
      ref.current?.setLayout(sizes)
    } else {
      console.error(
        `Attempted to set Split layout sizes imperatively to a mismatched array of sizes. ID: ${layout.id}, real sizes: ${currentLayout}, attempted: ${sizes}`
      )
    }
  }, [sizes, hasValidSizes, layout.id])

  if (!hasValidChildren || !hasValidSizes) {
    return <></>
  }

  function onHandleDrag(isDragging: boolean) {
    if (!isDragging) {
      updateSplitSizes({ targetNodeId: layout.id, newSizes })
    }
  }

  return (
    layout.children.length && (
      <PanelGroup
        id={layout.id}
        direction={direction}
        className="bg-3"
        onLayout={setNewSizes}
        ref={ref}
      >
        {layout.children.map((a, i, arr) => {
          const disableResize = !shouldEnableResizeHandle(a, i, arr)
          const disableFlex = shouldDisableFlex(a, layout)
          const isCollapsed = isCollapsedPaneLayout(a)
          const size = isCollapsed ? undefined : layout.sizes[i]
          return (
            <Fragment key={a.id}>
              <Panel
                id={a.id}
                key={a.id}
                order={i}
                defaultSize={size}
                className={`flex bg-default ${disableFlex ? '!flex-none !overflow-visible' : ''}`}
                minSize={2}
              >
                <LayoutNode
                  layout={a}
                  onClose={(idOverride?: unknown) => {
                    onClose?.(
                      typeof idOverride === 'string' ? idOverride : a.id
                    )
                  }}
                />
              </Panel>
              <ResizeHandle
                direction={direction}
                id={`handle-${a.id}`}
                disabled={disableResize}
                layout={layout}
                currentIndex={i}
                onDragging={onHandleDrag}
              />
            </Fragment>
          )
        })}
      </PanelGroup>
    )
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
function PaneLayout({ layout }: { layout: PaneLayoutType }) {
  const {
    togglePane,
    areaLibrary,
    paneToolbars,
    enableContextMenus,
    replaceLayoutNode,
  } = useLayoutState()
  const paneBarRef = useRef<HTMLUListElement>(null)
  const barBorderWidthProp = `border${orientationToReactCss(sideToOrientation(layout.side))}Width`
  const shouldHide = (l: PaneChild) => {
    if (l.type !== LayoutType.Simple) {
      return false
    }
    const areaType = areaLibrary[l.areaType]
    return areaType === undefined || areaType.hide()
  }
  const activePanes = layout.activeIndices
    .map((itemIndex) => ({
      activeIndex: itemIndex,
      item: layout.children[itemIndex],
    }))
    .filter(({ item }) => item !== undefined && !shouldHide(item))
  const { controlBar } = layout
  const Toolbar =
    controlBar.type === 'contributed'
      ? paneToolbars.get(controlBar.id)
      : undefined
  const actions = controlBar.type === 'standard' ? controlBar.actions : []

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

  const renderToolbar = () => {
    if (Toolbar) return <Toolbar>{paneButtons}</Toolbar>
    return (
      <ul
        ref={paneBarRef}
        className={`flex border-solid b-4 ${sideToTailwindTabDirection(layout.side)}`}
        style={{ [barBorderWidthProp]: '1px' }}
        data-pane-toolbar
      >
        {paneButtons}
        {layout.children.length && actions.length ? (
          <hr
            className={`bg-3 border-none ${sideToSplitDirection(layout.side) === 'vertical' ? 'w-[1px] h-full' : 'h-[1px] w-full'}`}
          />
        ) : null}
        {actions.map((action) => (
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

  return (
    <div
      className={`min-w-0 flex-1 flex ${sideToTailwindLayoutDirection(layout.side)}`}
    >
      {renderToolbar()}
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
  onDragging,
}: {
  direction: Direction
  id: string
  disabled: boolean
  layout: Layout
  currentIndex: number
  onDragging: (isDragging: boolean) => void
}) {
  return (
    <PanelResizeHandle
      disabled={disabled}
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
  const { areaLibrary, paneShortcuts } = useLayoutState()
  const buttonBorderWidthProp = `border${sideToReactCss(getOppositeSide(side))}Width`
  const isActiveIndex = parentActiveIndices.indexOf(childIndex) >= 0
  const resolvedAreaType =
    pane.type === LayoutType.Simple ? areaLibrary[pane.areaType] : undefined
  const shortcut = paneShortcuts?.get(pane.id) ?? resolvedAreaType?.shortcut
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
        className={`ui-checked:border-primary dark:ui-checked:border-primary hover:b-3 border-transparent dark:border-transparent p-2 m-0 rounded-none border-0 hover:bg-2 ${resolvedAreaType?.cssClassOverrides?.button || ''}`}
        style={{ [buttonBorderWidthProp]: '2px' }}
        data-testid={`${pane.id}-pane-button`}
      >
        <CustomIcon
          name={icon}
          // zds-performance-exception: activity-indicator -- Animate only a loading pane icon while its owner is busy; pane mounting and completed content remain immediate.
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
        {shortcut ? (
          <kbd className="hotkey text-xs capitalize">
            {hotkeyDisplay(shortcut, platform)}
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
