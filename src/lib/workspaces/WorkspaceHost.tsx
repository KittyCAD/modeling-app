import { EditorProblems } from '@src/lib/editorProblems/EditorProblems'
import type { WorkspaceShellInputs } from '@src/lib/workspaces/registry/shellInputs'
import { ActionButton } from '@src/components/ActionButton'
import { getRelativePathIfContained } from '@src/lib/paths'
import fsZds from '@src/lib/fs-zds'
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
import { EmptyAreaPicker } from '@src/lib/workspaces/AddAreaMenu'
import { ArrangeBar } from '@src/lib/workspaces/ArrangeBar'
import { ArrangeBarPortal } from '@src/lib/workspaces/ArrangeBarTarget'
import { Divider } from '@src/lib/workspaces/Divider'
import { emptyId, gutter, grid, areaRadius } from '@src/lib/workspaces/geometry'
import {
  resizeHandles,
  type ResizeHandle,
} from '@src/lib/workspaces/areaResize'
import { Grid, useLayoutDrag } from '@src/lib/workspaces/dragLayout'
import { projectPlacement } from '@src/lib/workspaces/areaDrag'
import {
  AreaSlot,
  AreaPortal,
  createAreaPlacement,
} from '@src/lib/workspaces/AreaPlacement'
import {
  AreaControls,
  RemoveSpaceButton,
  type AreaMenuHandle,
  Targets,
  type Editing,
} from '@src/lib/workspaces/AreaControls'
import {
  canRemoveGap,
  changeType,
  removeArea,
} from '@src/lib/workspaces/layoutEdits'
import { hasArea, type Arrangement } from '@src/lib/workspaces/layout'
import styles from './AreaHeader.module.css'
import { useSignals } from '@preact/signals-react/runtime'
import { useSignal } from '@preact/signals-react'
import {
  Fragment,
  Suspense,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
} from 'react'
import {
  Panel,
  PanelGroup,
  type ImperativePanelGroupHandle,
} from 'react-resizable-panels'
import { CustomIcon } from '@src/components/CustomIcon'
import { areaPickerGroups } from '@src/lib/workspaces/areaPickerGroups'
import { SearchablePicker } from '@src/lib/searchablePicker/SearchablePicker'
import { AreaNavigation } from '@src/lib/workspaces/AreaNavigation'
import { AreaPresentationContext } from '@src/lib/workspaces/AreaPresentationContext'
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
import { areaChoices } from '@src/lib/workspaces/matching'

