import {
  autoUpdate,
  computePosition,
  flip,
  offset,
  shift,
} from '@floating-ui/dom'
import { Combobox, Portal } from '@headlessui/react'
import { useLayoutEffect, useRef, useState } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import { deliveryRegions, deliveryFieldError } from '@src/lib/manufacturing/api'
import { reportRejection } from '@src/lib/trap'

const states = Array.from(deliveryRegions, ([code, name]) => ({
  code,
  label: `${name} (${code})`,
}))

export function ShippingState({
  value,
  onChange,
}: {
  value: string
  onChange: (code: string) => void
}) {
  const [query, setQuery] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [panel, setPanel] = useState<HTMLElement | null>(null)
  const leaving = useRef(false)
  const search = query.trim().toLowerCase()
  const options = states.filter(
    ({ code, label }) =>
      label.toLowerCase().includes(search) ||
      (code === 'DC' && 'district of columbia'.includes(search))
  )
  // AR must lead Arizona when searching by postal code.
  const exact = search.toUpperCase()
  options.sort((a, b) => Number(b.code === exact) - Number(a.code === exact))

  useLayoutEffect(() => {
    input.current?.setCustomValidity(deliveryFieldError('state', value))
  }, [value])
  useLayoutEffect(() => {
    const anchor = input.current
    if (!anchor || !panel) return
    return autoUpdate(anchor, panel, () => {
      void computePosition(anchor, panel, {
        strategy: 'fixed',
        middleware: [offset(4), flip(), shift({ padding: 8 })],
      })
        .then(({ x, y }) => {
          Object.assign(panel.style, { left: x + 'px', top: y + 'px' })
        })
        .catch(reportRejection)
    })
  }, [panel])

  return (
    <Combobox
      as="div"
      className="flex min-w-0 flex-col gap-1"
      value={value}
      onChange={(code: string) => {
        // Headless UI selects the first match on blur or Tab, even for partial text.
        if (!leaving.current) onChange(code)
        setQuery('')
      }}
    >
      <Combobox.Label className="text-xs text-2">State</Combobox.Label>
      <div className="relative">
        <Combobox.Input
          ref={input}
          aria-required="true"
          placeholder="Select a state"
          autoComplete="off"
          displayValue={(code: string) =>
            states.find((state) => state.code === code)?.label ?? ''
          }
          onClick={(event) => {
            if (event.currentTarget.getAttribute('aria-expanded') === 'false')
              trigger.current?.click()
          }}
          onChange={(event) => {
            leaving.current = false
            setQuery(event.target.value)
            if (value) onChange('')
          }}
          onFocus={(event) => {
            leaving.current = false
            event.currentTarget.select()
          }}
          onKeyDownCapture={(event) => {
            leaving.current = event.key === 'Tab'
            if (event.key === 'Escape') setQuery('')
          }}
          onBlurCapture={(event) => {
            // Clicking a result moves focus into the panel before the option receives its click.
            if (panel?.contains(event.relatedTarget)) return
            leaving.current = true
            setQuery('')
          }}
        />
        <Combobox.Button
          ref={trigger}
          aria-label="Show states"
          className="absolute inset-y-0 right-0 flex items-center px-2 text-2"
          onClick={() => {
            leaving.current = false
          }}
        >
          <CustomIcon name="caretDown" className="size-4" aria-hidden />
        </Combobox.Button>
      </div>
      <Portal>
        <Combobox.Options
          ref={setPanel}
          className="studio-menu fixed z-50 max-h-52 w-56 overflow-y-auto p-1 text-sm"
        >
          {options.map(({ code, label }) => (
            <Combobox.Option
              key={code}
              value={code}
              className="cursor-pointer rounded-md px-2 py-1.5 ui-active:bg-3"
            >
              {label}
            </Combobox.Option>
          ))}
          {!options.length && (
            <li className="p-2 text-2">No matching states</li>
          )}
        </Combobox.Options>
      </Portal>
    </Combobox>
  )
}
