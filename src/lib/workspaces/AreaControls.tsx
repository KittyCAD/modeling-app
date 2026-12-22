import type { ResizeHandle } from '@src/lib/workspaces/areaResize'
import type { Point } from '@src/lib/dragging/gesture'
import { autoUpdate } from '@floating-ui/dom'
import { Menu, Portal } from '@headlessui/react'
import { CustomIcon } from '@src/components/CustomIcon'
import { clearArea, empty } from '@src/lib/workspaces/geometry'
import {
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
  type PointerEvent,
  type MouseEventHandler,
} from 'react'
import type { LayoutLeaf, Layout } from '@src/lib/workspaces/layout'
import {
  edges,
  insertArea,
  duplicateArea,
  removeArea,
  type Destination,
} from '@src/lib/workspaces/layoutEdits'

export type Editing = {
  pins: (item: LayoutLeaf) => { label: string; run: () => void }[]
  resize: (
    item: LayoutLeaf,
    handle: ResizeHandle,
    dx: number,
    dy: number
  ) => void
  track: (point?: Point) => void
  start: (
    event: PointerEvent<HTMLElement>,
    item: LayoutLeaf,
    resize?: ResizeHandle
  ) => void
  root: Layout
  update: (layout: Layout) => void
  source?: string
  pick: (id?: string) => void
  drop: (target: string, edge: Destination) => void
  arranging: boolean
  hasOtherArea: boolean
}

const control =
  'm-0 grid h-7 w-7 shrink-0 place-items-center rounded border-0 bg-transparent p-0 text-2 hover:bg-3 focus-visible:outline focus-visible:outline-primary'

type MenuPoint = { x: number; y: number }
export type AreaMenuHandle = { openAt: (point?: MenuPoint) => void }

function SplitIcon({ below, space }: { below?: boolean; space?: boolean }) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      className={below ? 'rotate-90' : undefined}
      aria-hidden
    >
      <rect x="2" y="2" width="6" height="16" rx="1.25" />
      <rect
        x="12"
        y="2"
        width="6"
        height="16"
        rx="1.25"
        strokeDasharray={space ? '2 1.5' : undefined}
        fill={space ? 'none' : 'currentColor'}
        fillOpacity="0.25"
      />
    </svg>
  )
}

export function RemoveSpaceButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label="Remove space"
      title="Remove space"
      className={control}
      onClick={onClick}
    >
      <CustomIcon
        name="close"
        viewBox="4 4 12 12"
        className="h-4 w-4"
        aria-hidden
      />
    </button>
  )
}

const pinIcon = (
  <svg
    viewBox="0 0 20 20"
    stroke="currentColor"
    strokeWidth="1.5"
    fill="none"
    strokeLinejoin="round"
    aria-hidden
  >
    <path d="M7 2h6l-1 6 3 3v1H5v-1l3-3zM10 12v6" />
  </svg>
)

const spaceIcon = (
  <svg
    viewBox="0 0 20 20"
    stroke="currentColor"
    strokeWidth="1.5"
    fill="none"
    aria-hidden
  >
    <rect x="2" y="2" width="16" height="16" rx="3" strokeDasharray="3 2" />
  </svg>
)

const separator = (
  <div aria-hidden className="mx-1 my-1 shrink-0 border-t b-4" />
)

