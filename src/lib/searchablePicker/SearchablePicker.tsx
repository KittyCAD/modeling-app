import { Combobox } from '@headlessui/react'
import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import { noAutofillInputProps } from '@src/lib/autofill'
import {
  useLayoutEffect,
  useRef,
  useState,
  type PointerEventHandler,
  type RefObject,
  type CSSProperties,
} from 'react'
import { createPortal } from 'react-dom'

type PickerPlacement = 'header' | 'area' | 'inline'

const triggerStyle = {
  header: 'dark:bg-white/5 dark:hover:bg-white/10',
  area: 'dark:hover:bg-2',
  inline: 'dark:hover:bg-3',
}

export interface PickerOption {
  id: string
  label: string
  icon?: CustomIconName
  scope?: string
}

export interface PickerGroup {
  label: string
  options: readonly PickerOption[]
}

type GroupOptions = (options: readonly PickerOption[]) => PickerGroup[]

/** The caller owns the selection. Search text lasts only while the list is open. */
export function SearchablePicker({
  label,
  buttonLabel,
  value,
  options,
  groupOptions,
  footer,
  onChange,
  onLabelPointerDown,
  placement = 'header',
  fallbackLabel = '',
}: {
  label: string
  buttonLabel: string
  value: string
  options: readonly PickerOption[]
  groupOptions?: GroupOptions
  footer?: PickerGroup & { icon: CustomIconName; current?: string }
  placement?: PickerPlacement
  fallbackLabel?: string
  onChange: ((id: string) => void) | ((id: string) => 'continue' | undefined)
  onLabelPointerDown?: PointerEventHandler<HTMLInputElement>
}) {
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const openingMenu = useRef(false)
  const continuePicking = useRef(false)
  const [query, setQuery] = useState<string>()
  const selected = options.find((option) => option.id === value)
  const compact = placement !== 'header'
  const caption = selected?.label ?? fallbackLabel
  const icon = selected?.icon ?? (placement === 'area' ? 'layout' : undefined)
  const search = query?.trim().toLowerCase() ?? ''
  const filtered = options.filter((option) =>
    option.label.toLowerCase().includes(search)
  )

  return (
    <Combobox
      as="div"
      className={`relative text-sm text-default ${compact ? 'min-w-14 max-w-44' : 'w-28 shrink-0'}`}
      value={value}
      onChange={(id) => {
        // Headless UI selects the highlighted row on blur, even when opening the Area menu.
        if (openingMenu.current) return
        setQuery('')
        if (onChange(id) === 'continue') {
          continuePicking.current = true
        }
      }}
    >
      {({ open }) => (
        <>
          <div
            className={`group/picker relative flex h-7 items-center rounded-md bg-transparent hover:bg-black/5 app-motion:transition-colors app-motion:duration-150 focus-within:ring-1 focus-within:ring-primary ${triggerStyle[placement]} ${compact && open ? 'w-44 max-w-full' : ''}`}
          >
            <Combobox.Button
              ref={trigger}
              aria-label={buttonLabel}
              className="absolute inset-0 m-0 flex cursor-pointer items-center justify-between rounded-md border-0 bg-transparent px-1.5 text-2 hover:bg-transparent"
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => {
                if (open) {
                  event.preventDefault()
                  input.current?.select()
                }
                input.current?.focus({ preventScroll: true })
              }}
            >
              {open ? (
                <CustomIcon name="search" className="h-5 w-5" aria-hidden />
              ) : (
                icon && (
                  <CustomIcon name={icon} className="h-5 w-5" aria-hidden />
                )
              )}
              <CustomIcon
                name="caretDown"
                className={`ml-auto h-4 w-4 app-motion:transition-[opacity,transform] app-motion:duration-150 ${open ? 'rotate-180' : compact ? 'opacity-50 group-hover/picker:opacity-100 group-focus-within/picker:opacity-100' : ''}`}
                aria-hidden
              />
            </Combobox.Button>
            <Combobox.Input
              {...noAutofillInputProps}
              ref={input}
              onPointerDown={open ? undefined : onLabelPointerDown}
              aria-label={label}
              aria-description={open ? undefined : caption}
              displayValue={() => (query === undefined && !open ? caption : '')}
              placeholder={open ? `Search ${label.toLowerCase()}` : caption}
              className={`relative ${open || icon ? 'ml-7' : 'ml-2'} mr-6 ${compact ? 'flex-auto text-[13px] tracking-[-0.01em] [field-sizing:content]' : 'flex-1 text-sm'} h-full min-w-0 truncate border-0 bg-transparent p-0 font-medium text-default outline-none focus:ring-0 ${open ? 'cursor-text' : 'cursor-pointer select-none caret-transparent placeholder:text-default placeholder:opacity-100'}`}
              onMouseDown={(event) => {
                if (!open) event.preventDefault()
              }}
              onClick={() => {
                if (!open) trigger.current?.click()
              }}
              onFocus={() => {
                openingMenu.current = false
                setQuery('')
              }}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onBlur={(event) => {
                openingMenu.current =
                  placement === 'area' &&
                  !!event.relatedTarget?.closest('[role="menu"]')
                setQuery(undefined)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setQuery('')
              }}
            />
          </div>
          <ContinuePicking
            open={open}
            pending={continuePicking}
            trigger={trigger}
            input={input}
          />
          {open && (
            <Options
              trigger={trigger}
              input={input}
              placement={placement}
              options={options}
              filtered={filtered}
              groups={groupOptions?.(filtered)}
              footer={
                footer && {
                  ...footer,
                  options: footer.options.filter((option) =>
                    option.label.toLowerCase().includes(search)
                  ),
                }
              }
            />
          )}
        </>
      )}
    </Combobox>
  )
}

