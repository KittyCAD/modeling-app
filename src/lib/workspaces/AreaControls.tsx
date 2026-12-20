import type { Point } from '@src/lib/dragging/gesture'
import { Menu, Portal } from '@headlessui/react'
import { CustomIcon } from '@src/components/CustomIcon'
import { clearArea, empty, emptyId } from '@src/lib/workspaces/geometry'
import {
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
  type PointerEvent,
} from 'react'
import type { LayoutLeaf, Layout } from '@src/lib/workspaces/layout'
import { leaves } from '@src/lib/workspaces/layout'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
import {
  edges,
  insertArea,
  changeType,
  duplicateArea,
  removeArea,
  type Destination,
} from '@src/lib/workspaces/layoutEdits'

export type Editing = {
  reveal?: boolean
  pins: (item: LayoutLeaf) => { label: string; run: () => void }[]
  track: (point?: Point) => void
  start: (
    event: PointerEvent<HTMLElement>,
    item: LayoutLeaf,
    resize?: boolean
  ) => void
  root: Layout
  update: (layout: Layout) => void
  source?: string
  pick: (id?: string) => void
  drop: (target: string, edge: Destination) => void
  arranging: boolean
}

const control =
  'm-0 grid h-7 w-7 shrink-0 place-items-center rounded border-0 bg-transparent p-0 text-2 hover:bg-3 focus-visible:outline focus-visible:outline-primary'
export function MoveHandle({
  edit,
  item,
  label,
}: {
  edit: Editing
  item: LayoutLeaf
  label: string
}) {
  return (
    <button
      type="button"
      onPointerDown={(e) => edit.start(e, item)}
      className={control + ' touch-none cursor-grab aria-pressed:bg-primary/20'}
      aria-pressed={edit.source === item.id}
      title={'Move ' + label}
      aria-label={'Move ' + label}
      onClick={() => edit.pick(edit.source === item.id ? undefined : item.id)}
    >
      <svg aria-hidden width="16" height="16" fill="currentColor">
        {[4, 8, 12].flatMap((y) =>
          [6, 10].map((x) => <circle key={x + ',' + y} cx={x} cy={y} r="1.2" />)
        )}
      </svg>
    </button>
  )
}

export type AreaMenuHandle = { openAt: (x: number, y: number) => void }

