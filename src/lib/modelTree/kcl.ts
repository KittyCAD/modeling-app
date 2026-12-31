import type { KclValueView } from '@rust/kcl-lib/bindings/KclValueView'
import { toUtf16 } from '@src/lang/errors'
import type { Expr, Program, VariableMap } from '@src/lang/wasm'
import {
  type Item,
  indexModel,
  isKind,
  validateItems,
} from '@src/lib/modelTree/model'
import {
  type PropertyValue,
  propertiesFromPairs,
  requireIfc,
} from '@src/lib/modelTree/validation'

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

export const missingModelMessage =
  'Define an ifcModel object in KCL to open a model tree.'

export function readKclModel(variables: VariableMap): Item[] {
  const root = variables.ifcModel
  requireIfc(root, missingModelMessage)
  const items: Item[] = []
  function visit(node: KclValueView, parent?: string) {
    const value = fields(node)
    const id = string(value.id)
    const kind = string(value.kind)
    requireIfc(isKind(kind), 'Invalid model tree fields.')
    const pairs = value.properties ? list(value.properties) : []
    const properties = propertiesFromPairs(
      pairs.map((pair) => {
        const property = fields(pair)
        const { value } = property
        requireIfc(
          value?.type === 'String' ||
            value?.type === 'Bool' ||
            (value?.type === 'Number' &&
              (value.ty.type === 'Default' ||
                (value.ty.type === 'Known' &&
                  value.ty.value.type === 'Count'))),
          'Use text, a boolean or a unitless number for an IFC property.'
        )
        return [string(property.key), value.value]
      })
    )
    requireIfc(
      !value.body || value.body.type === 'Solid',
      `Expected a KCL solid in body on ${id}`
    )
    items.push({
      id,
      parent,
      kind,
      name: string(value.name),
      tag: string(value.tag),
      body: value.body?.value.id,
      properties,
    })
    for (const child of value.children ? list(value.children) : []) {
      visit(child, id)
    }
  }
  visit(root)
  return validateItems(items)
}

const kclDecimal = new Intl.NumberFormat('en-US', {
  useGrouping: false,
  maximumSignificantDigits: 17,
})

function literal(value: PropertyValue) {
  if (typeof value === 'number') {
    return kclDecimal.format(value)
  }
  if (typeof value === 'boolean') {
    return String(value)
  }
  const quote = value.includes('"') ? "'" : '"'
  requireIfc(
    !value.includes(quote) && !value.endsWith('\\') && !/[\r\n]/.test(value),
    'Use a single-line KCL string with one available quote style.'
  )
  return quote + value + quote
}

type ObjectExpr = Extract<Expr, { type: 'ObjectExpression' }>
function field(record: ObjectExpr, key: string) {
  const matches = record.properties.filter((p) => p.key.name === key)
  requireIfc(
    matches.length <= 1,
    `Edit the duplicate ${key} field in the KCL editor.`
  )
  return matches[0]?.value
}

