import type { KclValueView } from '@rust/kcl-lib/bindings/KclValueView'
import { toUtf16 } from '@src/lang/errors'
import type { Expr, Program, VariableMap } from '@src/lang/wasm'
import {
  ancestors,
  validateItems,
  type Item,
  type Kind,
} from '@src/lib/ifcSpike/model'
import { requireIfc } from '@src/lib/ifcSpike/validation'

export type SourceChange = { from: number; to: number; insert: string }

function fields(v: KclValueView | undefined) {
  requireIfc(v?.type === 'Object', 'Expected a KCL object in ifcModel.')
  return v.value
}
function string(v: KclValueView | undefined) {
  requireIfc(v?.type === 'String', 'Expected a text field in ifcModel.')
  return v.value
}
function list(v: KclValueView | undefined) {
  requireIfc(
    v?.type === 'HomArray' || v?.type === 'Tuple',
    'Expected a KCL array in ifcModel.'
  )
  return v.value
}
function checkPropertyKey(key: string) {
  requireIfc(
    key !== 'EquipmentTag' && key !== 'AssemblyPath',
    'Reserved IFC property ' + key
  )
}

export function readKclModel(variables: VariableMap): Item[] {
  const root = variables.ifcModel
  requireIfc(root, 'Define an ifcModel object in KCL to open a model tree.')
  const items: Item[] = []
  function visit(node: KclValueView, parent?: string) {
    const value = fields(node)
    const id = string(value.id)
    const properties: Record<string, string> = Object.create(null)
    for (const pair of value.properties ? list(value.properties) : []) {
      const property = fields(pair)
      const key = string(property.key)
      checkPropertyKey(key)
      requireIfc(!Object.hasOwn(properties, key), 'Duplicate property ' + key)
      properties[key] = string(property.value)
    }
    requireIfc(
      !value.body || value.body.type === 'Solid',
      'Expected a KCL solid in body on ' + id
    )
    items.push({
      id,
      parent,
      kind: string(value.kind) as Kind,
      name: string(value.name),
      tag: string(value.tag),
      body: value.body?.value.id,
      properties,
    })
    for (const child of value.children ? list(value.children) : [])
      visit(child, id)
  }
  visit(root)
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

type ObjectExpr = Extract<Expr, { type: 'ObjectExpression' }>
function field(record: ObjectExpr, key: string) {
  return record.properties.find((p) => p.key.name === key)?.value
}

export function propertyChanges(
  source: string,
  program: Program,
  items: Item[],
  next: Item
) {
  const before = items.find((i) => i.id === next.id)
  requireIfc(before, 'The selected object was removed.')
  validateItems(items.map((i) => (i === before ? next : i)))
  const declarations = new Map<string, Expr>()
  for (const statement of program.body) {
    if (statement.type === 'VariableDeclaration')
      declarations.set(
        statement.declaration.id.name,
        statement.declaration.init
      )
  }
  function object(expr: Expr | undefined): ObjectExpr {
    const seen = new Set<string>()
    while (
      expr?.type === 'Name' &&
      !expr.path.length &&
      !seen.has(expr.name.name)
    ) {
      seen.add(expr.name.name)
      expr = declarations.get(expr.name.name)
    }
    requireIfc(
      expr?.type === 'ObjectExpression',
      'Edit this computed or imported record in the KCL editor.'
    )
    return expr
  }
  function children(record: ObjectExpr) {
    const value = field(record, 'children')
    if (!value) return undefined
    requireIfc(
      value.type === 'ArrayExpression',
      'Edit this computed children array in the KCL editor.'
    )
    return value
  }
  function locate(item: Item) {
    let record = object(declarations.get('ifcModel'))
    let ref: Expr = record
    for (const child of ancestors(item, items).slice(1)) {
      const siblings = items.filter((i) => i.parent === child.parent)
      const array = children(record)
      requireIfc(
        array?.elements.length === siblings.length,
        'The tree has changed. Run the current KCL.'
      )
      ref = array.elements[siblings.indexOf(child)]
      record = object(ref)
    }
    return { record, ref }
  }
  const offset = (byte: number) => toUtf16(byte, source)
  const changes: SourceChange[] = []
  function replace(expr: Expr, insert: string) {
    changes.push({ from: offset(expr.start), to: offset(expr.end), insert })
  }
  function addField(record: ObjectExpr, text: string) {
    const from = offset(record.start) + 1
    changes.push({ from, to: from, insert: ' ' + text + ', ' })
  }
  const { record, ref } = locate(before)
  for (const key of ['name', 'tag', 'kind'] as const) {
    if (next[key] === before[key]) continue
    const expr = field(record, key)
    requireIfc(
      expr?.type === 'Literal' && typeof expr.value === 'string',
      'Edit the computed ' + key + ' in the KCL editor.'
    )
    replace(expr, literal(next[key]))
  }
  const pairs = Object.entries(next.properties ?? {})
  if (
    JSON.stringify(pairs) !==
    JSON.stringify(Object.entries(before.properties ?? {}))
  ) {
    const text =
      '[' +
      pairs
        .map(([k, v]) => {
          checkPropertyKey(k)
          return '{ key = ' + literal(k) + ', value = ' + literal(v) + ' }'
        })
        .join(', ') +
      ']'
    const expr = field(record, 'properties')
    if (expr) {
      requireIfc(
        expr.type === 'ArrayExpression' &&
          expr.elements.every(
            (p) =>
              p.type === 'ObjectExpression' &&
              ['key', 'value'].every((k) => field(p, k)?.type === 'Literal')
          ),
        'Edit these computed properties in the KCL editor.'
      )
      replace(expr, text)
    } else addField(record, 'properties = ' + text)
  }
  if (before.parent !== next.parent) {
    const previous = items.find((i) => i.id === before.parent)
    const target = items.find((i) => i.id === next.parent)
    requireIfc(previous && target, 'Select a valid parent for this record.')
    const oldList = children(locate(previous).record)
    const dest = locate(target).record
    const newList = children(dest)
    requireIfc(
      oldList && ref.type === 'Name' && !ref.path.length,
      'To move a record, give it a local KCL variable and use that name in children.'
    )
    const declaration = declarations.get(ref.name.name)
    requireIfc(
      declaration && declaration.end <= dest.start,
      'Move the child declaration above the destination in KCL first.'
    )
    const index = oldList.elements.indexOf(ref)
    const end = offset(ref.end)
    const limit = offset(oldList.elements[index + 1]?.start ?? oldList.end - 1)
    const between = source.slice(end, limit)
    const comma = [
      ...between.matchAll(/\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|,/g),
    ].find((m) => m[0] === ',')
    replace(ref, '')
    if (comma)
      changes.push({
        from: end + comma.index,
        to: end + comma.index + 1,
        insert: '',
      })
    if (newList) {
      const from = offset(newList.start) + 1
      changes.push({
        from,
        to: from,
        insert: ref.name.name + (newList.elements.length ? ', ' : ''),
      })
    } else addField(dest, 'children = [' + ref.name.name + ']')
  }
  return changes.sort((a, b) => a.from - b.from)
}
