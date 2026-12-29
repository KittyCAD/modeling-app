/** Parsing stops at the first invalid field. The executor or form displays the diagnostic. */
export function requireIfc(
  condition: unknown,
  message: string
): asserts condition {
  if (!condition) {
    // eslint-disable-next-line suggest-no-throw/suggest-no-throw -- The tree and property form catch validation errors and display them inline.
    throw new Error(message)
  }
}

export function validateLabel(value: string) {
  requireIfc(
    Array.from(value).length <= 255,
    'IFC names must be 255 characters or fewer.'
  )
}

export type PropertyValue = string | number | boolean

export function editProperty(
  value: string,
  previous?: PropertyValue
): PropertyValue {
  const input = value.trim()
  if (typeof previous === 'number') {
    requireIfc(
      /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(input) &&
        Number.isFinite(Number(input)),
      'Enter a finite number.'
    )
    return Number(input)
  }
  if (typeof previous === 'boolean') {
    requireIfc(input === 'true' || input === 'false', 'Enter true or false.')
    return input === 'true'
  }
  return value
}

export function propertiesFromPairs(pairs: [string, PropertyValue][]) {
  const properties: Record<string, PropertyValue> = Object.create(null)
  for (const [name, value] of pairs) {
    const key = name.trim()
    requireIfc(key, 'Give each property a name.')
    validateLabel(key)
    requireIfc(
      key !== 'EquipmentTag' && key !== 'AssemblyPath' && key !== 'KclSourceId',
      `Reserved IFC property ${key}`
    )
    requireIfc(!Object.hasOwn(properties, key), `Duplicate property ${key}`)
    properties[key] = value
  }
  return properties
}