// Keyboard and pointer selections close at different times. Wait for the actual close.
function ContinuePicking({
  open,
  pending,
  trigger,
  input,
}: {
  open: boolean
  pending: RefObject<boolean>
  trigger: RefObject<HTMLButtonElement | null>
  input: RefObject<HTMLInputElement | null>
}) {
  useLayoutEffect(() => {
    if (open || !pending.current) return
    pending.current = false
    if (document.activeElement === input.current) trigger.current?.click()
  }, [open, pending, trigger, input])
  return null
}

/** Split panels clip overflow, so anchor the list to the trigger in viewport coordinates. */
function Options({
  trigger,
  placement,
  input,
  options,
  filtered,
  groups,
  footer,
}: {
  trigger: RefObject<HTMLButtonElement | null>
  placement: PickerPlacement
  input: RefObject<HTMLInputElement | null>
  options: readonly PickerOption[]
  filtered: readonly PickerOption[]
  groups?: PickerGroup[]
  footer?: PickerGroup & { icon: CustomIconName; current?: string }
}) {
  const panel = useRef<HTMLDivElement>(null)
  const wheeling = useRef(false)
  const grouped = Boolean(groups)
  const columns = groups?.length ?? 0
  const [position, setPosition] = useState<CSSProperties>({})
  useLayoutEffect(() => {
    const place = () => {
      const box = trigger.current?.getBoundingClientRect()
      if (!box) return
      const available = window.innerWidth - 16
      const visible = Math.min(
        columns,
        Math.max(1, Math.floor((available - 18) / 224))
      )
      const width = Math.min(visible ? visible * 224 + 18 : 208, available)
      const height = grouped ? 464 : 256
      const below = window.innerHeight - box.bottom
      const above = below < height + 14 && box.top > below
      setPosition({
        width,
        left: Math.max(
          8,
          Math.min(
            placement === 'header' ? box.right - width : box.left,
            window.innerWidth - width - 8
          )
        ),
        ...(above
          ? { bottom: window.innerHeight - box.top + 6 }
          : { top: box.bottom + 6 }),
        maxHeight: Math.min(height, (above ? box.top : below) - 14),
      })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [trigger, placement, columns, grouped])

  useLayoutEffect(() => {
    const node = panel.current
    if (!node || !grouped) return
    let travel = 0
    let last = 0
    function wheel(event: WheelEvent) {
      if (
        event.ctrlKey ||
        event.shiftKey ||
        Math.abs(event.deltaX) >= Math.abs(event.deltaY)
      )
        return
      event.preventDefault()
      const delta = event.deltaY
      if (event.timeStamp - last > 180 || travel * delta < 0) travel = 0
      last = event.timeStamp
      travel += delta
      if (
        event.deltaMode === WheelEvent.DOM_DELTA_PIXEL &&
        Math.abs(travel) < 32
      )
        return
      travel = 0
      wheeling.current = true
      // Keep Headless UI's active descendant, scrolling and Enter behavior in sync.
      input.current?.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: delta > 0 ? 'ArrowDown' : 'ArrowUp',
          bubbles: true,
          cancelable: true,
        })
      )
    }
    node.addEventListener('wheel', wheel, { passive: false })
    return () => node.removeEventListener('wheel', wheel)
  }, [grouped, input])

  function renderOption(option: PickerOption) {
    const current = option.id === footer?.current
    return (
      <Combobox.Option
        key={option.id}
        as="div"
        value={option.id}
        className={({ active }) =>
          `flex cursor-pointer select-none items-center gap-2 rounded-md px-2 py-1.5 ${groups ? 'scroll-mt-9 text-[13px] leading-5' : ''} ${active ? 'bg-3' : ''}`
        }
      >
        {({ selected }) => (
          <>
            {option.icon && (
              <CustomIcon
                name={option.icon}
                className="h-5 w-5 shrink-0 text-2"
                aria-hidden
              />
            )}
            <span
              className={`flex-1 truncate ${selected || current ? 'font-semibold' : ''}`}
            >
              {option.label}
            </span>
            {option.scope &&
              options.some(
                (other) =>
                  other.label === option.label && other.scope !== option.scope
              ) && (
                <span className="text-xs text-2 capitalize">
                  {option.scope}
                </span>
              )}
            {(selected || current) && (
              <CustomIcon
                name="checkmark"
                className="h-4 w-4 shrink-0 text-primary"
                aria-hidden
              />
            )}
          </>
        )}
      </Combobox.Option>
    )
  }

  return createPortal(
    <div
      ref={panel}
      style={position}
      className={`workspaceDropdown fixed z-50 flex flex-col border b-4 bg-default text-sm text-default shadow-lg ${groups ? 'rounded-xl p-2' : 'rounded-lg p-1'}`}
    >
      <Combobox.Options
        as="div"
        onMouseDown={(event) => {
          // Keep focus on the input while choosing an option in the portal.
          if (
            event.target instanceof Element &&
            event.target.closest('[role="option"]')
          )
            event.preventDefault()
        }}
        onPointerMove={() => {
          wheeling.current = false
        }}
        onClickCapture={(event) => {
          if (!wheeling.current || !event.detail) return
          wheeling.current = false
          const id = input.current?.getAttribute('aria-activedescendant')
          const active = id && document.getElementById(id)
          if (
            !active ||
            !(event.target instanceof Element) ||
            active.contains(event.target)
          )
            return
          // The wheel moves the highlight while the pointer stays over its original row.
          if (event.target.closest('[role="option"]')) {
            event.stopPropagation()
            active.click()
          }
        }}
        className="flex min-h-0 flex-col"
      >
        <div
          className={
            columns
              ? 'grid grid-flow-col auto-cols-[min(14rem,100%)] min-h-0 overflow-auto overscroll-contain'
              : 'min-h-0 overflow-y-auto'
          }
        >
          {groups
            ? groups.map((group) => (
                <div
                  key={group.label}
                  role="group"
                  aria-label={group.label}
                  className="min-w-0 px-1"
                >
                  <div
                    aria-hidden
                    className="sticky top-0 z-10 mb-1 border-b b-4 bg-default px-2 py-1.5 text-xs font-medium text-2"
                  >
                    {group.label}
                  </div>
                  {group.options.map(renderOption)}
                </div>
              ))
            : filtered.map(renderOption)}
        </div>
        {footer && footer.options.length > 0 && (
          <div
            role="group"
            aria-label={footer.label}
            className="mt-2 min-h-0 overflow-auto rounded-lg bg-primary/10 p-1"
          >
            <div
              aria-hidden
              className="flex items-center gap-1.5 px-2 py-1 text-xs font-medium"
            >
              <CustomIcon
                name={footer.icon}
                className="h-4 w-4 text-primary dark:text-inherit"
                aria-hidden
              />
              {footer.label}
            </div>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(14rem,100%),1fr))]">
              {footer.options.map(renderOption)}
            </div>
          </div>
        )}
        {!filtered.length && !footer?.options.length && (
          <div role="status" className="px-2 py-2 text-2">
            No matches
          </div>
        )}
      </Combobox.Options>
    </div>,
    document.body
  )
}
