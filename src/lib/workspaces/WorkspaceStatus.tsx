import { Popover } from '@headlessui/react'
import { useSignals } from '@preact/signals-react/runtime'
import {
  useLayoutEffect,
  useRef,
  useState,
  Suspense,
  type ReactNode,
  type PointerEvent,
} from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import type { StatusBarItemType } from '@src/components/StatusBar/statusBarTypes'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { useGesture } from '@src/lib/dragging/gesture'
import type { WorkspaceLibrary } from '@src/lib/workspaces/library'
import { leaves, type Arrangement } from '@src/lib/workspaces/layout'
import {
  companionsFor,
  type Presentation,
} from '@src/lib/workspaces/registry/companions'
import { AreaMenuTarget } from '@src/lib/workspaces/AreaMenu'
import {
  linked,
  placeStatus,
  populate,
  sides,
  statusKey,
  statusDestination,
  type StatusPlacement,
  type Side,
  type Destination,
} from '@src/lib/workspaces/status'

export interface StatusContext {
  library: WorkspaceLibrary
  opening?: OpenProjectSession
  editor?: Editor
}
const control =
  'm-0 flex h-7 shrink-0 items-center gap-1 rounded-md border-0 bg-transparent px-2 text-xs text-default hover:bg-3 focus-visible:outline focus-visible:outline-primary'
function Badge({ value }: { value: Presentation }) {
  return (
    <>
      <CustomIcon name={value.icon} aria-hidden className="h-4 w-4" />
      <span className="max-w-40 truncate">{value.label}</span>
      {!!value.badge && (
        <span className="rounded-full bg-primary px-1.5 text-xs text-white">
          {value.badge}
        </span>
      )}
    </>
  )
}

function Launcher({
  side,
  value,
  children,
}: {
  value: Presentation
  side: Side
  children: ReactNode
}) {
  const [menu, setMenu] = useState<HTMLDivElement | null>(null)
  return (
    <Popover className="flex items-center">
      <Popover.Button
        className={control}
        title={value.label + ' tray · ' + (value.detail ?? 'Open')}
      >
        <Badge value={value} />
        <CustomIcon name="caretUp" className="h-3 w-3" aria-hidden />
      </Popover.Button>
      <Popover.Panel
        focus
        aria-label={value.label}
        role="dialog"
        style={side === 'start' ? { left: 8 } : { right: 8 }}
        className="fixed bottom-10 z-50 flex h-[min(26rem,75vh)] w-[min(24rem,95vw)] flex-col overflow-hidden rounded-xl border b-4 bg-default text-default shadow-xl"
      >
        {({ close }) => (
          <>
            <div className="flex items-center gap-1 border-b b-4 bg-2 px-2 py-1 text-sm">
              <CustomIcon name={value.icon} aria-hidden className="h-4 w-4" />
              {value.label}
              <div ref={setMenu} className="ml-auto flex" />
              <button
                className={control}
                type="button"
                aria-label={'Close ' + value.label}
                onClick={() => close()}
              >
                <CustomIcon name="close" className="h-4 w-4" />
              </button>
            </div>
            <AreaMenuTarget.Provider value={menu}>
              <Suspense fallback={null}>{children}</Suspense>
            </AreaMenuTarget.Provider>
          </>
        )}
      </Popover.Panel>
    </Popover>
  )
}

