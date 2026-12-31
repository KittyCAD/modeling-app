import type { Expr } from '@src/lang/wasm'

export const fields = [
  { key: 'partNumber', label: 'Part number' },
  { key: 'description', label: 'Description' },
  { key: 'material', label: 'Material' },
  { key: 'supplier', label: 'Supplier reference' },
]

export type PartDetails = Map<string, string>

// Keep the opt-in convention limited to literal data. Other expressions can
// create geometry and still need normal quantity analysis.
export function readDetails(expr: Expr) {
  if (expr.type !== 'ObjectExpression') return
  const byImport = new Map<string, PartDetails>()
  for (const { key, value } of expr.properties) {
    if (value.type !== 'ObjectExpression' || byImport.has(key.name)) return
    const details = new Map<string, string>()
    for (const property of value.properties) {
      const field = property.key.name
      const text = property.value
      if (
        text.type !== 'Literal' ||
        typeof text.value !== 'string' ||
        !fields.some(({ key }) => key === field) ||
        details.has(field)
      )
        return
      if (text.value.trim()) details.set(field, text.value)
    }
    byImport.set(key.name, details)
  }
  return byImport
}
