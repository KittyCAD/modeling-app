import type { ChangeEvent } from 'react'
import type { FactoryOptions } from '@src/lib/manufacturing/api'
import type { PartFields } from '@src/lib/manufacturing/draft'

export function Specifications({
  catalog,
  input,
}: {
  catalog: FactoryOptions
  input: (name: keyof PartFields) => {
    name: string
    value: string
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => void
  }
}) {
  const material = input('material')
  const finish = input('finish')
  return (
    <>
      <label>
        Material
        <select required {...material}>
          <option disabled value="">
            Select material
          </option>
          {material.value && !catalog.materials.includes(material.value) && (
            <option disabled value={material.value}>
              {material.value} (unavailable)
            </option>
          )}
          {catalog.materials.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Finish
        <select required {...finish}>
          <option disabled value="">
            Select finish
          </option>
          {finish.value && !catalog.finishes.includes(finish.value) && (
            <option disabled value={finish.value}>
              {finish.value} (unavailable)
            </option>
          )}
          {catalog.finishes.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Quantity
        <input required type="number" min={1} step={1} {...input('quantity')} />
      </label>
    </>
  )
}