type Choice = { placement: StatusPlacement; label: string }
export function WorkspaceStatus({
  current,
  context,
  start,
  end,
  render,
}: {
  current: Arrangement
  context: StatusContext
  start: StatusBarItemType[]
  end: StatusBarItemType[]
  render: (item: StatusBarItemType, side: Side) => ReactNode
}) {
  useSignals()
  const { library, opening, editor } = context
  const companions = library.companions.value
  const areas = library.areas.value
  const editing = current.arranging.value
  const items = new Map([...start, ...end].map((item) => [item.id, item]))
  const config = current.statusBar.value
  const layout = populate(
    config,
    start.map((i) => i.id),
    end.map((i) => i.id)
  )
  const preview = current.dropPreview.value
  const root = useRef<HTMLDivElement>(null)
  const [search, query] = useState('')
  const [removing, remove] = useState<string>()
  const begin = useGesture<{ to?: Destination }>(config)
  useLayoutEffect(() => {
    const element = root.current
    if (!editing || !element) return
    current.statusTarget.value = { element, layout }
    return () => {
      current.statusTarget.value = undefined
    }
  })
  function present(p: StatusPlacement) {
    if (p.kind === 'item') return
    const match = companions.find(
      (c) => c.id === p.companionId && c.areaType === p.areaType
    )
    if (
      !match ||
      !areas.some((a) => a.id === match.areaType && a.scope === match.scope)
    )
      return
    if (p.kind === 'area' && p.scope !== match.scope) return
    if (p.kind === 'launcher' && !(match.scope === 'global' && match.launcher))
      return
    switch (match.scope) {
      case 'global':
        return match.present()
      case 'project':
        return opening && match.present(opening)
      case 'file':
        return editor && match.present(editor)
    }
  }
  function commit(p: StatusPlacement, to?: Destination) {
    current.setStatus(placeStatus(layout, p, to))
  }
  function drag(
    e: PointerEvent<HTMLButtonElement>,
    p: StatusPlacement,
    existing: boolean
  ) {
    const bar = root.current
    if (!bar) return
    begin(e, {
      candidates(point) {
        const to = statusDestination(point, bar)
        if (!to && !existing) return []
        return [{ key: 'status', distance: 0, value: { to } }]
      },
      preview(result) {
        current.dropPreview.value = result?.to
          ? { placement: p, to: result.to }
          : undefined
        remove(result && !result.to ? statusKey(p) : undefined)
      },
      clear() {
        current.dropPreview.value = undefined
        remove(undefined)
      },
      commit: ({ to }) => commit(p, to),
    })
  }
  const names = new Map<string, string>()
  const choices: Choice[] = []
  function add(placement: StatusPlacement, label: string) {
    choices.push({ placement, label })
    names.set(statusKey(placement), label)
  }
  for (const [itemId, item] of items)
    add(
      { kind: 'item', itemId },
      'label' in item && item.label ? item.label : itemId
    )
  for (const c of companions)
    if (c.scope === 'global' && c.launcher)
      add(
        { kind: 'launcher', areaType: c.areaType, companionId: c.id },
        c.label + ' tray'
      )
  const nameForArea = (type: string) =>
    areas.find((a) => a.id === type)?.label ?? type
  const nodes = leaves(current.get())
  for (const [index, leaf] of nodes.entries()) {
    const duplicate = nodes.some(
      (n) => n.id !== leaf.id && n.areaId === leaf.areaId
    )
    for (const c of companionsFor(companions, leaf))
      add(
        linked(leaf, c.id),
        (c.label === nameForArea(leaf.areaId)
          ? c.label + ' Area'
          : c.label + ' · ' + nameForArea(leaf.areaId)) +
          (duplicate ? ' #' + (index + 1) : '')
      )
  }
  const pinned = new Set([...layout.start, ...layout.end].map(statusKey))
  const available = choices.filter(
    (c) =>
      !pinned.has(statusKey(c.placement)) &&
      c.label.toLowerCase().includes(search.trim().toLowerCase())
  )
  function content(p: StatusPlacement, side: Side) {
    if (p.kind === 'item') {
      const item = items.get(p.itemId)
      return item && render(item, side)
    }
    const value = present(p)
    if (!value) return null
    if (p.kind === 'area')
      return (
        <button
          type="button"
          className={control}
          title={
            'Reveal ' +
            nameForArea(p.areaType) +
            (value.detail ? ' · ' + value.detail : '')
          }
          onClick={() => current.revealPlacement(p.placementId)}
        >
          <Badge value={value} />
        </button>
      )
    const area = areas.find((a) => a.id === p.areaType)
    return (
      area?.scope === 'global' && (
        <Launcher value={value} side={side}>
          <area.Component welcome={null} libraries={null} />
        </Launcher>
      )
    )
  }
  function group(side: Side) {
    const entries = layout[side]
    return (
      <menu
        id={side === 'start' ? 'statusbar-globals' : 'statusbar-locals'}
        className={
          'm-0 flex min-w-0 items-stretch p-0 ' +
          (editing ? 'overflow-x-auto' : '')
        }
      >
        {entries.map((p, i) => {
          const key = statusKey(p)
          const label = names.get(key)
          if (!label && !editing) return null
          const item = editing ? null : content(p, side)
          if (!editing && !item) return null
          const name = label ?? (p.kind === 'item' ? p.itemId : p.companionId)
          return (
            <li
              key={key}
              data-status-key={key}
              data-side={side}
              className={
                'flex shrink-0 items-stretch ' +
                (preview?.to.before === key
                  ? 'ring-2 ring-inset ring-primary'
                  : '')
              }
            >
              {editing ? (
                <button
                  type="button"
                  className={
                    control +
                    ' my-auto touch-none cursor-grab ' +
                    (removing === key ? 'line-through opacity-50' : '')
                  }
                  title="Drag to move. Click or press Delete to remove. Arrow keys reorder, Shift + arrow changes side."
                  aria-label={'Arrange ' + name}
                  onPointerDown={(e) => drag(e, p, true)}
                  onKeyDown={(e) => {
                    if (e.key === 'Delete' || e.key === 'Backspace') {
                      e.preventDefault()
                      commit(p)
                      return
                    }
                    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                    e.preventDefault()
                    const left = e.key === 'ArrowLeft'
                    if (e.shiftKey) commit(p, { side: left ? 'start' : 'end' })
                    else if (left && i > 0)
                      commit(p, { side, before: statusKey(entries[i - 1]) })
                    else if (!left && i + 1 < entries.length)
                      commit(p, {
                        side,
                        before: entries[i + 2] && statusKey(entries[i + 2]),
                      })
                  }}
                  onClick={() => commit(p)}
                >
                  <span className="max-w-36 truncate">{name}</span>
                  <CustomIcon name="close" className="h-3 w-3" aria-hidden />
                </button>
              ) : (
                item
              )}
            </li>
          )
        })}
      </menu>
    )
  }
  const badge = preview && present(preview.placement)
  return (
    <div
      ref={root}
      className="relative flex w-full min-w-0 items-stretch justify-between gap-1"
    >
      {group('start')}
      {editing && (
        <Popover className="flex shrink-0 items-center">
          <Popover.Button className={control + ' bg-primary/10'}>
            <CustomIcon name="plus" className="h-4 w-4" aria-hidden />
            Status items
          </Popover.Button>
          <Popover.Panel className="absolute bottom-full left-1/2 mb-2 flex max-h-[55vh] w-[min(21rem,94vw)] -translate-x-1/2 flex-col rounded-xl border b-4 bg-default p-2 text-default shadow-lg">
            <input
              autoFocus
              aria-label="Search status items"
              placeholder="Search status items"
              value={search}
              onChange={(e) => query(e.target.value)}
              className="m-0 min-w-0 rounded-md border b-4 bg-2 p-2 text-sm"
            />
            <div className="mt-1 overflow-auto">
              {available.map(({ placement: p, label }) => (
                <div key={statusKey(p)} className="flex items-center">
                  <button
                    type="button"
                    className={
                      control + ' min-w-0 flex-1 cursor-grab touch-none'
                    }
                    onPointerDown={(e) => drag(e, p, false)}
                    onClick={() => commit(p, { side: 'end' })}
                  >
                    <CustomIcon
                      name="sixDots"
                      className="h-4 w-4 shrink-0"
                      aria-hidden
                    />
                    <span className="truncate">{label}</span>
                  </button>
                  {sides.map((side) => (
                    <button
                      key={side}
                      type="button"
                      className={control}
                      aria-label={'Add ' + label + ' to ' + side}
                      onClick={() => commit(p, { side })}
                    >
                      {side}
                    </button>
                  ))}
                </div>
              ))}
              {!available.length && (
                <p className="p-3 text-center text-xs">
                  No more matching items
                </p>
              )}
            </div>
            <p className="p-1 text-xs text-2">
              Drag an item onto the bar. Click a pinned item to remove it.
            </p>
          </Popover.Panel>
        </Popover>
      )}
      {group('end')}
      {preview && (
        <div
          className={
            'pointer-events-none absolute bottom-full mb-1 flex items-center gap-1 rounded-lg bg-primary p-2 text-xs text-white ' +
            (preview.to.side === 'start' ? 'left-2' : 'right-2')
          }
        >
          {badge ? (
            <Badge value={badge} />
          ) : (
            names.get(statusKey(preview.placement))
          )}{' '}
          · {preview.to.side}
        </div>
      )}
    </div>
  )
}
