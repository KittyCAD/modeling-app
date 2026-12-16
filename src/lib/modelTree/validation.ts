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

export function propertiesFromPairs(pairs: [string, string][]) {
  const properties: Record<string, string> = Object.create(null)
  for (const [name, value] of pairs) {
    const key = name.trim()
    requireIfc(key, 'Give each property a name.')
    requireIfc(
      key !== 'EquipmentTag' && key !== 'AssemblyPath',
      'Reserved IFC property ' + key
    )
    requireIfc(!Object.hasOwn(properties, key), 'Duplicate property ' + key)
    properties[key] = value
  }
  return properties
}
