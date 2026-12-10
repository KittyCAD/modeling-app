import { requireIfc } from '@src/lib/ifcSpike/validation'
import type { Expr, Program, VariableMap } from '@src/lang/wasm'
import type { KclValueView } from '@rust/kcl-lib/bindings/KclValueView'
import { toUtf16 } from '@src/lang/errors'
import { validateItems, type Item, type Kind } from '@src/lib/ifcSpike/model'

function fields(v: KclValueView | undefined) {
  requireIfc(v?.type === 'Object', 'Expected a KCL object in ifcModel.')
  return v.value
}
function string(v: KclValueView | undefined) {
  requireIfc(v?.type === 'String', 'Expected a text property in ifcModel.')
  return v.value
}
function list(v: KclValueView | undefined) {
  requireIfc(
    v?.type === 'HomArray' || v?.type === 'Tuple',
    'Expected a KCL array in ifcModel.'
  )
  return v.value
}

export function readKclModel(variables: VariableMap): Item[] {
  requireIfc(
    variables.ifcModel,
    'Define an ifcModel array in KCL to open a model tree.'
  )
  const items = list(variables.ifcModel).map((entry) => {
    const row = fields(entry)
    const value = fields(row.item)
    const properties: Record<string, string> = Object.create(null)
    for (const pair of list(value.properties)) {
      const p = fields(pair)
      const key = string(p.key)
      requireIfc(
        !['AssemblyPath', 'EquipmentTag'].includes(key),
        'Reserved IFC property ' + key
      )
      requireIfc(!Object.hasOwn(properties, key), 'Duplicate property ' + key)
      properties[key] = string(p.value)
    }
    requireIfc(
      !value.body || value.body.type === 'Solid',
      'Expected a solid for ' + string(value.tag)
    )
    return {
      id: string(value.id),
      kind: string(value.kind) as Kind,
      name: string(value.name),
      tag: string(value.tag),
      parent: row.parent ? string(fields(row.parent).id) : undefined,
      body: value.body?.type === 'Solid' ? value.body.value.id : undefined,
      properties,
    }
  })
  return validateItems(items)
}

function literal(value: string) {
  const quote = value.includes('"') ? "'" : '"'
  requireIfc(
    !value.includes(quote) && !value.endsWith('\\') && !/[\r\n]/.test(value),
    'Use a single-line KCL string with one available quote style.'
  )
  return quote + value + quote
}

export function propertyChanges(
  source: string,
  program: Program,
  items: Item[],
  next: Item
) {
  const before = items.find((i) => i.id === next.id)
  requireIfc(before, 'The selected object was removed.')
  validateItems(items.map((i) => (i.id === next.id ? next : i)))
  const declarations = new Map<string, Expr>()
  for (const stmt of program.body) {
    if (stmt.type === 'VariableDeclaration')
      declarations.set(stmt.declaration.id.name, stmt.declaration.init)
  }
  const entries = declarations.get('ifcModel')
  requireIfc(
    entries?.type === 'ArrayExpression' &&
      entries.elements.length === items.length,
    'Edit this computed ifcModel in the KCL editor.'
  )
  function field(obj: Expr | undefined, key: string) {
    requireIfc(
      obj?.type === 'ObjectExpression',
      'Edit this computed record in the KCL editor.'
    )
    const value = obj.properties.find((p) => p.key.name === key)?.value
    requireIfc(value, 'Missing KCL property ' + key)
    return value
  }
  const rows = entries.elements
  function itemName(id: string) {
    const entry = rows[items.findIndex((i) => i.id === id)]
    const ref = field(entry, 'item')
    requireIfc(
      ref.type === 'Name' && !ref.path.length,
      'Expected a local KCL item reference.'
    )
    return ref.name.name
  }
  const record = declarations.get(itemName(next.id))
  const changes: { from: number; to: number; insert: string }[] = []
  function replace(node: Expr, insert: string) {
    changes.push({
      from: toUtf16(node.start, source),
      to: toUtf16(node.end, source),
      insert,
    })
  }
  for (const k of ['name', 'kind', 'tag'] as const) {
    if (next[k] !== before[k]) replace(field(record, k), literal(next[k]))
  }
  if (next.parent && next.parent !== before.parent)
    replace(
      field(entries.elements[items.indexOf(before)], 'parent'),
      itemName(next.parent)
    )
  const pairs = Object.entries(next.properties ?? {})
  for (const [key] of pairs) {
    requireIfc(
      !['AssemblyPath', 'EquipmentTag'].includes(key),
      'Reserved IFC property ' + key
    )
  }
  if (
    JSON.stringify(pairs) !==
    JSON.stringify(Object.entries(before.properties ?? {}))
  ) {
    replace(
      field(record, 'properties'),
      '[' +
        pairs
          .map(
            ([k, v]) =>
              '{ key = ' + literal(k) + ', value = ' + literal(v) + ' }'
          )
          .join(', ') +
        ']'
    )
  }
  return changes.sort((a, b) => a.from - b.from)
}
