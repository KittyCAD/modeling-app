import { Combobox } from '@headlessui/react'
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type RefObject,
} from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import { noAutofillInputProps } from '@src/lib/autofill'
import {
  AnchoredPickerPanel,
  PickerPanel,
  pickerWidth,
} from '@src/lib/searchablePicker/SearchablePicker'
import { areaPickerGroups } from '@src/lib/workspaces/areaPickerGroups'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
import styles from './ArrangeBar.module.css'

type AreaChoices = {
  areas: readonly AreaContribution[]
  onAdd: (type: AreaContribution) => void
}

type Placement =
  | { trigger: RefObject<HTMLButtonElement | null>; close: () => void }
  | {
      available: number
      onDrag: (event: PointerEvent<HTMLElement>, type: AreaContribution) => void
    }

export function AddAreaMenu({
  areas,
  label = 'Search Areas',
  search,
  onAdd,
  ...placement
}: AreaChoices &
  Placement & { label?: string; search: RefObject<HTMLInputElement | null> }) {
  const id = useId()
  const [query, setQuery] = useState('')
  const filter = query.trim().toLowerCase()
  const filtered = areas.filter((a) =>
    (a.label + ' ' + a.scope).toLowerCase().includes(filter)
  )
  const groups = areaPickerGroups(filtered)
  const panel = {
    className: styles.panel,
    alwaysOpen: true,
    input: search,
    options: areas,
    filtered,
    groups,
    children: (
      <label htmlFor={id}>
        <CustomIcon name="search" className="h-4 w-4" aria-hidden />
        <Combobox.Input
          {...noAutofillInputProps}
          id={id}
          ref={search}
          aria-label={label}
          placeholder={label}
          onFocus={(event) => {
            event.currentTarget.dispatchEvent(
              new KeyboardEvent('keydown', {
                key: 'ArrowDown',
                bubbles: true,
                cancelable: true,
              })
            )
          }}
          onChange={(event) => setQuery(event.currentTarget.value)}
          onBlur={'close' in placement ? placement.close : undefined}
          onKeyDownCapture={(event) => {
            // Tab leaves the picker without accepting the highlighted option.
            if (event.key === 'Tab') event.stopPropagation()
            if (event.key === 'Escape' && 'trigger' in placement) {
              event.preventDefault()
              event.stopPropagation()
              placement.trigger.current?.focus({ preventScroll: true })
            }
          }}
        />
      </label>
    ),
  }
  return (
    <Combobox
      nullable
      value={null}
      onChange={(id: string | null) => {
        const type = areas.find((area) => area.id === id)
        if (type) onAdd(type)
      }}
    >
      {'trigger' in placement ? (
        <AnchoredPickerPanel
          {...panel}
          trigger={placement.trigger}
          placement="area"
        />
      ) : (
        <PickerPanel
          {...panel}
          style={{
            width: pickerWidth(Math.max(groups.length, 1), placement.available),
          }}
          onOptionPointerDown={(event, id) => {
            if (
              event.pointerType === 'touch' &&
              !(
                event.target instanceof Element &&
                event.target.closest('[data-grip]')
              )
            )
              return
            const type = areas.find((area) => area.id === id)
            if (type) placement.onDrag(event, type)
          }}
        />
      )}
    </Combobox>
  )
}

export function EmptyAreaPicker({ areas, onAdd }: AreaChoices) {
  const trigger = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    if (open) search.current?.focus({ preventScroll: true })
  }, [open])
  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-label="Add Area"
        title="Add Area"
        aria-haspopup="listbox"
        className="m-0 flex h-7 items-center gap-1 whitespace-nowrap rounded border-0 bg-transparent px-1.5 text-xs hover:bg-3 focus-visible:outline focus-visible:outline-primary"
        onMouseDown={(event) => {
          if (open) event.preventDefault()
        }}
        onClick={() => setOpen(!open)}
      >
        <CustomIcon name="plus" className="h-4 w-4" aria-hidden />
        <span>Add Area</span>
      </button>
      {open && (
        <AddAreaMenu
          areas={areas}
          search={search}
          trigger={trigger}
          close={() => setOpen(false)}
          onAdd={onAdd}
        />
      )}
    </>
  )
}
