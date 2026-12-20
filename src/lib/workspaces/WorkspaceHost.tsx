import type { WorkspaceSelection } from '@src/lib/workspaces/tabs'
import {
  planPresentations,
  type PresentationOwners,
} from '@src/lib/workspaces/presentations'
import { useAreaReveal } from '@src/lib/workspaces/useAreaReveal'
import { useReducedMotion } from '@src/lib/settings/ReduceMotionContext'
import { linked, placeStatus, statusKey } from '@src/lib/workspaces/status'
import {
  companionsFor,
  type Companion,
} from '@src/lib/workspaces/registry/companions'
import { ArrangeBar } from '@src/lib/workspaces/ArrangeBar'
import { Divider } from '@src/lib/workspaces/Divider'
import {
  emptyId,
  placeInSpace,
  gutter,
  grid,
  areaRadius,
} from '@src/lib/workspaces/geometry'
import { Grid, useLayoutDrag } from '@src/lib/workspaces/dragLayout'
import {
  AreaSlot,
  AreaPortal,
  createAreaPlacement,
} from '@src/lib/workspaces/AreaPlacement'
import {
  AreaControls,
  type AreaMenuHandle,
  MoveHandle,
  Targets,
  type Editing,
} from '@src/lib/workspaces/AreaControls'
import { changeType, moveArea } from '@src/lib/workspaces/layoutEdits'
import type { Arrangement } from '@src/lib/workspaces/layout'
import styles from './AreaHeader.module.css'
import { flushSync } from 'react-dom'
import { useSignals } from '@preact/signals-react/runtime'
import {
  Fragment,
  Suspense,
  useLayoutEffect,
  useRef,
  useState,
  type UIEvent,
  type CSSProperties,
} from 'react'
import {
  Panel,
  PanelGroup,
  type ImperativePanelGroupHandle,
} from 'react-resizable-panels'
import Tooltip from '@src/components/Tooltip'
import { CustomIcon } from '@src/components/CustomIcon'
import {
  areaPickerGroups,
  showInAreaPicker,
} from '@src/lib/workspaces/areaPickerGroups'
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
  areaVisibility,
  leaves,
  updateLayout,
  type LayoutLeaf,
  type Layout,
} from '@src/lib/workspaces/layout'
import { areaChoices } from '@src/lib/workspaces/matching'
import { tabAreaView } from '@src/lib/workspaces/tabArea'