export function AreaControls({
  ref,
  edit,
  item,
  label,
}: {
  edit: Editing
  item: LayoutLeaf
  label: string
  ref?: Ref<AreaMenuHandle>
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const [panel, setPanel] = useState<HTMLElement | null>(null)
  const [point, setPoint] = useState<MenuPoint>()
  const { arranging } = edit
  const keyboardMove = useRef(false)

  function focusTrigger() {
    const button = trigger.current
    const target = button?.hidden
      ? button
          .closest('header')
          ?.querySelector<HTMLInputElement>('[role="combobox"]')
      : button
    target?.focus({ preventScroll: true })
  }

  useLayoutEffect(() => {
    if (!keyboardMove.current) return
    if (edit.source !== item.id) {
      keyboardMove.current = false
      focusTrigger()
      return
    }
    trigger.current
      ?.closest('[data-layout-surface]')
      ?.querySelector<HTMLButtonElement>('[data-move-target]')
      ?.focus({ preventScroll: true })
  }, [edit.source, item.id])

  useLayoutEffect(() => {
    const button = trigger.current
    const anchor = arranging ? button : button?.closest('header')
    if (!panel || !anchor) return
    return autoUpdate(anchor, panel, () => {
      const box = anchor.getBoundingClientRect()
      const left =
        point?.x ?? (arranging ? box.right - panel.offsetWidth : box.left)
      const gap = 4
      const top = Math.min(point?.y ?? box.top, innerHeight)
      const bottom = Math.max(point?.y ?? box.bottom, 0)
      const above = top - 2 * gap
      const below = innerHeight - bottom - 2 * gap
      const height =
        panel.scrollHeight + panel.offsetHeight - panel.clientHeight
      const flip = height > below && above > below
      panel.style.maxHeight = Math.max(0, flip ? above : below) + 'px'
      panel.style.left =
        Math.max(gap, Math.min(left, innerWidth - panel.offsetWidth - gap)) +
        'px'
      panel.style.top =
        (flip ? top - panel.offsetHeight - gap : bottom + gap) + 'px'
    })
  }, [panel, point, arranging])

  useImperativeHandle(ref, () => ({
    openAt(at) {
      const button = trigger.current
      if (!button) return
      if (button.getAttribute('aria-expanded') !== 'true') button.click()
      setPoint(at)
    },
  }))
  const action = (
    text: string,
    icon: ReactNode,
    run: MouseEventHandler<HTMLButtonElement>
  ) => (
    <Menu.Item key={text}>
      <button
        type="button"
        className="menuButton min-h-8 shrink-0 justify-start gap-2.5 text-[13px] leading-5 hover:bg-transparent [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-2"
        onClick={run}
      >
        {icon}
        {text}
      </button>
    </Menu.Item>
  )
  const pins = edit.pins(item)
  return (
    <Menu>
      {({ close }) => (
        <>
          <Menu.Button
            ref={trigger}
            hidden={!arranging}
            aria-label={'Arrange ' + label}
            title="Area options"
            className={arranging ? control : 'hidden'}
            onClick={() => setPoint(undefined)}
            onKeyDown={() => setPoint(undefined)}
          >
            <CustomIcon name="layout" className="h-4 w-4" aria-hidden />
          </Menu.Button>
          <Portal>
            <Menu.Items
              ref={setPanel}
              onBlur={(event) => {
                // A pending combobox focus can run after Shift+F10 opens this menu.
                const menu = event.currentTarget
                const next = event.relatedTarget
                if (
                  next instanceof HTMLInputElement &&
                  trigger.current?.closest('header')?.contains(next)
                ) {
                  requestAnimationFrame(() => {
                    if (menu.isConnected && document.activeElement === next)
                      menu.focus({ preventScroll: true })
                  })
                }
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && !arranging) {
                  event.preventDefault()
                  event.stopPropagation()
                  close()
                  focusTrigger()
                }
              }}
              className="studio-menu studio-menu-neutral fixed z-50 flex w-[16.5rem] max-w-[calc(100vw-8px)] flex-col overflow-y-auto overscroll-contain p-1 text-sm outline-none"
            >
              {edit.hasOtherArea &&
                action(
                  'Move or swap…',
                  <CustomIcon name="move" aria-hidden />,
                  (event) => {
                    keyboardMove.current = event.detail === 0
                    edit.pick(item.id)
                  }
                )}
              {pins.map((pin) => action(pin.label, pinIcon, pin.run))}
              {(edit.hasOtherArea || pins.length > 0) && separator}
              {action('Duplicate to right', <SplitIcon />, () =>
                edit.update(duplicateArea(edit.root, item.id, 'right'))
              )}
              {action('Duplicate below', <SplitIcon below />, () =>
                edit.update(duplicateArea(edit.root, item.id, 'below'))
              )}
              {arranging && (
                <>
                  {separator}
                  {action('Insert space to right', <SplitIcon space />, () =>
                    edit.update(
                      insertArea(edit.root, item.id, empty(), 'right')
                    )
                  )}
                  {action('Insert space below', <SplitIcon below space />, () =>
                    edit.update(
                      insertArea(edit.root, item.id, empty(), 'below')
                    )
                  )}
                  {action('Replace with empty space', spaceIcon, () =>
                    edit.update(clearArea(edit.root, item.id))
                  )}
                </>
              )}
              {edit.hasOtherArea && (
                <>
                  {separator}
                  {action(
                    'Close Area',
                    <CustomIcon name="close" viewBox="4 4 12 12" aria-hidden />,
                    () => edit.update(removeArea(edit.root, item.id))
                  )}
                </>
              )}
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
            'pointer-events-none absolute border border-primary/60 bg-primary/[0.07] ' +
            preview[over]
          }
        />
      )}
      {([...edges, 'swap'] as const).map((edge) => (
        <button
          key={edge}
          data-move-target=""
          type="button"
          className={
            'absolute m-0 grid place-items-center overflow-hidden rounded border-0 bg-transparent p-0 hover:bg-primary/5 focus-visible:outline focus-visible:outline-primary ' +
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