import type { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
type Tabs = ReturnType<typeof createWorkspaceTabs>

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

type Host = {
  reports?: WorkspaceShellInputs['reports']
  tabs?: Tabs
  selection?: WorkspaceSelection
  context: AreaContext
  areas: readonly AreaContribution[]
  update: (layout: Layout) => void
  companions?: readonly Companion[]
  arrangement?: Arrangement
}

type TreeHost = Omit<Host, 'update'> & {
  previewLabel: (item: LayoutLeaf) => string | undefined
  change: (id: string, change: (node: Layout) => Layout) => void
  toggle: (item: LayoutLeaf) => void
  documentHistory: boolean
  primary: Set<string>
  contextFor: (item: LayoutLeaf) => AreaContext
  commandOwners: Set<string>
  targets: Set<string>
  duplicates: Set<string>
  edit: Editing
  disabled: Set<string>
  placement: ReturnType<typeof createAreaPlacement>
}

function AreaContent({
  host,
  layout,
  area,
}: {
  host: TreeHost
  layout: LayoutLeaf
  area: AreaContribution
}) {
  useSignals()
  const { arrangement } = host
  const preset = arrangement?.definition.areas?.[area.id]
  const defaults = preset?.config
  // Editor bindings release their settings on identity changes.
  const config = useMemo(
    () =>
      defaults && layout.config
        ? { ...defaults, ...layout.config }
        : (layout.config ?? defaults),
    [defaults, layout.config]
  )
  const context = host.contextFor(layout)
  const projectReadOnly =
    context.scope !== 'global' &&
    !context.opening.project.value.metadata.readWriteAccess
  const hasProblemIndicator =
    !!host.reports && !!arrangement && layout.scope === 'file'
  const presentation = useMemo(
    () => ({ config, projectReadOnly, hasProblemIndicator }),
    [config, projectReadOnly, hasProblemIndicator]
  )
  return (
    <AreaPresentationContext.Provider value={presentation}>
      <AreaBody
        host={host}
        area={area}
        layout={config === layout.config ? layout : { ...layout, config }}
      />
      {arrangement &&
        preset &&
        (preset.shortcuts || preset.destination) &&
        hasWorkspaceBinding(context, area) && (
          <AreaNavigation
            preset={preset}
            arrangement={arrangement}
            selection={host.selection}
            lockedFile={
              area.scope === 'file' &&
              context.scope === 'project' &&
              host.context.scope === 'project' &&
              context.active !== host.context.active
                ? context.active?.editor.src.value
                : undefined
            }
            choices={host.areas}
            label={area.label}
          />
        )}
    </AreaPresentationContext.Provider>
  )
}

function AreaBody({
  area,
  host,
  layout,
}: {
  area: AreaContribution
  host: TreeHost
  layout: LayoutLeaf
}) {
  useSignals()
  const context = host.contextFor(layout)
  if (area.scope === 'global')
    return (
      <area.Component
        config={layout.config}
        placement={
          host.arrangement && { id: layout.id, arrangement: host.arrangement }
        }
      />
    )
  if (context.scope === 'global' || !hasWorkspaceBinding(context, area)) {
    if (
      area.scope === 'file' &&
      context.scope !== 'global' &&
      host.arrangement?.fileLocks.get(context.opening, layout.id, layout.areaId)
    )
      return (
        <p role="status" className="m-auto p-4 text-sm text-2">
          Locked file unavailable. Unlock this Area to follow the selected file.
        </p>
      )
    return area.Unbound ? (
      <area.Unbound />
    ) : (
      <p className="m-auto p-4 text-center text-sm text-2">
        {area.scope === 'file'
          ? 'Select a compatible file.'
          : 'Select a project.'}
      </p>
    )
  }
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
      documentHistory={host.documentHistory}
      config={layout.config}
      editors={context.editors}
      instance={context.active}
      isTarget={host.targets.has(layout.id)}
      workspaceRole={workspaceRole}
      areaId={area.id}
    />
  ) : (
    <EditorArea
      documentHistory={host.documentHistory}
      config={layout.config}
      editors={context.editors}
      instance={context.active}
      workspaceRole={workspaceRole}
      areaId={area.id}
      presentationLifetime={context.sceneLifetime ?? context.opening.signal}
      primary={host.primary.has(layout.id)}
    />
  )
}

