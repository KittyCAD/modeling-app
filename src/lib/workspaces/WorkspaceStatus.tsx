import styles from './WorkspaceStatus.module.css'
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
import type { StatusBarItemType } from '@src/lib/statusBar/statusBarTypes'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import {
  statusCandidates,
  type StatusDrop,
} from '@src/lib/workspaces/statusDrag'
import { useGesture } from '@src/lib/dragging/useGesture'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
import { statusChoices } from '@src/lib/workspaces/statusChoices'
import type { Arrangement } from '@src/lib/workspaces/layout'
import {
  type Presentation,
  type Companion,
} from '@src/lib/workspaces/registry/companions'
import { AreaMenuTarget } from '@src/lib/workspaces/AreaMenu'
import {
  placeStatus,
  populate,
  sides,
  statusKey,
  type StatusPlacement,
  type Side,
  type Destination,
} from '@src/lib/workspaces/status'

export interface StatusContext {
  tabId: string
  arrangement: Arrangement
  companions: readonly Companion[]
  areas: readonly AreaContribution[]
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
        <span className="rounded-full bg-3 px-1.5 text-xs text-default">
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

const sideLabel = { start: 'Left', end: 'Right' }
export function WorkspaceStatus({
  context,
  start,
  end,
  render,
}: {
  context: StatusContext
  start: StatusBarItemType[]
  end: StatusBarItemType[]
  render: (item: StatusBarItemType, side: Side) => ReactNode
}) {
  useSignals()
  const { arrangement: current, companions, areas, opening, editor } = context
  const editing = current.arranging.value
  const items = new Map([...start, ...end].map((item) => [item.id, item]))
  const config = current.statusBar.value
  const layout = populate(
    config,
    start.map((i) => i.id),
    end.map((i) => i.id)
  )
  const [preview, setPreview] = useState<StatusDrop>()
  const root = useRef<HTMLDivElement>(null)
  const [search, query] = useState('')
  const [removing, remove] = useState<string>()
  const begin = useGesture<StatusDrop | 'remove'>(editing ? config : undefined)
  const focusAfterMove = useRef<string | undefined>(undefined)
  const left = useRef<HTMLMenuElement>(null)
  const right = useRef<HTMLMenuElement>(null)
  useLayoutEffect(() => {
    if (!focusAfterMove.current) return
    for (const chip of root.current?.querySelectorAll<HTMLElement>(
      '[data-status-key]'
    ) ?? []) {
      if (chip.dataset.statusKey === focusAfterMove.current) {
        chip.querySelector('button')?.focus()
        break
      }
    }
    focusAfterMove.current = undefined
  }, [config])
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
    const bar = root.current?.getBoundingClientRect()
    const start = left.current
    const end = right.current
    if (!bar || !start || !end) return
    const chip = start.firstElementChild ?? end.firstElementChild
    const positions = statusCandidates(
      layout,
      p,
      {
        start: start.getBoundingClientRect(),
        end: end.getBoundingClientRect(),
      },
      chip?.getBoundingClientRect().width ?? 0
    )
    begin(e, {
      candidates(point) {
        if (existing && (point.y < bar.top || point.y > bar.bottom))
          return [{ key: 'remove', distance: 0, value: 'remove' }]
        return positions(point, {
          start: start.scrollLeft,
          end: end.scrollLeft,
        })
      },
      preview(result) {
        setPreview(result === 'remove' ? undefined : result)
        remove(result === 'remove' ? statusKey(p) : undefined)
      },
      clear() {
        setPreview(undefined)
        remove(undefined)
      },
      commit(result) {
        if (result === 'remove') commit(p)
        else if (result.next !== layout) current.setStatus(result.next)
      },
    })
  }
  for (const [itemId, item] of items)
    add(
      { kind: 'item', itemId },
      item.arrangement?.label ??
        ('label' in item && item.label
          ? item.label
          : itemId.split(':').pop()?.replaceAll(/[-_]/g, ' ') || 'Status item'),
      item.arrangement?.icon ?? ('icon' in item ? item.icon : undefined)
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
  useLayoutEffect(() => {
    current.statusChoices.value = [...choicesByKey.values()].map(
      ({ placement, label }) => ({ placement, label })
    )
    return () => {
      current.statusChoices.value = []
    }
  })
  const pinned = new Set([...layout.start, ...layout.end].map(statusKey))
  const available = [...choicesByKey.values()].filter(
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
          <area.Component />
        </Launcher>
      )
    )
  }
  function group(side: Side) {
    const entries = layout[side]
    const alignment = side === 'start' ? styles.start : styles.end
    return (
      <menu
        ref={side === 'start' ? left : right}
        id={side === 'start' ? 'statusbar-globals' : 'statusbar-locals'}
        className={
          'm-0 flex min-w-0 items-stretch p-0 ' +
          (editing ? styles.group : alignment)
        }
      >
        {entries.map((p, i) => {
          const key = statusKey(p)
          const choice = choicesByKey.get(key)
          if (!choice && !editing) return null
          const item = editing ? null : content(p, side)
          if (!editing && !item) return null
          const name = choice?.label ?? 'Unavailable item'
          const opposite = side === 'start' ? 'end' : 'start'
          return (
            <li
              key={key}
              data-status-key={key}
              className={
                (editing
                  ? 'flex items-center px-px '
                  : 'flex shrink-0 items-stretch ') +
                (preview?.to.side === side && preview.to.before === key
                  ? 'border-l-2 border-primary'
                  : preview?.to.side === side &&
                      !preview.to.before &&
                      i === entries.length - 1
                    ? 'border-r-2 border-primary'
                    : '')
              }
            >
              {editing ? (
                <Popover className="flex w-full min-w-0">
                  <Popover.Button
                    type="button"
                    className={
                      styles.chip +
                      ' m-0 flex h-6 w-full min-w-0 cursor-grab touch-none items-center justify-center gap-1 rounded-md border b-4 bg-transparent p-0 text-xs text-default hover:bg-3 focus-visible:outline-primary ui-open:bg-3 ' +
                      (removing === key ? 'line-through opacity-50' : '')
                    }
                    title={name + ' · Drag to move or click for options'}
                    aria-description="Arrow keys reorder. Shift plus an arrow changes sides. Delete removes."
                    aria-label={'Arrange ' + name}
                    onPointerDown={(e) => drag(e, p, true)}
                    onKeyDown={(e) => {
                      if (e.key === 'Delete' || e.key === 'Backspace') {
                        e.preventDefault()
                        commit(p)
                        return
                      }
                      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')
                        return
                      e.preventDefault()
                      const left = e.key === 'ArrowLeft'
                      if (e.shiftKey) {
                        const target = left ? 'start' : 'end'
                        if (side !== target) {
                          focusAfterMove.current = key
                          commit(p, { side: target })
                        }
                      } else if (left && i > 0)
                        commit(p, { side, before: statusKey(entries[i - 1]) })
                      else if (!left && i + 1 < entries.length)
                        commit(p, {
                          side,
                          before: entries[i + 2] && statusKey(entries[i + 2]),
                        })
                    }}
                  >
                    <CustomIcon
                      name={choice?.icon ?? 'questionMark'}
                      className="h-4 w-4 shrink-0"
                      aria-hidden
                    />
                    <span className="truncate">{name}</span>
                  </Popover.Button>
                  <Popover.Panel
                    focus
                    className={
                      'workspaceDropdown absolute bottom-full z-10 mb-2 w-48 rounded-xl border b-4 bg-default p-1 text-default shadow-lg ' +
                      (side === 'start' ? 'left-1' : 'right-1')
                    }
                  >
                    <div className="border-b b-4 px-2 py-1 text-xs font-medium">
                      {name}
                    </div>
                    <Popover.Button
                      className={control + ' w-full'}
                      onClick={() => commit(p, { side: opposite })}
                    >
                      <CustomIcon
                        name={side === 'start' ? 'arrowRight' : 'arrowLeft'}
                        className="h-4 w-4"
                        aria-hidden
                      />
                      Move to {sideLabel[opposite].toLowerCase()} side
                    </Popover.Button>
                    <Popover.Button
                      className={control + ' w-full'}
                      onClick={() => commit(p)}
                    >
                      <CustomIcon
                        name="close"
                        className="h-4 w-4"
                        aria-hidden
                      />
                      Remove from bar
                    </Popover.Button>
                  </Popover.Panel>
                </Popover>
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
      className={
        'relative w-full min-w-0 items-stretch gap-1 ' +
        (editing ? styles.arrange : 'flex justify-between')
      }
    >
      {group('start')}
      {editing && (
        <Popover className="flex shrink-0 items-center">
          <Popover.Button
            title="Add status item"
            aria-label="Add status item"
            onClick={() => query('')}
            className={control}
          >
            <CustomIcon name="plus" className="h-4 w-4" aria-hidden />
            <span className="hidden sm:inline">Add status item</span>
          </Popover.Button>
          <Popover.Panel className="workspaceDropdown absolute bottom-full left-1/2 mb-2 flex max-h-[55vh] w-[min(21rem,94vw)] -translate-x-1/2 flex-col rounded-xl border b-4 bg-default p-2 text-default shadow-lg">
            <input
              autoFocus
              aria-label="Search status items"
              placeholder="Search status items"
              value={search}
              onChange={(e) => query(e.target.value)}
              className="m-0 min-w-0 rounded-md border b-4 bg-2 p-2 text-sm"
            />
            <div className="mt-1 overflow-auto">
              {available.map(({ placement: p, label, icon }) => (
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
                      name={icon}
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
                      aria-label={
                        'Add ' + label + ' to ' + sideLabel[side].toLowerCase()
                      }
                      onClick={() => commit(p, { side })}
                    >
                      {sideLabel[side]}
                    </button>
                  ))}
                </div>
              ))}
              {!available.length && (
                <p className="p-3 text-center text-xs">
                  {search
                    ? 'No matching items'
                    : 'All available items are on the bar'}
                </p>
              )}
            </div>
            <p className="p-1 text-xs text-2">
              Drag onto the bar or choose a side. Click a pinned item for
              options.
            </p>
          </Popover.Panel>
        </Popover>
      )}
      {group('end')}
      {removing && (
        <div className="pointer-events-none absolute bottom-full left-1/2 mb-1 -translate-x-1/2 rounded-lg border b-4 bg-default px-3 py-2 text-xs text-default shadow-lg">
          Release to remove {choicesByKey.get(removing)?.label ?? 'item'}
        </div>
      )}
      {preview && (
        <div
          className={
            'pointer-events-none absolute bottom-full mb-1 flex items-center gap-1 rounded-lg border border-primary bg-default p-2 text-xs text-default ' +
            (preview.to.side === 'start' ? 'left-2' : 'right-2')
          }
        >
          {badge ? (
            <Badge value={badge} />
          ) : (
            choicesByKey.get(statusKey(preview.placement))?.label
          )}{' '}
          · {sideLabel[preview.to.side]}
        </div>
      )}
    </div>
  )
}