export function AreaControls({
  ref,
  edit,
  item,
  label,
  areas,
}: {
  edit: Editing
  item: LayoutLeaf
  label: string
  areas: readonly AreaContribution[]
  ref?: Ref<AreaMenuHandle>
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const [position, setPosition] = useState({ left: 0, top: 0 })
  const direct = item.areaId === emptyId || edit.arranging
  function positionAt(x: number, y: number) {
    setPosition({
      left: Math.max(4, Math.min(innerWidth - 228, x)),
      top: Math.max(4, Math.min(innerHeight - 324, y)),
    })
  }
  useImperativeHandle(ref, () => ({
    openAt(x, y) {
      const button = trigger.current
      if (!button) return
      if (button.getAttribute('aria-expanded') !== 'true') button.click()
      positionAt(x, y)
    },
  }))
  const action = (text: string, run: () => void) => (
    <Menu.Item key={text}>
      <button
        type="button"
        className="menuButton ui-active:bg-primary/15"
        onClick={run}
      >
        {text}
      </button>
    </Menu.Item>
  )
  return (
    <Menu>
      {({ close }) => (
        <>
          <Menu.Button
            ref={trigger}
            hidden={!direct}
            aria-label={
              item.areaId === emptyId ? 'Add Area' : 'Arrange ' + label
            }
            title="Area options"
            className={
              item.areaId === emptyId
                ? 'm-0 flex items-center gap-1 rounded border border-dashed b-4 bg-default p-2 text-xs hover:bg-3'
                : direct
                  ? control
                  : 'hidden'
            }
            onClick={() => {
              const box = trigger.current?.getBoundingClientRect()
              if (box) positionAt(box.left, box.bottom + 4)
            }}
          >
            {item.areaId === emptyId ? (
              <>
                <CustomIcon name="plus" className="h-4 w-4" aria-hidden />
                Add Area
              </>
            ) : (
              <CustomIcon name="layout" className="h-4 w-4" aria-hidden />
            )}
          </Menu.Button>
          <Portal>
            <Menu.Items
              style={position}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && !direct) {
                  event.preventDefault()
                  event.stopPropagation()
                  close()
                  trigger.current
                    ?.closest('header')
                    ?.querySelector<HTMLInputElement>('[role="combobox"]')
                    ?.focus()
                }
              }}
              className="workspaceDropdown fixed z-50 flex max-h-[min(20rem,90vh)] w-56 flex-col overflow-y-auto rounded-lg border b-4 bg-default p-1 text-sm text-default shadow-lg"
            >
              {item.areaId !== emptyId &&
                action('Move or swap', () => edit.pick(item.id))}
              {edit.pins(item).map((pin) => action(pin.label, pin.run))}
              {action('Duplicate to right', () =>
                edit.update(duplicateArea(edit.root, item.id, 'right'))
              )}
              {action('Split below', () =>
                edit.update(duplicateArea(edit.root, item.id, 'below'))
              )}
              {action('Add space to right', () =>
                edit.update(insertArea(edit.root, item.id, empty(), 'right'))
              )}
              {action('Add space below', () =>
                edit.update(insertArea(edit.root, item.id, empty(), 'below'))
              )}
              {item.areaId !== emptyId &&
                action('Clear Area', () =>
                  edit.update(clearArea(edit.root, item.id))
                )}
              {leaves(edit.root).length > 1 &&
                action('Remove Area', () =>
                  edit.update(removeArea(edit.root, item.id))
                )}
              {(['global', 'project', 'file'] as const)
                .filter(
                  (scope) =>
                    (item.areaId === emptyId || scope !== item.scope) &&
                    areas.some((a) => a.scope === scope)
                )
                .map((scope) => (
                  <div
                    key={scope}
                    className="mt-1 flex flex-col border-t b-4 pt-1"
                  >
                    <span className="px-2 py-1 text-xs capitalize text-2">
                      {scope}
                    </span>
                    {areas
                      .filter((a) => a.scope === scope)
                      .map((a) =>
                        action(a.label, () =>
                          edit.update(
                            changeType(edit.root, item.id, {
                              scope,
                              areaId: a.id,
                            })
                          )
                        )
                      )}
                  </div>
                ))}
            </Menu.Items>
          </Portal>
        </>
      )}
    </Menu>
  )
}

export function Targets({
  item,
  edit,
  label,
}: {
  item: LayoutLeaf
  edit: Editing
  label: string
}) {
  const [over, setOver] = useState<Destination>()
  const positions = {
    left: 'left-0 top-1/4 h-1/2 w-1/4',
    right: 'right-0 top-1/4 h-1/2 w-1/4',
    above: 'top-0 inset-x-0 h-1/4',
    below: 'bottom-0 inset-x-0 h-1/4',
    swap: 'inset-1/4',
  }
  const preview = {
    left: 'inset-y-0 left-0 w-1/2',
    right: 'inset-y-0 right-0 w-1/2',
    above: 'inset-x-0 top-0 h-1/2',
    below: 'inset-x-0 bottom-0 h-1/2',
    swap: 'inset-0',
  }
  return (
    <div className="absolute inset-0 z-30 bg-default/70">
      {over && (
        <div
          className={
            'pointer-events-none absolute border border-primary bg-primary/20 ' +
            preview[over]
          }
        />
      )}
      {([...edges, 'swap'] as const).map((edge) => (
        <button
          key={edge}
          type="button"
          className={
            'absolute m-0 grid place-items-center overflow-hidden rounded border-0 bg-transparent p-0 hover:bg-primary/10 focus-visible:outline focus-visible:outline-primary ' +
            positions[edge]
          }
          aria-label={edge + ' ' + label}
          onFocus={() => setOver(edge)}
          onMouseEnter={() => setOver(edge)}
          onMouseLeave={() => setOver(undefined)}
          onClick={() => edit.drop(item.id, edge)}
        >
          <span className="pointer-events-none max-w-full truncate rounded-md border b-4 bg-default px-2.5 py-1 text-xs font-medium capitalize shadow-sm">
            {edge}
          </span>
        </button>
      ))}
    </div>
  )
}