export function propertyChanges(
  source: string,
  program: Program,
  items: Item[],
  next: Item,
  propertyKeys?: ReadonlyMap<string, string>
) {
  const index = indexModel(items)
  const before = index.byId.get(next.id)
  requireIfc(before, 'The selected object was removed.')
  validateItems(items.map((i) => (i === before ? next : i)))
  const declarations = new Map<string, Expr>()
  for (const statement of program.body) {
    if (statement.type === 'VariableDeclaration') {
      declarations.set(
        statement.declaration.id.name,
        statement.declaration.init
      )
    }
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
    if (!value) {
      return undefined
    }
    requireIfc(
      value.type === 'ArrayExpression',
      'Edit this computed children array in the KCL editor.'
    )
    return value
  }
  function locate(item: Item) {
    let record = object(declarations.get('ifcModel'))
    let ref: Expr = record
    for (const child of index.ancestors(item).slice(1)) {
      requireIfc(child.parent, 'Missing parent on IFC child.')
      const siblings = index.children(child.parent)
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
  // The runtime's TextDecoder strips an initial BOM before parsing. The editor keeps it.
  const prefix = source.startsWith('\uFEFF') ? 1 : 0
  const parsedSource = source.slice(prefix)
  const offset = (byte: number) => prefix + toUtf16(byte, parsedSource)
  const changes: SourceChange[] = []
  function replace(expr: Expr, insert: string) {
    const from = offset(expr.start)
    const to = offset(expr.end)
    if (expr.type === 'Literal') {
      requireIfc(
        source.slice(from, to) === expr.raw,
        'The tree has changed. Run the current KCL.'
      )
    }
    if (expr.type === 'UnaryExpression') {
      // The AST range for -(1) stops before the closing parenthesis.
      requireIfc(
        expr.argument.type === 'Literal' &&
          source.slice(from, to).replace(/^-\s*/, '') === expr.argument.raw,
        'Edit this numeric expression in the KCL editor.'
      )
    }
    changes.push({ from, to, insert })
  }
  function arraySeparator(
    array: Extract<Expr, { type: 'ArrayExpression' }>,
    ref: Expr
  ) {
    const index = array.elements.indexOf(ref)
    const end = offset(ref.end)
    const limit = offset(array.elements[index + 1]?.start ?? array.end - 1)
    const between = source.slice(end, limit)
    // Parentheses around a child or property are outside its AST range.
    const separator = [
      ...between.matchAll(/\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|[),]/g),
    ].find((m) => m[0] === ',' || m[0] === ')')
    requireIfc(
      separator?.[0] !== ')',
      'Edit this parenthesized item in the KCL editor.'
    )
    return separator
  }
  function removeElement(
    array: Extract<Expr, { type: 'ArrayExpression' }>,
    ref: Expr
  ) {
    const end = offset(ref.end)
    const comma = arraySeparator(array, ref)
    replace(ref, '')
    if (comma) {
      changes.push({
        from: end + comma.index,
        to: end + comma.index + 1,
        insert: '',
      })
    }
  }
  function addField(record: ObjectExpr, text: string) {
    const from = offset(record.start) + 1
    changes.push({ from, to: from, insert: ` ${text}, ` })
  }
  const { record, ref } = locate(before)
  for (const key of ['name', 'tag', 'kind'] as const) {
    if (next[key] === before[key]) {
      continue
    }
    const expr = field(record, key)
    requireIfc(
      expr?.type === 'Literal' && typeof expr.value === 'string',
      `Edit the computed ${key} in the KCL editor.`
    )
    replace(expr, literal(next[key]))
  }
  const pairs = Object.entries(next.properties ?? {})
  if (
    JSON.stringify(pairs) !==
    JSON.stringify(Object.entries(before.properties ?? {}))
  ) {
    const additions = new Map(pairs)
    const expr = field(record, 'properties')
    let last: Expr | undefined
    if (expr) {
      const computed = 'Edit these computed properties in the KCL editor.'
      requireIfc(expr.type === 'ArrayExpression', computed)
      for (const pair of expr.elements) {
        requireIfc(pair.type === 'ObjectExpression', computed)
        const key = field(pair, 'key')
        const value = field(pair, 'value')
        requireIfc(
          key?.type === 'Literal' &&
            typeof key.value === 'string' &&
            (value?.type === 'Literal' ||
              (value?.type === 'UnaryExpression' &&
                value.operator === '-' &&
                value.argument.type === 'Literal' &&
                typeof value.argument.value === 'object')),
          computed
        )
        const name = key.value.trim()
        const nextKey = propertyKeys ? propertyKeys.get(name) : name
        const nextValue = nextKey && additions.get(nextKey)
        if (!nextKey || nextValue === undefined) {
          removeElement(expr, pair)
          continue
        }
        additions.delete(nextKey)
        last = pair
        if (nextKey !== name) {
          replace(key, literal(nextKey))
        }
        if (nextValue !== before.properties?.[name]) {
          const operand =
            value.type === 'UnaryExpression' ? value.argument : value
          const count =
            typeof nextValue === 'number' &&
            operand.type === 'Literal' &&
            typeof operand.value === 'object' &&
            operand.value.suffix === 'Count'
          replace(value, count ? `${literal(nextValue)}_` : literal(nextValue))
        }
      }
    }
    if (additions.size) {
      const text = [...additions]
        .map(([k, v]) => `{ key = ${literal(k)}, value = ${literal(v)} }`)
        .join(', ')
      if (expr) {
        if (last) {
          arraySeparator(expr, last)
        }
        const from = last ? offset(last.end) : offset(expr.start) + 1
        changes.push({ from, to: from, insert: last ? `, ${text}` : text })
      } else {
        addField(record, `properties = [${text}]`)
      }
    }
  }
  if (before.parent !== next.parent) {
    const previous = before.parent && index.byId.get(before.parent)
    const target = next.parent && index.byId.get(next.parent)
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
    removeElement(oldList, ref)
    if (newList) {
      const from = offset(newList.start) + 1
      changes.push({
        from,
        to: from,
        insert: ref.name.name + (newList.elements.length ? ', ' : ''),
      })
    } else {
      addField(dest, `children = [${ref.name.name}]`)
    }
  }
  return changes.sort((a, b) => a.from - b.from || a.to - b.to)
}