/** A second Code or Modeling surface cannot mount the first surface's DOM or scene. */
function AdditionalSurface({
  documentHistory,
  config,
  editors,
  instance,
  isTarget,
  workspaceRole,
  areaId,
}: {
  documentHistory: boolean
  config?: LayoutLeaf['config']
  editors: EditorsService
  instance: EditorAreaGroup
  isTarget: boolean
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
      isTarget &&
      surface &&
      !(surface instanceof Error) &&
      surface.editor === instance.editor
    )
      return editors.attachAreaTarget(instance, areaId, surface)
  }, [editors, instance, surface, areaId, isTarget])
  if (surface instanceof Error) return <p role="alert">{surface.message}</p>
  return surface && surface.editor === instance.editor ? (
    <EditorArea
      documentHistory={documentHistory}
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
  useSignals()
  const { arrangement, reports, areas } = host
  const context = host.contextFor(layout)
  if (
    !reports ||
    !arrangement ||
    arrangement.arranging.value ||
    layout.scope !== 'file' ||
    context.scope === 'global' ||
    !context.active ||
    host.duplicates.has(layout.id) ||
    !hasArea(layout, areas)
  )
    return null
  return (
    <EditorProblems
      workspace={{
        arrangement,
        areas,
        active: context.active,
        opening: context.opening,
      }}
      editors={context.editors}
      reports={reports}
      compact={layout}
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
  useSignals()
  const controls = useRef<AreaMenuHandle>(null)
  const header = useRef<HTMLElement>(null)
  // Area-contributed controls are portals. Their React events bypass the header.
  useLayoutEffect(() => {
    const node = header.current
    if (!node) return
    function context(event: MouseEvent) {
      event.preventDefault()
      event.stopPropagation()
      controls.current?.openAt({ x: event.clientX, y: event.clientY })
    }
    function key(event: KeyboardEvent) {
      if (
        event.key !== 'ContextMenu' &&
        !(event.shiftKey && event.key === 'F10')
      )
        return
      event.preventDefault()
      event.stopPropagation()
      controls.current?.openAt()
    }
    node.addEventListener('contextmenu', context)
    node.addEventListener('keydown', key)
    return () => {
      node.removeEventListener('contextmenu', context)
      node.removeEventListener('keydown', key)
    }
  }, [])
  const area = host.areas.find((a) => a.id === layout.areaId)
  const label = area?.label ?? host.previewLabel(layout) ?? layout.areaId
  const context = host.contextFor(layout)
  const locks = host.arrangement?.fileLocks
  const opening = context.scope === 'global' ? undefined : context.opening
  const lock = opening && locks?.get(opening, layout.id, layout.areaId)
  const view =
    area?.scope === 'file' &&
    context.scope !== 'global' &&
    hasWorkspaceBinding(context, area)
      ? context.active
      : undefined
  const source =
    view?.editor.src.value ?? lock?.view.editor.src.value ?? lock?.path
  const file =
    source && opening
      ? (getRelativePathIfContained(
          opening.project.value.contents.path,
          source
        ) ?? source)
      : undefined
  const toggleLabel = lock
    ? 'Unlock and follow selected file'
    : 'Lock to this file'
  const action = `${layout.collapsed ? 'Expand' : 'Collapse'} ${label}`
  const draggable = host.edit.arranging && !host.edit.source
  return (
    <header
      ref={header}
      inert={!!host.edit.source}
      data-rail-id={layout.collapsed ? layout.id : undefined}
      data-file-locked={lock ? '' : undefined}
      onPointerDown={(event) => {
        if (draggable && event.target === event.currentTarget)
          host.edit.start(event, layout)
      }}
      className={`flex h-9 shrink-0 items-center gap-1 px-1.5 py-1 ${layout.collapsed ? styles.tile + ' bg-default' : ''}`}
    >
      <SearchablePicker
        label="Area type"
        buttonLabel="Show area types"
        value={layout.areaId}
        options={host.areas}
        fallbackLabel={label}
        placement="area"
        groupOptions={areaPickerGroups}
        onLabelPointerDown={
          draggable ? (event) => host.edit.start(event, layout) : undefined
        }
        onChange={(areaId) => {
          const selected = host.areas.find((a) => a.id === areaId)
          if (!selected || areaId === layout.areaId) return
          host.edit.update(
            changeType(host.edit.root, layout.id, {
              areaId,
              scope: selected.scope,
            })
          )
        }}
      />
      {file && (
        <div
          data-file-binding=""
          inert={host.edit.arranging}
          data-header-action={lock ? undefined : ''}
          className="ml-auto flex min-w-0 max-w-[45%] items-center gap-1 text-xs text-2"
        >
          {locks && opening && (
            <ActionButton
              Element="button"
              variant="ghost"
              size="sm"
              iconOnly
              type="button"
              title={toggleLabel}
              aria-label={toggleLabel}
              aria-pressed={!!lock}
              className={lock ? '!text-primary' : '!text-2 hover:!text-default'}
              onClick={() => {
                if (lock) locks.unlock(layout.id)
                else if (view) locks.lock(layout, opening, view)
              }}
            >
              <CustomIcon
                name={lock ? 'lockClosed' : 'lockOpen'}
                aria-hidden
                className="h-4 w-4"
              />
            </ActionButton>
          )}
          <span className="truncate" data-testid="area-file-name" title={file}>
            {fsZds.basename(file)}
          </span>
        </div>
      )}
      <div
        ref={menu}
        inert={host.edit.arranging}
        data-header-action=""
        className={`flex shrink-0 items-center [&[inert]>*]:hidden ${file ? '' : 'ml-auto'}`}
      />
      <AreaIndicator host={host} layout={layout} />
      <AreaControls
        ref={controls}
        edit={host.edit}
        item={layout}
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

// Corners resize with the pointer. Straight edges are keyboard separators
// so pointer gestures along a shared edge still reach the divider.
function resizeHandleProps(
  handle: ResizeHandle,
  edit: Editing,
  item: LayoutLeaf,
  label: string
): HTMLAttributes<HTMLDivElement> {
  if (handle.includes('-'))
    return { onPointerDown: (event) => edit.start(event, item, handle) }
  const horizontal = handle === 'left' || handle === 'right'
  return {
    role: 'separator',
    tabIndex: 0,
    'aria-label': `Resize ${label} ${handle} edge`,
    'aria-orientation': horizontal ? 'vertical' : 'horizontal',
    onKeyDown(event) {
      if (event.ctrlKey || event.metaKey) return
      const delta =
        event.key === (horizontal ? 'ArrowLeft' : 'ArrowUp')
          ? -grid
          : event.key === (horizontal ? 'ArrowRight' : 'ArrowDown')
            ? grid
            : 0
      if (!delta) return
      event.preventDefault()
      edit.resize(item, handle, horizontal ? delta : 0, horizontal ? 0 : delta)
    },
  }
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
        className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center [container-type:size]"
      >
        {host.edit.source ? (
          <button
            type="button"
            className="absolute inset-0 border border-dashed border-primary/40 bg-primary/[0.04]"
            data-move-target=""
            onClick={() => host.edit.drop(layout, 'swap')}
          >
            Place here
          </button>
        ) : (
          host.edit.arranging && (
            <div className={styles.emptyActions}>
              <EmptyAreaPicker
                areas={host.areas}
                onAdd={(area) =>
                  host.edit.update(
                    changeType(host.edit.root, layout.id, {
                      areaId: area.id,
                      scope: area.scope,
                    })
                  )
                }
              />
              {canRemoveGap(host.edit.root, layout.id) && (
                <>
                  <span aria-hidden className="h-4 shrink-0 border-l b-4" />
                  <RemoveSpaceButton
                    onClick={() =>
                      host.edit.update(removeArea(host.edit.root, layout.id))
                    }
                  />
                </>
              )}
            </div>
          )
        )}
      </section>
    )
  const preview = area ? undefined : host.previewLabel(layout)
  const label = area?.label ?? preview ?? layout.areaId
  const editor =
    preview &&
    host.areas.find(
      (a) =>
        a.id === 'editors.code' &&
        a.scope === 'file' &&
        hasWorkspaceBinding(host.context, a)
    )
  const { arranging, source } = host.edit
  return (
    <section
      data-testid={`area-${layout.areaId}`}
      data-area-instance={layout.id}
      aria-label={label}
      tabIndex={-1}
      data-area-id={layout.id}
      data-area-type={layout.areaId}
      data-destination={source && source.item.id !== layout.id ? '' : undefined}
      className={`${styles.area} ${styles.tile} bg-default`}
    >
      <AreaHeader host={host} layout={layout} menu={setTarget} />
      {host.edit.arranging &&
        !host.edit.source &&
        resizeHandles.map((handle) => (
          <div
            key={handle}
            data-resize={handle}
            className={styles.resizeHandle}
            {...resizeHandleProps(handle, host.edit, layout, label)}
          />
        ))}
      <div
        inert={arranging || !!source}
        className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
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
            ) : preview ? (
              <p
                role="status"
                className="m-auto p-4 text-balance text-center text-sm text-2"
              >
                {preview} can’t display this file.
                {editor && ` Choose Area type → ${editor.label}.`}
              </p>
            ) : (
              <p className="p-2">{label} is unavailable</p>
            )}
          </Suspense>
        </AreaMenuTarget.Provider>
      </div>
      {source && source.item.id !== layout.id ? (
        <Targets edit={host.edit} item={layout} label={label} />
      ) : arranging ? (
        <div
          aria-hidden
          className={styles.identity}
          onPointerDown={(event) => {
            if (!host.edit.source) host.edit.start(event, layout)
          }}
        >
          <span>
            <CustomIcon
              name={area?.icon ?? 'layout'}
              className="h-5 w-5 shrink-0 text-link"
            />
            <span className="truncate">{label}</span>
          </span>
        </div>
      ) : null}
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
      inert={host.edit.source?.kind === 'add'}
      data-rail-id={items.length === 1 ? items[0].id : undefined}
      onPointerDown={(event) => {
        if (
          items.length === 1 &&
          host.edit.arranging &&
          !host.edit.source &&
          event.target === event.currentTarget
        )
          host.edit.start(event, items[0])
      }}
      aria-orientation={vertical ? 'vertical' : 'horizontal'}
      className={`${styles.tile} flex shrink-0 bg-default p-1 [writing-mode:horizontal-tb] ${vertical ? 'w-9 flex-col gap-1 overflow-y-auto' : 'h-9 gap-4 overflow-x-auto'}`}
    >
      {items.map((item) => {
        const area = host.areas.find(
          (a) => a.id === item.areaId && a.scope === item.scope
        )
        const label = area?.label ?? item.areaId
        const swapping =
          host.edit.source?.kind === 'move' &&
          host.edit.source.item.id !== item.id
        const action = swapping ? `Swap with ${label}` : `Expand ${label}`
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
              data-move-target={swapping ? '' : undefined}
              data-rail-id={items.length === 1 ? undefined : item.id}
              onPointerDown={(e) => {
                if (host.edit.arranging && !host.edit.source)
                  host.edit.start(e, item)
              }}
              style={{
                writingMode,
                touchAction: host.edit.arranging ? 'none' : undefined,
              }}
              type="button"
              aria-label={action}
              aria-expanded={swapping ? undefined : false}
              title={swapping ? action : label}
              onClick={() =>
                swapping ? host.edit.drop(item, 'swap') : host.toggle(item)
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
  if (node.frames) {
    // As in measureLayout, each fraction includes a trailing gutter.
    const offset = (value: number) =>
      `calc(${100 * value}% + ${value * gutter}px)`
    return (
      <div className="relative min-h-0 min-w-0 flex-1">
        {node.frames.map((frame, index) => {
          const child = node.children[index]
          const visible = present(child, host)
          if (!visible.length) return null
          return (
            <div
              key={child.id}
              className={styles.frame}
              style={{
                left: offset(frame.x),
                top: offset(frame.y),
                right: offset(1 - frame.x - frame.width),
                bottom: offset(1 - frame.y - frame.height),
              }}
            >
              {visible.every((a) => a.collapsed) ? (
                <Rail
                  items={visible}
                  host={host}
                  vertical={frame.height > frame.width}
                />
              ) : (
                <Tree node={child} host={host} />
              )}
            </div>
          )
        })}
      </div>
    )
  }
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
  const minimums = visible.map(({ child, index }) =>
    child.kind === 'area' && child.areaId === emptyId
      ? 0
      : Math.min(5, percent(index) || 5)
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
      className={`min-h-0 min-w-0 flex-1`}
    >
      {children.map((c) => {
        const { child, index, items } = c
        const position = visible.indexOf(c)
        if (
          position < 0 &&
          child.kind === 'area' &&
          !horizontal &&
          !host.edit.source
        )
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
            {position > 0 && !host.edit.source && (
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

export function WorkspaceHost({
  reports,
  tabs,
  layout,
  context,
  areas,
  selection,
  update,
  companions = [],
  arrangement,
}: Host & { layout: Layout }) {
  useSignals()
  const bound = new Map<string, AreaContext>()
  const available =
    context.scope !== 'global' && context.active
      ? context.editors.areaState(context.active).value.available
      : []
  if (
    context.scope !== 'global' &&
    arrangement?.fileLocks.hasLocks(context.opening)
  ) {
    const views = context.editors.areaGroupsForProject(context.opening)
    for (const item of leaves(layout)) {
      const lock = arrangement.fileLocks.get(
        context.opening,
        item.id,
        item.areaId
      )
      if (!lock || item.scope !== 'file') continue
      const active =
        lock.available.value &&
        views.includes(lock.view) &&
        !lock.view.editor.signal.aborted
          ? lock.view
          : undefined
      bound.set(item.id, {
        ...context,
        active,
      })
    }
  }
  const contextFor = (item: LayoutLeaf) => bound.get(item.id) ?? context
  const [placement] = useState(createAreaPlacement)
  const reduceMotion = useReducedMotion()
  const localPlacement = useSignal<Editing['source']>()
  const pending = arrangement?.pendingPlacement ?? localPlacement
  const source = pending.value
  const pick: Editing['pick'] = (next) => {
    pending.value = next
  }
  const arranging = arrangement?.arranging.value ?? false
  const { choices, disabled } = areaChoices(areas, context.scope, available)
  const markdown = areas.find(
    (a) =>
      a.id === 'markdown.preview' && a.scope === 'file' && !disabled.has(a.id)
  )
  for (const item of leaves(layout)) {
    if (!bound.has(item.id) || choices.some((a) => a.id === item.areaId))
      continue
    const area = areas.find((a) => a.id === item.areaId)
    if (area && !disabled.has(area.id)) choices.push(area)
  }
  // Preserve missing contributions in the document and expose them in Arrange.
  if (!arranging) {
    for (const item of leaves(layout)) {
      if (!hasArea(item, areas)) disabled.add(item.areaId)
    }
  }
  if (leaves(layout).every((a) => disabled.has(a.areaId))) disabled.clear()
  const items = leaves(layout).filter((a) => !disabled.has(a.areaId))
  useAreaReveal(arrangement, choices, context, tabs)
  const owners = useRef<PresentationOwners>(new Map())
  const { nextOwners, primary, commandOwners, duplicates, targets } =
    planPresentations(
      items,
      contextFor,
      owners.current,
      context.scope === 'global' ? undefined : context.active?.id
    )
  useLayoutEffect(() => {
    owners.current = nextOwners
  })
  useLayoutEffect(() => {
    return () => {
      pending.value = undefined
    }
  }, [pending])
  useLayoutEffect(() => {
    if (!source) return
    const cancel = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        pending.value = undefined
      }
    }
    document.addEventListener('keydown', cancel)
    return () => document.removeEventListener('keydown', cancel)
  }, [source, pending])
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
    if (!source || !surface) return
    if (source.kind === 'add') {
      surface
        .querySelector<HTMLButtonElement>('[data-move-target]')
        ?.focus({ preventScroll: true })
    }
    // A stationary pointer can remain over a different target as the user tabs.
    const followFocus = () =>
      surface.toggleAttribute(
        'data-keyboard-targets',
        !!surface.querySelector('[data-move-target]:focus-visible')
      )
    const followPointer = () => surface.removeAttribute('data-keyboard-targets')
    followFocus()
    surface.addEventListener('focusin', followFocus)
    surface.addEventListener('pointermove', followPointer)
    return () => {
      surface.removeEventListener('focusin', followFocus)
      surface.removeEventListener('pointermove', followPointer)
      followPointer()
    }
  }, [source, drag.surface])
  useLayoutEffect(() => {
    const surface = drag.surface.current
    if (surface)
      placement.animateChanges(
        surface,
        items,
        reduceMotion,
        selection,
        arrangement?.definition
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
    resize: drag.resize,
    track: drag.track,
    root: layout,
    update(next, duplicateOf) {
      if (duplicateOf && arrangement) {
        const ids = new Set(leaves(layout).map((item) => item.id))
        const copy = leaves(next).find((item) => !ids.has(item.id))
        if (copy) arrangement.fileLocks.copy(duplicateOf, copy.id)
      }
      pick(undefined)
      update(next)
    },
    source,
    pick,
    arranging,
    hasOtherArea: items.length > 1,
    drop(target, edge) {
      const bounds = drag.surface.current?.getBoundingClientRect()
      if (!source || !bounds) return
      update(
        projectPlacement(layout, bounds, disabled, source, target, edge).layout
      )
      pick(undefined)
    },
  }
  const host: TreeHost = {
    reports,
    selection,
    context,
    contextFor,
    documentHistory: bound.size > 0,
    arrangement,
    areas: choices,
    previewLabel: (item) =>
      context.scope === 'project' &&
      context.active &&
      item.scope === 'file' &&
      item.areaId === markdown?.id
        ? markdown.label
        : undefined,
    disabled,
    edit,
    placement,
    commandOwners,
    targets,
    duplicates,
    primary,
    toggle: (item) =>
      update(
        updateLayout(layout, item.id, () => ({
          ...item,
          collapsed: !item.collapsed,
        }))
      ),
    change: (id, change) => update(updateLayout(layout, id, change)),
  }
  return (
    <>
      <div
        data-workspace-canvas=""
        data-arranging={arranging || undefined}
        data-placing={source?.kind}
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
          className={`relative isolate flex min-h-0 min-w-0 flex-1 flex-col [container-type:size]`}
        >
          <Tree node={layout} host={host} />
          {source?.kind === 'add' &&
            items.length > 0 &&
            items.every((item) => item.collapsed) && (
              <button
                type="button"
                data-move-target=""
                className="flex-1 rounded-lg border border-dashed border-primary/40 bg-primary/[0.04] hover:bg-primary/10"
                onClick={() => edit.drop(items[0], 'below')}
              >
                Place here
              </button>
            )}
          {(arranging || source) && (
            <ArrangeBarPortal>
              <ArrangeBar
                current={arrangement}
                selection={selection}
                edit={edit}
                areas={host.areas}
                pointer={drag.pointer}
                startNew={drag.startNew}
              />
            </ArrangeBarPortal>
          )}
          {edit.arranging && <Grid preview={drag.preview} areas={areas} />}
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