import type { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import type { HeadlessSource } from '@src/lib/workspaces/pinProject'
type Tabs = ReturnType<typeof createWorkspaceTabs>
type TabSource = ReturnType<Tabs['areaSources']>[number]
type Source = TabSource | HeadlessSource

function hasWorkspaceBinding(context: AreaContext, area: AreaContribution) {
  if (area.scope === 'global') return true
  if (context.scope === 'global') return false
  return (
    area.scope === 'project' ||
    Boolean(
      context.active &&
        context.editors
          .areaState(context.active)
          .value.available.some((item) => item.id === area.id)
    )
  )
}

function compatible(source: Source, layout: LayoutLeaf) {
  if (layout.scope === 'project') return true
  return (
    layout.scope === 'file' &&
    source.active &&
    source.editors
      ?.areaState(source.active)
      .value.available.some((a) => a.id === layout.areaId)
  )
}
type Host = {
  tabs?: Tabs
  selection?: WorkspaceSelection
  revealHeaders?: boolean
  context: AreaContext
  areas: readonly AreaContribution[]
  update: (layout: Layout) => void
  companions?: readonly Companion[]
  arrangement?: Arrangement
}

type TreeHost = Omit<Host, 'update'> & {
  change: (id: string, change: (node: Layout) => Layout) => void
  toggle: (item: LayoutLeaf) => void
  primary?: string
  sources: TabSource[]
  pinned: (layout: LayoutLeaf) => Source | undefined
  bind: (
    layout: LayoutLeaf,
    binding: LayoutLeaf['binding'],
    source?: TabSource
  ) => void
  commandOwners: Set<string>
  duplicates: Set<string>
  edit: Editing
  disabled: Set<string>
  placement: ReturnType<typeof createAreaPlacement>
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
      <area.Component
        config={layout.config}
        placement={
          host.arrangement && { id: layout.id, arrangement: host.arrangement }
        }
      />
    )
  const source = host.pinned(layout)
  if (source) {
    if (area.scope === 'project')
      return (
        <area.Component
          config={layout.config}
          pinned
          opening={source.opening}
          openFile={source.openFile}
          active={source.active}
          sceneLifetime={source.opening.signal}
        />
      )
    if (source.active && source.editors && compatible(source, layout)) {
      // A headless presentation has no tab surface of its own.
      if ('primaryPlacement' in source && source.primaryPlacement === layout.id)
        return (
          <EditorArea
            config={layout.config}
            editors={source.editors}
            instance={source.active}
            workspaceRole="additional"
            areaId={area.id}
          />
        )
      return (
        <AdditionalSurface
          config={layout.config}
          editors={source.editors}
          instance={source.active}
          workspaceRole="additional"
          areaId={area.id}
        />
      )
    }
  }
  if (
    source ||
    layout.binding === 'tab' ||
    context.scope === 'global' ||
    !hasWorkspaceBinding(context, area)
  ) {
    return area.Unbound ? (
      <area.Unbound />
    ) : (
      <p className="m-auto p-4 text-center text-sm text-2">
        {area.scope === 'file'
          ? 'No compatible file is bound.'
          : 'No project is bound.'}
      </p>
    )
  }
  if (area.scope === 'project')
    return (
      <area.Component
        config={layout.config}
        sceneLifetime={context.sceneLifetime}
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
      config={layout.config}
      editors={context.editors}
      instance={context.active}
      workspaceRole={workspaceRole}
      areaId={area.id}
    />
  ) : (
    <EditorArea
      config={layout.config}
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
  config,
  editors,
  instance,
  workspaceRole,
  areaId,
}: {
  config?: LayoutLeaf['config']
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
      config={config}
      workspaceRole={workspaceRole}
      instance={surface}
      editors={editors}
      areaId={areaId}
    />
  ) : null
}

function AreaIndicator({
  host,
  layout,
}: {
  host: TreeHost
  layout: LayoutLeaf
}) {
  if (
    layout.scope !== 'file' ||
    host.context.scope === 'global' ||
    host.duplicates.has(layout.id)
  )
    return null
  const instance = host.context.active
  const area = host.areas.find((a) => a.id === layout.areaId)
  if (!instance || area?.scope !== 'file' || !area.Indicator) return null
  return (
    <area.Indicator
      instance={instance}
      reveal={() => {
        if (layout.collapsed)
          host.change(layout.id, () => ({ ...layout, collapsed: false }))
      }}
    />
  )
}

function AreaToggleIcon({ collapsed }: { collapsed: boolean }) {
  return (
    <svg
      aria-hidden
      width="16"
      height="16"
      viewBox="0 0 16 16"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    >
      <path d="M3.75 8h8.5" />
      {collapsed && <path d="M8 3.75v8.5" />}
    </svg>
  )
}

