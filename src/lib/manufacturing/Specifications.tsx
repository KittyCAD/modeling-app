import type { ChangeEvent } from 'react'
import type { FactoryOptions } from '@src/lib/manufacturing/api'
import { type PartFields, notesRequirement } from '@src/lib/manufacturing/draft'

export function Specifications({
  catalog,
  fields,
  onChange,
}: {
  catalog: FactoryOptions
  fields: PartFields
  onChange: (fields: PartFields) => void
}) {
  const requirement = notesRequirement(fields)

  function input(name: keyof PartFields) {
    return {
      name,
      value: fields[name],
      onChange: (
        event: ChangeEvent<
          HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
        >
      ) => onChange({ ...fields, [name]: event.currentTarget.value }),
    }
  }

  function choice(
    name: 'material' | 'finish',
    label: string,
    options: string[]
  ) {
    const value = fields[name]
    return (
      <label>
        {label}
        <select required {...input(name)}>
          <option disabled value="">
            Select {name}
          </option>
          {value && !options.includes(value) && (
            <option disabled value={value}>
              {value} (unavailable)
            </option>
          )}
          {options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>
    )
  }

  return (
    <>
      {choice('material', 'Material', catalog.materials)}
      {choice('finish', 'Finish', catalog.finishes)}
      <label>
        Quantity
        <input required type="number" min={1} step={1} {...input('quantity')} />
      </label>
      <label>
        {requirement ? 'Notes (required)' : 'Notes (optional)'}
        <textarea
          required={!!requirement}
          ref={(field) => {
            field?.setCustomValidity(fields.notes.trim() ? '' : requirement)
          }}
          {...input('notes')}
          rows={1}
          placeholder="Tolerances, special requests…"
        />
      </label>
    </>
  )
}
