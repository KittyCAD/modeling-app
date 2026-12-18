import { legacyHome, libraryView } from '@src/lib/workspaces/presets'
import toast from 'react-hot-toast'
import { openLayout } from '@src/lib/workspaces/automation'
import { settingsService } from '@src/registry/contracts/settings'
import { useReducedMotion } from '@src/lib/settings/ReduceMotionContext'
import { linked, placeStatus, statusKey } from '@src/lib/workspaces/status'
import { companionsFor } from '@src/lib/workspaces/registry/companions'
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
import type { WorkspaceLibrary } from '@src/lib/workspaces/library'
import type { Arrangement } from '@src/lib/workspaces/layout'
import styles from './AreaHeader.module.css'
import { flushSync } from 'react-dom'
import { useSignals } from '@preact/signals-react/runtime'
import type { Registry } from 'plankton'
import {
  Fragment,
  Suspense,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type UIEvent,
  type CSSProperties,
} from 'react'
import {
  Panel,
  PanelGroup,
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
  workspaceDefinitionsFacet,
  workspaceTabsService,
  type AreaContext,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'
import {
  WorkspaceSelectionContext,
  workspaceSettingsHref,
} from '@src/lib/workspaces/WorkspacePicker'
import { routerService } from '@src/registry/contracts/router'
import {
  createArrangement,
  areaVisibility,
  leaves,
  updateLayout,
  type Workspace,
  type LayoutLeaf,
  type Layout,
} from '@src/lib/workspaces/layout'
import {
  areaChoices,
  matchesWorkspace,
  resolveWorkspace,
} from '@src/lib/workspaces/matching'
import { PATHS } from '@src/lib/routePaths'
import type { Location } from 'react-router-dom'
import { WorkspaceTabLink } from '@src/lib/workspaces/WorkspaceTabLink'
import { workspaceTabId } from '@src/lib/workspaces/tabs'

type Host = {
  context: AreaContext
  areas: readonly AreaContribution[]
  update: (layout: Layout) => void
  library?: WorkspaceLibrary
  revealHeaders?: boolean
  arrangement?: Arrangement
}

type TreeHost = Omit<Host, 'update'> & {
  change: (id: string, change: (node: Layout) => Layout) => void
  toggle: (item: LayoutLeaf) => void
  primary?: string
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
  const { context } = host
  if (area.scope === 'global')
    return (
      <area.Component
        {...(context.scope === 'global'
          ? context
          : { welcome: null, libraries: null })}
      />
    )
  if (context.scope === 'global') return null
  if (area.scope === 'project')
    return (
      <area.Component
        opening={context.opening}
        Files={context.Files}
        active={context.active}
      />
    )
  if (!context.active) return null
  if (host.duplicates.has(layout.id))
    return (
      <AdditionalSurface
        editors={context.editors}
        instance={context.active}
        active={!layout.collapsed}
        areaId={area.id}
      />
    )
  return (
    <EditorArea
      editors={context.editors}
      instance={context.active}
      areaId={area.id}
      primary={host.primary === layout.id}
      active={!layout.collapsed}
    />
  )
}

/** A second Code or Modeling surface cannot mount the first surface's DOM or scene. */
function AdditionalSurface({
  active,
  editors,
  instance,
  areaId,
}: {
  editors: EditorsService
  instance: EditorAreaGroup
  active: boolean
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
  if (surface instanceof Error) return <p role="alert">{surface.message}</p>
  return surface && surface.editor === instance.editor ? (
    <EditorArea
      active={active}
      instance={surface}
      editors={editors}
      areaId={areaId}
    />
  ) : null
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
  function openOptions(button: HTMLButtonElement) {
    const box = button.getBoundingClientRect()
    controls.current?.openAt(box.left, box.top)
  }
  const options = host.areas
  const area = options.find((a) => a.id === layout.areaId)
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
        fallbackLabel={label}
        placement="area"
        footer={
          <button
            type="button"
            aria-haspopup="menu"
            aria-keyshortcuts="Shift+F10"
            title="Area options (Shift+F10)"
            className="m-0 flex w-full items-center gap-2 rounded-md border-0 bg-transparent px-2 py-1.5 text-sm text-default hover:bg-3"
            // The portaled footer is outside the listbox. Open before the combobox dismisses it on click.
            onPointerDown={(event) => {
              if (event.button !== 0) return
              event.preventDefault()
              openOptions(event.currentTarget)
            }}
            onClick={(event) => {
              if (!event.detail) openOptions(event.currentTarget)
            }}
          >
            <CustomIcon name="layout" aria-hidden className="h-5 w-5 text-2" />
            Area options
            <kbd aria-hidden className="ml-auto text-xs text-2">
              ⇧F10
            </kbd>
            <CustomIcon
              name="caretDown"
              aria-hidden
              className="h-4 w-4 -rotate-90"
            />
          </button>
        }
        onChange={(areaId) => {
          const selected = options.find((a) => a.id === areaId)
          if (selected)
            host.edit.update(
              changeType(host.edit.root, layout.id, {
                areaId,
                scope: selected.scope,
              })
            )
        }}
      />
      <div ref={menu} className="ml-auto flex shrink-0 items-center" />
      <AreaControls
        ref={controls}
        edit={host.edit}
        item={layout}
        areas={host.areas}
        label={label}
      />
      <button
        data-collapse
        type="button"
        title={action}
        aria-label={action}
        aria-expanded={!layout.collapsed}
        className="relative m-0 grid h-7 w-7 shrink-0 place-items-center rounded border-0 bg-transparent p-0 text-2 hover:bg-3 hover:text-default focus-visible:outline focus-visible:outline-primary"
        onClick={() => host.toggle(layout)}
      >
        <CustomIcon
          name={layout.collapsed ? 'caretDown' : 'caretUp'}
          aria-hidden
          className="h-4 w-4"
        />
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
                areas={host.areas}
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
      aria-label={label}
      tabIndex={-1}
      data-area-id={layout.id}
      data-area-type={layout.areaId}
      onScrollCapture={revealScrollbar}
      className={`${styles.area} ${styles.tile} bg-default ${host.edit.reveal && !host.edit.arranging ? styles.reveal : ''}`}
    >
      <AreaHeader host={host} layout={layout} menu={setTarget} />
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
      className={`${styles.tile} flex shrink-0 gap-1 bg-default p-1 [writing-mode:horizontal-tb] ${vertical ? 'w-9 flex-col overflow-y-auto' : 'h-9 overflow-x-auto'}`}
    >
      {items.map((item) => {
        const area = host.areas.find(
          (a) => a.id === item.areaId && a.scope === item.scope
        )
        const label = area?.label ?? item.areaId
        return (
          <button
            key={item.id}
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
      ref={group}
      direction={node.direction}
      style={{ gap: gutter }}
      className={`${styles.surface} min-h-0 min-w-0 flex-1`}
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
  layout: savedLayout,
  context,
  areas,
  update,
  library,
  arrangement,
  revealHeaders,
}: Host & { layout: Layout }) {
  useSignals()
  const layout = areaVisibility(savedLayout, areas)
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
  const files = items.filter(
    (a) => a.scope === 'file' && choices.some((c) => c.id === a.areaId)
  )
  const priority = (id: string) =>
    available.find((a) => a.id === id)?.focusPriority ?? 0
  const primary = files
    .filter((a) => !a.collapsed)
    .sort((a, b) => priority(b.areaId) - priority(a.areaId))[0]
  const owners = useRef(new Map<string, string>())
  const duplicates = new Set<string>()
  const nextOwners = new Map<string, string>()
  for (const file of files) {
    const previous = owners.current.get(file.areaId)
    const owner =
      nextOwners.get(file.areaId) ??
      files.find((a) => a.id === previous && a.areaId === file.areaId)?.id ??
      file.id
    nextOwners.set(file.areaId, owner)
    if (
      file.id !== owner &&
      available.find((a) => a.id === file.areaId)?.independentSurface
    )
      duplicates.add(file.id)
  }
  useLayoutEffect(() => {
    owners.current = nextOwners
  })
  useLayoutEffect(() => {
    if (!library || !arrangement) return
    library.active.value = arrangement
    return () => {
      if (library.active.peek() === arrangement)
        library.active.value = undefined
    }
  }, [library, arrangement])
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
  const companions = library?.companions.value ?? []
  const drag = useLayoutDrag(layout, disabled, update, arrangement, companions)
  useLayoutEffect(() => {
    const surface = drag.surface.current
    if (surface)
      placement.animateChanges(
        surface,
        items,
        reduceMotion,
        library,
        arrangement?.definition.id
      )
  })
  const edit: Editing = {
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
    reveal: revealHeaders ?? false,
    drop(target, edge) {
      if (source) update(moveArea(layout, source, target, edge))
      pick(undefined)
    },
  }
  const host: TreeHost = {
    context,
    areas: choices,
    disabled,
    edit,
    placement,
    duplicates,
    primary: primary?.id,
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
              areas={choices}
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
      {items.map((item) => (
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
function createHomeArrangement(
  workspace: Workspace,
  areas: () => readonly AreaContribution[]
) {
  const saved = createArrangement(workspace, undefined, undefined, areas)
  if (workspace.id !== legacyHome.id) return saved

  // Inherit the original Home split and status bar without replacing a custom Home layout.
  const root = saved.get()
  const layout =
    root.kind === 'split' &&
    root.direction === 'horizontal' &&
    root.children.length === 2 &&
    root.children.every(
      (child, index) =>
        child.kind === 'area' &&
        child.areaId === (index === 0 ? 'home.welcome' : 'home.libraries')
    ) &&
    root.sizes.every((size) => size > 0)
      ? {
          ...root,
          children: root.children.map((child) => ({
            ...child,
            collapsed: false,
          })),
        }
      : workspace.layout
  return createArrangement(
    { ...workspace, layout, statusBar: saved.statusBar.value },
    undefined,
    undefined,
    areas,
    'legacy'
  )
}

export function HomeWorkspace({
  registry,
  location,
  header,
  welcome,
  children,
}: {
  registry: Registry
  location: Location
  header: ReactNode
  welcome: ReactNode
  children: ReactNode
}) {
  useSignals()
  const tabs = registry.optional(workspaceTabsService)
  const context = { tab: { scope: 'global' as const } }
  const candidates = registry
    .observe(workspaceDefinitionsFacet)
    .value.filter((candidate) => matchesWorkspace(candidate, context))
  const params = new URLSearchParams(location.search)
  const retained = tabs?.retainedDefinition(
    tabs.activeId.value,
    params.get('workspace') ?? undefined
  )
  if (retained && matchesWorkspace({ workspace: retained }, context))
    candidates.push({ workspace: retained })
  const isLibrary = location.pathname.startsWith(PATHS.LIBRARY + '/')
  if (isLibrary || params.get('workspace') === libraryView.id)
    candidates.unshift({ workspace: libraryView })
  const defaultWorkspace = isLibrary ? libraryView.id : 'home.dashboard'
  const workspace = resolveWorkspace(
    candidates,
    context,
    params.get('workspace') ?? defaultWorkspace
  )
  const empty = location.state?.emptyWorkspace === true
  const href = location.pathname + location.search
  const id = workspaceTabId(location.state, location.key)
  const request = location.state?.revealArea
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
    tabs.visitHome(href, id, location.key, workspace?.label)
    if (
      !workspace ||
      request?.href !== href ||
      !id ||
      tabs.activeId.peek() !== id
    )
      return
    const area = tabs.library.areas
      .peek()
      .find((item) => item.scope === 'global' && item.id === request.areaId)
    if (!area) {
      toast.error('This area isn’t available in the current workspace.')
      return
    }
    const current = tabs.arrangement(id, workspace.id, () =>
      createHomeArrangement(workspace, () => tabs.library.areas.value)
    )
    const root = current.get()
    const next = openLayout(root, area)
    if (next instanceof Error) {
      toast.error(next.message)
      return
    }
    if (next !== root) current.set(next)
    const target = leaves(next).find(
      (item) => item.areaId === area.id && !item.collapsed
    )
    if (target) current.revealPlacement(target.id)
  }, [
    tabs,
    empty,
    href,
    id,
    location.pathname,
    location.key,
    workspace,
    request,
  ])
  if (!tabs || !workspace)
    return (
      <>
        {header}
        <div className="overflow-y-auto max-lg:grid-rows-[auto_auto_max-content] [@media(max-height:640px)]:lg:grid-rows-[auto_max-content] self-stretch w-full flex-1 home-layout max-w-4xl lg:max-w-5xl xl:max-w-7xl px-4 mx-auto mt-8 lg:mt-24 lg:px-0">
          {welcome}
          {children}
        </div>
      </>
    )
  if (empty)
    return (
      <>
        <WorkspaceSelectionContext.Provider value={undefined}>
          {header}
        </WorkspaceSelectionContext.Provider>
        <main
          data-workspace-canvas=""
          className="grid flex-1 place-items-center"
        >
          <WorkspaceTabLink
            replace
            to={PATHS.HOME}
            className="rounded px-3 py-2 text-sm hover:bg-3"
          >
            Open Home
          </WorkspaceTabLink>
        </main>
      </>
    )
  const tabId = tabs.activeId.value
  const areas = tabs.library.areas.value
  const arrangement = tabId
    ? tabs.arrangement(tabId, workspace.id, () =>
        createHomeArrangement(workspace, () => tabs.library.areas.value)
      )
    : undefined
  const layout = arrangement?.get() ?? workspace.layout
  const select = (next: string) => {
    const inSettings = location.pathname.endsWith(PATHS.SETTINGS)
    if (inSettings) params.delete('tab')
    const pathname =
      next === 'home.dashboard'
        ? PATHS.HOME
        : location.pathname.replace(/\/settings$/, '')
    if (next === 'home.dashboard' || next === defaultWorkspace)
      params.delete('workspace')
    else params.set('workspace', next)
    return registry.required(routerService).navigate(
      {
        pathname,
        search: params.toString(),
      },
      {
        replace: inSettings,
        state: { ...location.state, workspaceTabId: tabId },
      }
    )
  }
  return (
    <>
      <WorkspaceSelectionContext.Provider
        value={{
          workspace,
          settingsHref: workspaceSettingsHref(location),
          library: tabs.library,
          options: candidates.map((candidate) => candidate.workspace),
          select,
        }}
      >
        {header}
      </WorkspaceSelectionContext.Provider>
      <main className="isolate flex flex-col min-h-0 flex-1">
        <WorkspaceHost
          key={JSON.stringify([tabId, workspace.id])}
          context={{ scope: 'global', welcome, libraries: children }}
          areas={areas}
          layout={layout}
          revealHeaders={
            registry.optional(settingsService)?.current.value.layout
              .alwaysShowAreaHeaders.currentSignal.value === false
          }
          library={tabs.library}
          arrangement={arrangement}
          update={(next) => {
            arrangement?.set(next)
          }}
        />
      </main>
    </>
  )
}