function CollapsedBadge({ area }: { area?: AreaContribution }) {
  useSignals()
  const count = area?.scope === 'global' ? area.badge?.value : undefined
  return count ? (
    <span className="absolute right-0 top-0 min-w-3 rounded-full bg-primary px-0.5 text-[10px] font-semibold leading-3 text-white">
      {count}
    </span>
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
  const controls = useRef<AreaMenuHandle>(null)
  const header = useRef<HTMLElement>(null)
  // Area-contributed controls are portals. Their React events bypass the header.
  useLayoutEffect(() => {
    const node = header.current
    if (!node) return
    function context(event: MouseEvent) {
      event.preventDefault()
      event.stopPropagation()
      controls.current?.openAt(event.clientX, event.clientY)
    }
    function key(event: KeyboardEvent) {
      if (
        event.key !== 'ContextMenu' &&
        !(event.shiftKey && event.key === 'F10')
      )
        return
      event.preventDefault()
      event.stopPropagation()
      const box = header.current?.getBoundingClientRect()
      if (box) controls.current?.openAt(box.left + 4, box.bottom + 4)
    }
    node.addEventListener('contextmenu', context)
    node.addEventListener('keydown', key)
    return () => {
      node.removeEventListener('contextmenu', context)
      node.removeEventListener('keydown', key)
    }
  }, [])
  const options = host.areas.filter(showInAreaPicker)
  const area = host.areas.find((a) => a.id === layout.areaId)
  function pinSources(candidate: AreaContribution) {
    if (candidate.scope === 'global' || !candidate.pinnable) return []
    return host.sources.filter((source) =>
      compatible(source, {
        ...layout,
        scope: candidate.scope,
        areaId: candidate.id,
      })
    )
  }
  const pins = (area ? pinSources(area) : []).map((source) => ({
    id: 'source:' + source.id,
    label: source.label,
    source,
  }))
  const canBind =
    host.arrangement && area && area.scope !== 'global' && area.pinnable
  const actions = canBind
    ? [
        { id: 'binding:workspace', label: 'Follow workspace' },
        { id: 'binding:selection', label: 'Follow project selection' },
        { id: 'binding:tab', label: 'Pin to tab' },
        ...pins,
      ]
    : []
  const current =
    pins.find((pin) => pin.source === host.pinned(layout))?.id ??
    'binding:' + (layout.binding ?? 'workspace')
  const label = area?.label ?? layout.areaId
  const action = `${layout.collapsed ? 'Expand' : 'Collapse'} ${label}`
  return (
    <header
      ref={header}
      data-rail-id={layout.collapsed ? layout.id : undefined}
      className={`flex h-9 shrink-0 items-center gap-1 px-1.5 py-1 ${layout.collapsed ? styles.tile + ' bg-default' : ''}`}
    >
      {host.edit.arranging && (
        <MoveHandle edit={host.edit} item={layout} label={label} />
      )}
      <SearchablePicker
        label="Area type"
        buttonLabel="Show area types"
        value={layout.areaId}
        options={options}
        footer={
          actions.length
            ? {
                label: `${label} source`,
                icon: 'pin',
                options: actions,
                current,
              }
            : undefined
        }
        fallbackLabel={label}
        placement="area"
        groupOptions={areaPickerGroups}
        onChange={(areaId) => {
          if (
            areaId === 'binding:workspace' ||
            areaId === 'binding:selection'
          ) {
            host.bind(
              layout,
              areaId === 'binding:workspace' ? 'workspace' : 'selection'
            )
            return
          }
          const pin = pins.find((item) => item.id === areaId)
          if (pin || areaId === 'binding:tab') {
            const source =
              pin?.source ?? (pins.length === 1 ? pins[0].source : undefined)
            host.bind(layout, 'tab', source)
            if (!source && pins.length) return 'continue'
            return
          }
          const selected = options.find((a) => a.id === areaId)
          if (!selected || areaId === layout.areaId) return
          const next: LayoutLeaf = {
            ...layout,
            areaId,
            scope: selected.scope,
            binding: undefined,
          }
          const sources = hasWorkspaceBinding(host.context, selected)
            ? []
            : pinSources(selected)
          host.bind(
            next,
            sources.length ? 'tab' : undefined,
            sources.length === 1 ? sources[0] : undefined
          )
          if (sources.length > 1) return 'continue'
        }}
      />
      <div ref={menu} className="ml-auto flex shrink-0 items-center" />
      {!host.pinned(layout) && <AreaIndicator host={host} layout={layout} />}
      <AreaControls
        ref={controls}
        edit={host.edit}
        item={layout}
        areas={host.areas.filter(showInAreaPicker)}
        label={label}
      />
      <button
        type="button"
        data-testid={
          layout.areaId === 'editors.code'
            ? 'code-pane-button'
            : `area-toggle-${layout.areaId}`
        }
        aria-pressed={
          layout.areaId === 'editors.code' ? !layout.collapsed : undefined
        }
        data-area-instance={layout.id}
        title={action}
        aria-label={action}
        data-collapse=""
        aria-expanded={!layout.collapsed}
        className="relative m-0 grid h-7 w-7 shrink-0 place-items-center rounded border-0 bg-transparent p-0 text-2 hover:bg-3 hover:text-default focus-visible:outline focus-visible:outline-primary"
        onClick={() => host.toggle(layout)}
      >
        <AreaToggleIcon collapsed={!!layout.collapsed} />
        {layout.collapsed && <CollapsedBadge area={area} />}
      </button>
    </header>
  )
}

const scrollbarFades = new WeakMap<HTMLElement, Animation>()

function revealScrollbar({ currentTarget, target }: UIEvent<HTMLElement>) {
  if (!(target instanceof HTMLElement) || !currentTarget.contains(target))
    return
  const fade = scrollbarFades.get(target)
  if (fade?.playState === 'running') {
    fade.currentTime = 0
    return
  }
  const reduced =
    !!target.closest('[data-reduce-motion]') ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const animation = target.animate(
    [
      { scrollbarColor: 'oklch(var(--_foreground-3)) transparent' },
      { scrollbarColor: 'transparent transparent' },
    ],
    {
      delay: 650,
      duration: reduced ? 0 : 300,
      fill: 'backwards',
      easing: 'ease-out',
    }
  )
  scrollbarFades.set(target, animation)
}

function Area({ host, layout }: { host: TreeHost; layout: LayoutLeaf }) {
  const pinned = host.pinned(layout)
  const [target, setTarget] = useState<HTMLDivElement | null>(null)
  const area = host.areas.find(
    (a) => a.id === layout.areaId && a.scope === layout.scope
  )
  if (layout.areaId === emptyId)
    return (
      <section
        aria-label="Empty Area"
        className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center"
      >
        {host.edit.source ? (
          <button
            type="button"
            className="absolute inset-0 border border-dashed border-primary bg-primary/10"
            onClick={() => host.edit.drop(layout.id, 'swap')}
          >
            Place here
          </button>
        ) : (
          host.edit.arranging && (
            <div className="max-w-full overflow-auto">
              <AreaControls
                item={layout}
                edit={host.edit}
                areas={host.areas.filter(showInAreaPicker)}
                label="Empty Area"
              />
            </div>
          )
        )}
      </section>
    )
  const label = area?.label ?? layout.areaId
  return (
    <section
      data-testid={`area-${layout.areaId}`}
      data-area-instance={layout.id}
      aria-label={label}
      tabIndex={-1}
      data-area-id={layout.id}
      data-area-type={layout.areaId}
      onScrollCapture={revealScrollbar}
      className={`${styles.area} ${styles.tile} bg-default ${host.edit.reveal && !host.edit.arranging ? styles.reveal : ''}`}
    >
      <AreaHeader host={host} layout={layout} menu={setTarget} />
      {pinned && (
        <div className="flex h-6 shrink-0 items-center gap-1.5 bg-primary/10 pl-2 pr-1 text-xs dark:bg-primary/20">
          <CustomIcon
            name="pin"
            className="h-4 w-4 shrink-0 text-primary dark:text-inherit"
            aria-hidden
          />
          <span className="truncate" title={pinned.label}>
            <span className="sr-only">Pinned to </span>
            {pinned.label}
          </span>
          <button
            type="button"
            className="relative m-0 ml-auto grid h-5 w-5 shrink-0 place-items-center rounded border-0 bg-transparent p-0 text-inherit hover:bg-primary/20 focus-visible:outline focus-visible:outline-primary"
            aria-label={'Unpin ' + label}
            onClick={() => host.bind(layout, 'workspace')}
          >
            <CustomIcon name="close" className="h-4 w-4" aria-hidden />
            <Tooltip position="left">Unpin</Tooltip>
          </button>
        </div>
      )}
      {host.edit.arranging && !host.edit.source && (
        <button
          type="button"
          title="Drag to leave space"
          aria-label={'Inset ' + label}
          className="absolute bottom-0 right-0 z-30 m-0 grid h-5 w-5 touch-none cursor-nwse-resize place-items-center rounded-tl-md border-0 bg-2 p-0 text-2 hover:bg-primary hover:text-white focus-visible:bg-primary focus-visible:text-white"
          onPointerDown={(e) => host.edit.start(e, layout, true)}
          onClick={() =>
            host.edit.update(
              updateLayout(host.edit.root, layout.id, () =>
                placeInSpace(
                  layout,
                  { x: 0, y: 0, width: 400, height: 400 },
                  { x: 0, y: 0, width: 300, height: 300 }
                )
              )
            )
          }
        >
          <svg width="14" height="14" aria-hidden>
            <path
              d="M3 12 12 3 M8 12 12 8"
              stroke="currentColor"
              strokeWidth="1.5"
            />
          </svg>
        </button>
      )}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {host.edit.source && host.edit.source !== layout.id && (
          <Targets edit={host.edit} item={layout} label={label} />
        )}
        <AreaMenuTarget.Provider value={target}>
          <Suspense fallback={null}>
            {area ? (
              <AreaContent
                key={JSON.stringify([area.id, pinned?.id])}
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
    const parent = ref.current?.closest(
      '[data-workspace-canvas]'
    )?.parentElement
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
      className={`${styles.tile} flex shrink-0 bg-default p-1 [writing-mode:horizontal-tb] ${vertical ? 'w-9 flex-col gap-1 overflow-y-auto' : 'h-9 gap-4 overflow-x-auto'}`}
    >
      {items.map((item) => {
        const area = host.areas.find(
          (a) => a.id === item.areaId && a.scope === item.scope
        )
        const label = area?.label ?? item.areaId
        return (
          <div
            key={item.id}
            className={
              vertical
                ? 'flex shrink-0 flex-col items-center'
                : 'flex shrink-0 items-center'
            }
          >
            <button
              data-testid={
                item.areaId === 'editors.code'
                  ? 'code-pane-button'
                  : `area-toggle-${item.areaId}`
              }
              aria-pressed={item.areaId === 'editors.code' ? false : undefined}
              data-area-instance={item.id}
              data-rail-id={item.id}
              onPointerDown={(e) => {
                if (host.edit.arranging) host.edit.start(e, item)
              }}
              style={{
                writingMode,
                touchAction: host.edit.arranging ? 'none' : undefined,
              }}
              type="button"
              aria-label={`Expand ${label}`}
              aria-expanded="false"
              title={label}
              onClick={() =>
                host.edit.source
                  ? host.edit.drop(item.id, 'swap')
                  : host.toggle(item)
              }
              className="relative m-0 flex min-h-7 min-w-7 shrink-0 items-center justify-center gap-1 rounded border-0 bg-transparent p-0 text-2 hover:bg-3 hover:text-default focus-visible:outline focus-visible:outline-primary"
            >
              <CustomIcon
                name={area?.icon ?? 'layout'}
                aria-hidden
                className="h-5 w-5"
              />
              <CollapsedBadge area={area} />
              {labels && <span>{label}</span>}
            </button>
            <AreaIndicator host={host} layout={item} />
          </div>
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
  const minimums = visible.map(({ child }) =>
    child.kind === 'area' && child.areaId === emptyId ? 0 : 5
  )
  const ratios = visible.map(({ index }) => percent(index))
  useLayoutEffect(() => {
    const panel = group.current
    if (!panel) return
    const live = panel.getLayout()
    if (
      live.length === ratios.length &&
      ratios.some((size, i) => Math.abs(size - live[i]) > 0.01)
    )
      panel.setLayout(ratios)
  }, [ratios])
  const resize = (sizes: number[]) => {
    if (!sizes || sizes.length !== visible.length) return
    const weights = [...node.sizes]
    visible.forEach(({ index }, i) => {
      weights[index] = (sizes[i] * (total || 100)) / 100
    })
    const consumed = new Set(
      visible
        .filter((_, i) => minimums[i] === 0 && sizes[i] < 0.001)
        .map(({ index }) => index)
    )
    host.change(node.id, () => {
      if (!consumed.size) return { ...node, sizes: weights }
      const children = node.children.filter((_, i) => !consumed.has(i))
      return children.length === 1
        ? children[0]
        : {
            ...node,
            children,
            sizes: weights.filter((_, i) => !consumed.has(i)),
          }
    })
  }
  return (
    <PanelGroup
      key={JSON.stringify(visible.map(({ child }) => child.id))}
      ref={group}
      direction={node.direction}
      style={{ gap: gutter }}
      className={`${styles.surface} min-h-0 min-w-0 flex-1`}
    >
      {children.map((c) => {
        const { child, index, items } = c
        const position = visible.indexOf(c)
        // Only the automatic Home placement disappears. Keep the rail for
        // manual collapses and in Arrange so the user can always reveal it.
        if (
          position < 0 &&
          child.kind === 'area' &&
          child.autoCollapse &&
          host.arrangement?.definition.id === 'home.dashboard' &&
          !host.edit.arranging
        )
          return null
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
              <Divider
                group={group}
                index={position}
                minimums={minimums}
                model={host.edit.root}
                horizontal={horizontal}
                arranging={host.edit.arranging}
                track={host.edit.track}
                commit={resize}
              />
            )}
            <Panel
              className={`flex min-h-0 min-w-0 flex-col ${host.edit.arranging ? 'app-motion:transition-[flex-grow] app-motion:duration-[50ms] app-motion:ease-out' : ''}`}
              id={child.id}
              order={index}
              minSize={minimums[position]}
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

function toggleArea(
  surface: HTMLElement | null,
  item: LayoutLeaf,
  update: () => void
) {
  if (
    !surface ||
    !('startViewTransition' in surface) ||
    surface.matches(':active-view-transition') ||
    surface.querySelector(':active-view-transition') ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
    return update()

  const id = CSS.escape(item.id)
  const target = () =>
    surface
      .querySelector(`[data-area-id="${id}"], [data-rail-id="${id}"]`)
      ?.closest<HTMLElement>('.' + styles.tile)

  const before = target()
  if (!before) return update()
  // A split disappears when its last expanded panel collapses.
  const group = before.closest<HTMLElement>(
    item.collapsed
      ? '[data-panel-group]'
      : '[data-panel-group]:has(> [data-layout-divider])'
  )
  const scope = (group ?? surface) as HTMLElement & {
    startViewTransition: Document['startViewTransition']
  }
  before.style.viewTransitionName = 'toggled'
  let after: HTMLElement | undefined | null
  const transition = scope.startViewTransition({
    types: [item.collapsed ? 'expand' : 'collapse'],
    update() {
      flushSync(update)
      before.style.viewTransitionName = ''
      after = target()
      if (after) after.style.viewTransitionName = 'toggled'
    },
  })
  void transition.finished.then(() => {
    if (after) after.style.viewTransitionName = ''
  })
}

export function WorkspaceHost({
  tabs,
  layout: savedLayout,
  context,
  areas,
  selection,
  update: saveLayout,
  revealHeaders,
  companions = [],
  arrangement,
}: Host & { layout: Layout }) {
  useSignals()
  const { layout, update } = tabAreaView(
    arrangement,
    areaVisibility(savedLayout, areas),
    saveLayout
  )
  const available =
    context.scope !== 'global' && context.active
      ? context.editors.areaState(context.active).value.available
      : []
  const [placement] = useState(createAreaPlacement)
  const reduceMotion = useReducedMotion()
  const [source, pick] = useState<string>()
  const arranging = arrangement?.arranging.value ?? false
  const { choices, disabled } = areaChoices(areas, context.scope, available)
  for (const { areaId, scope } of arrangement?.definition.optionalAreas ?? []) {
    if (!areas.some((a) => a.id === areaId && a.scope === scope))
      disabled.add(areaId)
  }
  if (leaves(layout).every((a) => disabled.has(a.areaId))) disabled.clear()
  const items = leaves(layout).filter((a) => !disabled.has(a.areaId))
  useAreaReveal(arrangement, choices, context, tabs)
  const sources = arrangement ? (tabs?.areaSources() ?? []) : []
  const pins = arrangement?.pins.value
  function pinned(layout: LayoutLeaf) {
    if (
      !choices.some(
        (a) => a.id === layout.areaId && a.scope !== 'global' && a.pinnable
      )
    )
      return
    if (layout.binding === 'selection')
      return arrangement?.projectSelection.value
    if (layout.binding !== 'tab') return
    const pin = pins?.get(layout.id)
    if (!pin || pin.areaId !== layout.areaId) return
    return sources.find(
      (s) => s.identity === pin.source && compatible(s, layout)
    )
  }
  const owners = useRef<PresentationOwners>(new Map())
  const { nextOwners, primary, commandOwners, duplicates } = planPresentations(
    items.filter((item) => !pinned(item)),
    available,
    owners.current
  )
  useLayoutEffect(() => {
    owners.current = nextOwners
  })
  useLayoutEffect(() => {
    if (!arranging) pick(undefined)
  }, [arranging])
  useLayoutEffect(() => {
    if (!source) return
    const cancel = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        pick(undefined)
      }
    }
    document.addEventListener('keydown', cancel)
    return () => document.removeEventListener('keydown', cancel)
  }, [source])
  const request = arrangement?.reveal.value
  useLayoutEffect(() => {
    if (!request || !arrangement) return
    const frame = requestAnimationFrame(() => {
      if (arrangement.reveal.peek() !== request) return
      placement.focus(request.placementId, reduceMotion)
      arrangement.reveal.value = undefined
    })
    return () => cancelAnimationFrame(frame)
  }, [request, arrangement, placement, reduceMotion])
  const drag = useLayoutDrag(layout, disabled, update)
  useLayoutEffect(() => {
    const surface = drag.surface.current
    if (surface)
      placement.animateChanges(
        surface,
        items,
        reduceMotion,
        selection,
        arrangement?.definition.id
      )
  })
  const edit: Editing = {
    reveal: revealHeaders ?? false,
    pins(item) {
      if (!arrangement) return []
      const status = arrangement.statusBar.value
      return companionsFor(companions, item).map((c) => {
        const pin = linked(item, c.id)
        const pinned = [...status.start, ...status.end].some(
          (p) => statusKey(p) === statusKey(pin)
        )
        return {
          label:
            (pinned ? 'Unpin from status bar' : 'Pin to status bar') +
            ' · ' +
            c.label,
          run: () =>
            arrangement.setStatus(
              placeStatus(status, pin, pinned ? undefined : { side: 'end' })
            ),
        }
      })
    },
    start: drag.start,
    track: drag.track,
    root: layout,
    update(next) {
      pick(undefined)
      update(next)
    },
    source,
    pick,
    arranging: arranging || !!source,
    drop(target, edge) {
      if (source) update(moveArea(layout, source, target, edge))
      pick(undefined)
    },
  }
  const host: TreeHost = {
    sources,
    pinned,
    bind(layout, binding, source) {
      const next = new Map(arrangement?.pins.peek())
      if (source?.identity)
        next.set(layout.id, { areaId: layout.areaId, source: source.identity })
      else next.delete(layout.id)
      if (arrangement) arrangement.pins.value = next
      edit.update(
        changeType(edit.root, layout.id, {
          areaId: layout.areaId,
          scope: layout.scope,
          binding,
        })
      )
    },
    context,
    arrangement,
    areas: choices,
    disabled,
    edit,
    placement,
    commandOwners,
    duplicates,
    primary,
    toggle: (item) =>
      toggleArea(reduceMotion ? null : drag.surface.current, item, () =>
        update(
          updateLayout(layout, item.id, () => ({
            ...item,
            autoCollapse: undefined,
            collapsed: !item.collapsed,
          }))
        )
      ),
    change: (id, change) => update(updateLayout(layout, id, change)),
  }
  return (
    <>
      <div
        data-workspace-canvas=""
        data-reduce-motion={reduceMotion || undefined}
        className={styles.canvas}
        style={
          {
            '--area-radius': areaRadius + 'px',
            '--gutter': gutter + 'px',
            '--step': grid + 'px',
          } as CSSProperties
        }
      >
        <div
          ref={drag.surface}
          data-layout-surface=""
          className={`${styles.surface} relative isolate flex min-h-0 min-w-0 flex-1 flex-col [container-type:size]`}
        >
          <Tree node={layout} host={host} />
          {edit.arranging && (
            <ArrangeBar
              current={arranging ? arrangement : undefined}
              edit={edit}
              areas={host.areas.filter(showInAreaPicker)}
              pointer={drag.pointer}
              startNew={drag.startNew}
            />
          )}
          {edit.arranging && (
            <Grid
              preview={drag.preview}
              labels={new Map(areas.map((a) => [a.id, a.label]))}
            />
          )}
        </div>
      </div>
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
