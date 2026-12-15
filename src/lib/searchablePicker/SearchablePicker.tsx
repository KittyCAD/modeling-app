import { Combobox } from '@headlessui/react'
import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import { noAutofillInputProps } from '@src/lib/autofill'
import { useRef, useState } from 'react'

export interface PickerOption {
  id: string
  label: string
  icon?: CustomIconName
}

/** The caller owns the selection. Search text lasts only while the list is open. */
export function SearchablePicker({
  label,
  buttonLabel,
  value,
  options,
  onChange,
}: {
  label: string
  buttonLabel: string
  value: string
  options: readonly PickerOption[]
  onChange: (id: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [query, setQuery] = useState('')
  const selected = options.find((option) => option.id === value)
  const search = query.trim().toLowerCase()
  const filtered = options.filter((option) =>
    option.label.toLowerCase().includes(search)
  )

  function selectText() {
    input.current?.focus({ preventScroll: true })
    input.current?.select()
  }

  return (
    <Combobox
      as="div"
      className="relative w-36 shrink-0 text-sm text-default"
      value={value}
      onChange={(id) => {
        setQuery('')
        onChange(id)
      }}
    >
      {({ open }) => (
        <>
          <div className="relative flex h-7 items-center rounded-md bg-default shadow-sm hover:bg-3/50 focus-within:ring-1 focus-within:ring-primary">
            <Combobox.Button
              ref={trigger}
              aria-label={buttonLabel}
              className="absolute inset-0 m-0 flex cursor-pointer items-center justify-between rounded-md border b-4 bg-transparent px-1.5 text-2 hover:bg-transparent"
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => {
                if (open) event.preventDefault()
                selectText()
              }}
            >
              <CustomIcon
                name={open ? 'search' : (selected?.icon ?? 'layout')}
                className="h-5 w-5"
                aria-hidden
              />
              <CustomIcon
                name="caretDown"
                className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`}
                aria-hidden
              />
            </Combobox.Button>
            <Combobox.Input
              {...noAutofillInputProps}
              ref={input}
              aria-label={label}
              displayValue={() => selected?.label ?? ''}
              placeholder={`Search ${label.toLowerCase()}`}
              className={`relative ml-7 mr-6 h-full min-w-0 flex-1 truncate border-0 bg-transparent p-0 text-sm font-medium text-default outline-none focus:ring-0 ${open ? 'cursor-text' : 'cursor-pointer'}`}
              onClick={() => {
                if (open) selectText()
                else trigger.current?.click()
              }}
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onBlur={() => setQuery('')}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setQuery('')
              }}
            />
          </div>
          <Combobox.Options className="absolute right-0 top-full z-50 mt-1.5 max-h-64 w-52 overflow-y-auto rounded-lg border b-4 bg-default p-1 shadow-lg">
            {filtered.map((option) => (
              <Combobox.Option
                key={option.id}
                value={option.id}
                className={({ active }) =>
                  `flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 ${active ? 'bg-3' : ''}`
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
          </Combobox.Options>
        </>
      )}
    </Combobox>
  )
}
