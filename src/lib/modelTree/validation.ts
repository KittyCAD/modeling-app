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

export function validateLabel(value: string, field: 'name' | 'tag' = 'name') {
  requireIfc(
    Array.from(value).length <= 255,
    `IFC ${field}s must be 255 characters or fewer.`
  )
}

export type PropertyValue = string | number | boolean

// Compare decimal values across spelling differences such as .10 and 1e-1.
function decimalKey(text: string) {
  const [mantissa, exponent = '0'] = text.split(/e/i)
  const [whole, fraction = ''] = mantissa.replace(/^[+-]/, '').split('.')
  const digits = (whole + fraction).replace(/^0+/, '')
  if (!digits) {
    return '0'
  }
  const significant = digits.replace(/0+$/, '')
  const power =
    Number(exponent) - fraction.length + digits.length - significant.length
  return `${significant}e${power}`
}

export function editProperty(
  value: string,
  previous?: PropertyValue
): PropertyValue {
  const input = value.trim()
  if (typeof previous === 'number') {
    const number = Number(input)
    requireIfc(
      /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(input) &&
        Number.isFinite(number),
      'Enter a finite number.'
    )
    requireIfc(
      decimalKey(input) === decimalKey(String(number)),
      'Enter a number that can be stored without losing precision.'
    )
    return number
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
