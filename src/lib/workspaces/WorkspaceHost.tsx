import {
  AreaPortal,
  AreaSlot,
  createAreaPlacement,
} from '@src/lib/workspaces/AreaPlacement'
import {
  planPresentations,
  type PresentationOwners,
} from '@src/lib/workspaces/presentations'
import { areaChoices } from '@src/lib/workspaces/matching'
import { useSignals } from '@preact/signals-react/runtime'
import { Fragment, Suspense, useLayoutEffect, useRef, useState } from 'react'
import {
  Panel,
  PanelGroup,
  PanelResizeHandle,
  type ImperativePanelGroupHandle,
} from 'react-resizable-panels'
import { CustomIcon } from '@src/components/CustomIcon'
import { SearchablePicker } from '@src/lib/searchablePicker/SearchablePicker'
import { AreaMenuTarget } from '@src/lib/workspaces/AreaMenu'
import type {
  EditorsService,
  EditorAreaGroup,
} from '@src/lib/editors/registry/contract'
import { reportRejection } from '@src/lib/trap'
import { EditorArea } from '@src/lib/editors/EditorArea'
import {
  type AreaContext,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'
import {
  leaves,
  updateLayout,
  type LayoutLeaf,
  type Layout,
} from '@src/lib/workspaces/layout'

type Host = {
  context: AreaContext
  areas: readonly AreaContribution[]
  update: (layout: Layout) => void
}

type TreeHost = Omit<Host, 'update'> & {
  change: (id: string, change: (node: Layout) => Layout) => void
  disabled: Set<string>
  placement: ReturnType<typeof createAreaPlacement>
  primary?: string
  commandOwners: Set<string>
  duplicates: Set<string>
}

function AreaContent({
  area,
  host,
  layout,
}: {
  area: AreaContribution
  host: TreeHost
  layout: LayoutLeaf
}) {
  useSignals()
  const { context } = host
  if (area.scope === 'global')
    return (
      <area.Component>
        {context.scope === 'global' ? context.content?.get(area.id) : undefined}
      </area.Component>
    )
  if (context.scope === 'global') return null
  if (area.scope === 'project')
    return (
      <area.Component
        opening={context.opening}
        openFile={context.openFile}
        active={context.active}
      />
    )
  if (!context.active) return null
  const workspaceRole = host.commandOwners.has(layout.id)
    ? 'primary'
    : 'additional'
  return host.duplicates.has(layout.id) ? (
    <AdditionalSurface
      editors={context.editors}
      instance={context.active}
      workspaceRole={workspaceRole}
      areaId={area.id}
    />
  ) : (
    <EditorArea
      editors={context.editors}
      instance={context.active}
      workspaceRole={workspaceRole}
      areaId={area.id}
      presentationLifetime={context.sceneLifetime ?? context.opening.signal}
      primary={host.primary === layout.id}
    />
  )
}

/** A second Code or Modeling surface cannot mount the first surface's DOM or scene. */
function AdditionalSurface({
  editors,
  instance,
  workspaceRole,
  areaId,
}: {
  editors: EditorsService
  instance: EditorAreaGroup
  workspaceRole: 'primary' | 'additional'
  areaId: string
}) {
  const [surface, setSurface] = useState<EditorAreaGroup | Error>()
  useLayoutEffect(() => {
    const group = editors.createAreaGroup(instance.editor, areaId)
    setSurface(group)
    return () => {
      if (!(group instanceof Error)) {
        const failure = editors.closeAreaGroup(group.id)
        if (failure) reportRejection(failure)
      }
    }
  }, [editors, instance, areaId])
  useLayoutEffect(() => {
    if (
      workspaceRole === 'primary' &&
      surface &&
      !(surface instanceof Error) &&
      surface.editor === instance.editor
    )
      return editors.attachAreaTarget(instance, areaId, surface)
  }, [editors, instance, surface, areaId, workspaceRole])
  if (surface instanceof Error) return <p role="alert">{surface.message}</p>
  return surface && surface.editor === instance.editor ? (
    <EditorArea
      workspaceRole={workspaceRole}
      instance={surface}
      editors={editors}
      areaId={areaId}
    />
  ) : null
}

function AreaHeader({
  host,
  layout,
  menu,
}: {
  host: TreeHost
  layout: LayoutLeaf
  menu?: (target: HTMLDivElement | null) => void
}) {
  const options = host.areas
  const label =
    options.find((a) => a.id === layout.areaId)?.label ?? layout.areaId
  const action = `${layout.collapsed ? 'Expand' : 'Collapse'} ${label}`
  return (
    <header className="flex shrink-0 items-center gap-1 border-b b-4 bg-2 p-1">
      <SearchablePicker
        label="Area type"
        buttonLabel="Show area types"
        value={layout.areaId}
        options={options}
        fallbackLabel={label}
        placement="area"
        onChange={(areaId) => {
          const selected = options.find((a) => a.id === areaId)
          if (selected)
            host.change(layout.id, () => ({
              ...layout,
              areaId,
              scope: selected.scope,
            }))
        }}
      />
      <div ref={menu} className="ml-auto flex shrink-0 items-center" />
      <button
        type="button"
        title={action}
        aria-label={action}
        aria-expanded={!layout.collapsed}
        className="m-0 grid h-7 w-7 shrink-0 place-items-center rounded border-0 bg-transparent p-0 text-2 hover:bg-3 hover:text-default focus-visible:outline focus-visible:outline-primary"
        onClick={() =>
          host.change(layout.id, () => ({
            ...layout,
            collapsed: !layout.collapsed,
          }))
        }
      >
        <CustomIcon
          name={layout.collapsed ? 'caretDown' : 'caretUp'}
          aria-hidden
          className="h-4 w-4"
        />
      </button>
    </header>
  )
}

function Area({ host, layout }: { host: TreeHost; layout: LayoutLeaf }) {
  const [target, setTarget] = useState<HTMLDivElement | null>(null)
  const area = host.areas.find(
    (a) => a.id === layout.areaId && a.scope === layout.scope
  )
  const label = area?.label ?? layout.areaId
  return (
    <section
      aria-label={label}
      className="flex h-full w-full min-h-0 min-w-0 flex-col bg-default"
    >
      <AreaHeader host={host} layout={layout} menu={setTarget} />
      <div
        className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        style={{ containerType: 'size', containerName: 'area' }}
      >
        <AreaMenuTarget.Provider value={target}>
          <Suspense fallback={null}>
            {area ? (
              <AreaContent
                key={area.id}
                host={host}
                layout={layout}
                area={area}
              />
            ) : (
              <p className="p-2">{label} is unavailable</p>
            )}
          </Suspense>
        </AreaMenuTarget.Provider>
      </div>
    </section>
  )
}

type Split = Extract<Layout, { kind: 'split' }>
function Rail({
  host,
  items,
  vertical,
}: {
  host: TreeHost
  items: LayoutLeaf[]
  vertical: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [writingMode, setWritingMode] =
    useState<React.CSSProperties['writingMode']>('horizontal-tb')
  useLayoutEffect(() => {
    const parent = ref.current?.parentElement
    if (!parent) return
    const mode = getComputedStyle(parent).writingMode
    if (
      mode === 'vertical-rl' ||
      mode === 'vertical-lr' ||
      mode === 'sideways-lr' ||
      mode === 'sideways-rl'
    )
      setWritingMode(mode)
  }, [])
  const labels = vertical === /^(vertical|sideways)/.test(writingMode ?? '')
  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label="Collapsed areas"
      aria-orientation={vertical ? 'vertical' : 'horizontal'}
      className={`flex shrink-0 gap-1 bg-2 p-1 [writing-mode:horizontal-tb] ${vertical ? 'w-9 flex-col overflow-y-auto' : 'h-9 overflow-x-auto'}`}
    >
      {items.map((item) => {
        const area = host.areas.find(
          (a) => a.id === item.areaId && a.scope === item.scope
        )
        const label = area?.label ?? item.areaId
        return (
          <button
            key={item.id}
            type="button"
            aria-label={`Expand ${label}`}
            aria-expanded="false"
            title={label}
            onClick={() =>
              host.change(item.id, () => ({ ...item, collapsed: false }))
            }
            style={{ writingMode }}
            className="m-0 flex min-h-7 min-w-7 shrink-0 items-center justify-center gap-1 rounded border-0 bg-transparent p-0 text-2 hover:bg-3 hover:text-default focus-visible:outline focus-visible:outline-primary"
          >
            <CustomIcon
              name={area?.icon ?? 'layout'}
              aria-hidden
              className="h-5 w-5"
            />
            {labels && (
              <>
                <span>{label}</span>
                <CustomIcon name="caretDown" aria-hidden className="h-4 w-4" />
              </>
            )}
          </button>
        )
      })}
    </div>
  )
}

function present(node: Layout, host: TreeHost) {
  return leaves(node).filter((a) => !host.disabled.has(a.areaId))
}
function Tree({ node, host }: { node: Layout; host: TreeHost }) {
  if (node.kind === 'area')
    return node.collapsed ? (
      <Rail items={[node]} vertical={false} host={host} />
    ) : (
      <AreaSlot id={node.id} placement={host.placement} />
    )
  const items = present(node, host)
  if (items.every((a) => a.collapsed))
    return (
      <Rail
        items={items}
        vertical={node.direction === 'vertical'}
        host={host}
      />
    )
  return <ExpandedSplit node={node} host={host} />
}

function ExpandedSplit({ node, host }: { node: Split; host: TreeHost }) {
  const group = useRef<ImperativePanelGroupHandle>(null)
  const horizontal = node.direction === 'horizontal'
  const children = node.children
    .map((child, index) => ({ child, index, items: present(child, host) }))
    .filter((c) => c.items.length)
  const visible = children.filter((c) => c.items.some((a) => !a.collapsed))
  const total = visible.reduce((sum, c) => sum + node.sizes[c.index], 0)
  const percent = (i: number) =>
    total ? (100 * node.sizes[i]) / total : 100 / visible.length
  const resize = () => {
    const sizes = group.current?.getLayout()
    if (!sizes || sizes.length !== visible.length) return
    const weights = [...node.sizes]
    visible.forEach(({ index }, i) => {
      weights[index] = (sizes[i] * (total || 100)) / 100
    })
    host.change(node.id, () => ({ ...node, sizes: weights }))
  }
  return (
    <PanelGroup
      ref={group}
      direction={node.direction}
      className="min-h-0 min-w-0 flex-1"
    >
      {children.map((c) => {
        const { child, index, items } = c
        const position = visible.indexOf(c)
        if (position < 0 && child.kind === 'area' && !horizontal)
          return <AreaHeader key={child.id} host={host} layout={child} />
        if (position < 0)
          return (
            <Rail
              key={child.id}
              host={host}
              items={items}
              vertical={
                child.kind === 'split'
                  ? child.direction === 'vertical'
                  : horizontal
              }
            />
          )
        return (
          <Fragment key={child.id}>
            {position > 0 && (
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
              className="flex min-h-0 min-w-0 flex-col"
              id={child.id}
              order={index}
              minSize={5}
              defaultSize={percent(index)}
            >
              <Tree node={child} host={host} />
            </Panel>
          </Fragment>
        )
      })}
    </PanelGroup>
  )
}

export function WorkspaceHost({
  layout,
  context,
  areas,
  update,
}: Host & { layout: Layout }) {
  useSignals()
  const available =
    context.scope !== 'global' && context.active
      ? context.editors.areaState(context.active).value.available
      : []
  const { choices, disabled } = areaChoices(areas, context.scope, available)
  if (leaves(layout).every((a) => disabled.has(a.areaId))) disabled.clear()
  const items = leaves(layout).filter((a) => !disabled.has(a.areaId))
  const [placement] = useState(createAreaPlacement)
  const owners = useRef<PresentationOwners>(new Map())
  const { nextOwners, primary, commandOwners, duplicates } = planPresentations(
    items,
    available,
    owners.current
  )
  useLayoutEffect(() => {
    owners.current = nextOwners
  })
  const host: TreeHost = {
    context,
    areas: choices,
    disabled,
    placement,
    primary,
    commandOwners,
    duplicates,
    change: (id, change) => update(updateLayout(layout, id, change)),
  }
  return (
    <>
      <Tree node={layout} host={host} />
      {items
        .filter((item) => !item.collapsed || !duplicates.has(item.id))
        .map((item) => (
          <AreaPortal
            key={item.id}
            id={item.id}
            placement={placement}
            visible={!item.collapsed}
          >
            <Area host={host} layout={item} />
          </AreaPortal>
        ))}
    </>
  )
}
