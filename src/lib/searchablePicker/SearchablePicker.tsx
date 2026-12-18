import { Combobox } from '@headlessui/react'
import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import { noAutofillInputProps } from '@src/lib/autofill'
import {
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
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

/** The caller owns the selection. Search text lasts only while the list is open. */
export function SearchablePicker({
  label,
  buttonLabel,
  value,
  options,
  onChange,
  onLabelPointerDown,
  placement = 'header',
  fallbackLabel = '',
  footer,
}: {
  label: string
  buttonLabel: string
  value: string
  options: readonly PickerOption[]
  placement?: PickerPlacement
  fallbackLabel?: string
  footer?: ReactNode
  onChange: (id: string) => void
  onLabelPointerDown?: PointerEventHandler<HTMLInputElement>
}) {
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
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
        setQuery('')
        onChange(id)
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
              onFocus={() => setQuery('')}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onBlur={() => setQuery(undefined)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setQuery('')
              }}
            />
          </div>
          {open && (
            <Options trigger={trigger} placement={placement} footer={footer}>
              {filtered.map((option) => (
                <Combobox.Option
                  key={option.id}
                  value={option.id}
                  className={({ active }) =>
                    `flex cursor-pointer select-none items-center gap-2 rounded-md px-2 py-1.5 ${active ? 'bg-3' : ''}`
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
                        className={`flex-1 truncate ${selected ? 'font-semibold' : ''}`}
                      >
                        {option.label}
                      </span>
                      {option.scope &&
                        options.some(
                          (other) =>
                            other.label === option.label &&
                            other.scope !== option.scope
                        ) && (
                          <span className="text-xs text-2 capitalize">
                            {option.scope}
                          </span>
                        )}
                      {selected && (
                        <CustomIcon
                          name="checkmark"
                          className="h-4 w-4 shrink-0 text-primary"
                          aria-hidden
                        />
                      )}
                    </>
                  )}
                </Combobox.Option>
              ))}
              {!filtered.length && (
                <li role="status" className="px-2 py-2 text-2">
                  No matches
                </li>
              )}
            </Options>
          )}
        </>
      )}
    </Combobox>
  )
}

/** Split panels clip overflow, so anchor the list to the trigger in viewport coordinates. */
function Options({
  trigger,
  placement,
  children,
  footer,
}: {
  trigger: RefObject<HTMLButtonElement | null>
  placement: PickerPlacement
  children: ReactNode
  footer?: ReactNode
}) {
  const [position, setPosition] = useState<CSSProperties>({})
  useLayoutEffect(() => {
    const place = () => {
      const box = trigger.current?.getBoundingClientRect()
      if (!box) return
      const width = Math.min(208, window.innerWidth - 16)
      const below = window.innerHeight - box.bottom
      const above = below < 270 && box.top > below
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
        maxHeight: Math.min(256, (above ? box.top : below) - 14),
      })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [trigger, placement])
  return createPortal(
    <div
      style={position}
      className="workspaceDropdown fixed z-50 flex flex-col rounded-lg border b-4 bg-default p-1 text-sm text-default shadow-lg"
    >
      <Combobox.Options className="min-h-0 overflow-y-auto">
        {children}
      </Combobox.Options>
      {footer && (
        <div className="mt-1 shrink-0 border-t b-4 pt-1">{footer}</div>
      )}
    </div>,
    document.body
  )
}
