import { useSignals } from '@preact/signals-react/runtime'
import type { Registry } from 'plankton'
import {
  Fragment,
  Suspense,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from 'react'
import {
  Panel,
  PanelGroup,
  PanelResizeHandle,
  type ImperativePanelGroupHandle,
} from 'react-resizable-panels'
import { CustomIcon } from '@src/components/CustomIcon'
import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import { EditorArea } from '@src/lib/editors/EditorArea'
import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
  workspaceTabsService,
  type AreaContext,
  type AreaContribution,
  type PaneControl,
} from '@src/lib/workspaces/registry/contract'
import { resolveWorkspace } from '@src/lib/workspaces/matching'
import type { Layout } from '@src/lib/workspaces/layout'
import { PATHS } from '@src/lib/routePaths'
import { Link, type Location } from 'react-router-dom'
import { workspaceTabId } from '@src/lib/workspaces/tabs'

type Host = {
  context: AreaContext
  areas: readonly AreaContribution[]
  controls?: readonly PaneControl[]
  command?: (
    command: PaneControl['command']
  ) => { execute: () => void; disabled?: string } | undefined
  toggle?: (id: string) => void
  resize?: (id: string, sizes: number[]) => void
  debug?: boolean
}
type Leaf = Extract<Layout, { kind: 'area' }>
function Area({
  host,
  layout,
  onClose,
}: {
  host: Host
  layout: Leaf
  onClose?: () => void
}) {
  const { context } = host
  const area = host.areas.find(
    (item) => item.id === layout.areaId && item.scope === layout.scope
  )
  if (!area) return <p className="p-2">{layout.label} is unavailable</p>
  if (area.scope === 'global')
    return (
      <area.Component
        browser={context.scope === 'global' ? context.browser : null}
      />
    )
  if (context.scope === 'global') return null
  if (area.scope === 'project')
    return (
      <area.Component
        layout={layout}
        onClose={onClose}
        opening={context.opening}
        Files={context.Files}
        active={context.active}
      />
    )
  if (!context.active) return null
  const content = (
    <EditorArea
      editors={context.editors}
      instance={context.active}
      areaId={area.id}
      primary={!onClose}
    />
  )
  return onClose ? (
    <LayoutPanel
      id={layout.id + '-pane'}
      title={layout.label}
      className="border-none"
    >
      <LayoutPanelHeader
        id={layout.id}
        title={layout.label}
        icon={layout.icon}
        onClose={onClose}
      />
      {content}
    </LayoutPanel>
  ) : (
    content
  )
}
type Panes = Extract<Layout, { kind: 'panes' }>
function Rail({ host, node }: { host: Host; node: Panes }) {
  return (
    <div className="flex flex-col gap-1 p-1 bg-2 overflow-y-auto">
      {node.children
        .filter((child) => child.areaId !== 'kcl.debug' || host.debug)
        .map((child) => (
          <button
            key={child.id}
            type="button"
            role="switch"
            aria-checked={node.open.includes(child.id)}
            aria-label={child.label}
            title={child.label}
            onClick={() => host.toggle?.(child.id)}
            className="rounded p-1.5 hover:bg-3 aria-checked:bg-4"
          >
            <CustomIcon name={child.icon} className="w-5 h-5" />
          </button>
        ))}
      <div className="flex-1" />
      {host.controls
        ?.filter((control) => control.pane === node.id)
        .map((control) => {
          const action = host.command?.(control.command)
          return (
            action && (
              <button
                type="button"
                key={control.command}
                onClick={action.execute}
                disabled={!!action.disabled}
                title={action.disabled || control.label}
                aria-label={control.label}
                className="rounded p-1.5 hover:bg-3 disabled:opacity-40"
              >
                <CustomIcon name={control.icon} className="w-5 h-5" />
              </button>
            )
          )
        })}
    </div>
  )
}
function Tree({
  node,
  host,
  onClose,
}: {
  node: Layout
  host: Host
  onClose?: () => void
}) {
  const group = useRef<ImperativePanelGroupHandle>(null)
  if (node.kind === 'area')
    return (
      <Suspense fallback={null}>
        <Area host={host} layout={node} onClose={onClose} />
      </Suspense>
    )
  const horizontal = node.kind === 'split' && node.direction === 'horizontal'
  const rails = (node.kind === 'split' ? node.children : []).filter(
    (item): item is Panes => item.kind === 'panes'
  )
  const children =
    node.kind === 'panes'
      ? node.open.flatMap((id) => node.children.filter((c) => c.id === id))
      : node.children
  const visible = children.filter(
    (child) => child.kind !== 'panes' || child.open.length
  )
  const total = visible.reduce(
    (sum, child) => sum + node.sizes[children.indexOf(child)],
    0
  )
  const resize = () => {
    const sizes = group.current?.getLayout()
    if (!sizes || sizes.length !== visible.length) return
    host.resize?.(
      node.id,
      children.map((child, i) =>
        visible.includes(child)
          ? (sizes[visible.indexOf(child)] * total) / 100
          : node.sizes[i]
      )
    )
  }
  const rail = (side: Panes['side']) =>
    rails
      .filter((r) => r.side === side)
      .map((r) => <Rail key={r.id} node={r} host={host} />)
  return (
    <div className="flex h-full w-full min-w-0 min-h-0">
      {rail('left')}
      <PanelGroup
        ref={group}
        direction={horizontal ? 'horizontal' : 'vertical'}
        className="min-h-0 min-w-0 flex-1"
      >
        {visible.map((child, i) => (
          <Fragment key={child.id}>
            {i > 0 && (
              <PanelResizeHandle
                onDragging={(dragging) => {
                  if (!dragging) resize()
                }}
                onKeyUp={resize}
                className={
                  horizontal
                    ? 'w-1 bg-3 hover:bg-primary'
                    : 'h-1 bg-3 hover:bg-primary'
                }
              />
            )}
            <Panel
              id={child.id}
              order={i}
              minSize={5}
              defaultSize={
                total
                  ? (100 * node.sizes[children.indexOf(child)]) / total
                  : 100 / visible.length
              }
            >
              <Tree
                node={child}
                host={host}
                onClose={
                  node.kind === 'panes'
                    ? () => host.toggle?.(child.id)
                    : undefined
                }
              />
            </Panel>
          </Fragment>
        ))}
      </PanelGroup>
      {rail('right')}
    </div>
  )
}
export function WorkspaceHost({ layout, ...host }: Host & { layout: Layout }) {
  return <Tree node={layout} host={host} />
}
export function HomeWorkspace({
  registry,
  location,
  children,
}: {
  registry: Registry
  location: Location
  children: ReactNode
}) {
  useSignals()
  const tabs = registry.optional(workspaceTabsService)
  const workspace = resolveWorkspace(
    registry.observe(workspaceDefinitionsFacet).value,
    { tab: { scope: 'global' } }
  )
  const empty = location.state?.emptyWorkspace === true
  const href = location.pathname + location.search
  const id = workspaceTabId(location.state, location.key)
  useLayoutEffect(() => {
    if (!tabs) return
    if (empty) return tabs.visitEmpty()
    if (
      !(
        location.pathname === PATHS.HOME ||
        location.pathname.startsWith(PATHS.LIBRARY + '/')
      )
    )
      return
    tabs.visitHome(href, id, location.key)
  }, [tabs, empty, href, id, location.pathname, location.key])
  if (!tabs || !workspace) return <>{children}</>
  if (empty)
    return (
      <main className="grid flex-1 place-items-center">
        <Link
          replace
          to={PATHS.HOME}
          className="rounded px-3 py-2 text-sm hover:bg-3"
        >
          Open Home
        </Link>
      </main>
    )
  return (
    <WorkspaceHost
      context={{ scope: 'global', browser: children }}
      areas={registry.observe(workspaceAreasFacet).value}
      layout={workspace.layout}
    />
  )
}
