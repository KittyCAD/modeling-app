import { typescriptLanguage } from '@codemirror/lang-javascript'
import type { SyntaxNode } from '@lezer/common'
import type { PluginMetadata } from '@zoo/zds-plugin'
import { children, readString } from '@src/lib/personalPlugins/metadata'
import { isErr } from '@src/lib/trap'

/** The serializable subset of TypeScript that crosses a plugin boundary. */
export type DataShape =
  | 'string'
  | 'number'
  | 'boolean'
  | { element: DataShape }
  | { fields: Field[] }
interface Field {
  name: string
  optional: boolean
  shape: DataShape
}
export interface Method {
  name: string
  input: DataShape
  output: DataShape
}
export interface InterfaceSet {
  signature: string
  services: ReadonlyMap<string, readonly Method[]>
}
export interface TypedContracts
  extends Pick<PluginMetadata, 'provides' | 'requires'> {
  exchange?: 'call' | 'serve'
  interfaces?: InterfaceSet
}

function render(shape: DataShape): string {
  if (typeof shape === 'string') return shape
  if ('element' in shape) return render(shape.element) + '[]'
  return (
    '{' +
    shape.fields
      .map((f) => f.name + (f.optional ? '?' : '') + ':' + render(f.shape))
      .join(';') +
    '}'
  )
}

/** Inspect only the exported declaration. Never load a module or evaluate a type expression. */
export function extractInterfaces(
  source: string,
  contracts: TypedContracts
): InterfaceSet | Error | undefined {
  if (!source.includes('PluginContracts')) return
  const text = (n: SyntaxNode) => source.slice(n.from, n.to)
  const invalid = new Error(
    'Use export interface PluginContracts with inline methods like find: (query: { diameter: number }) => string[].'
  )
  const services = new Map<string, Method[]>()
  const members = (node: SyntaxNode) =>
    children(node).filter((n) => !['{', '}', ',', ';'].includes(n.name))
  function properties(node: SyntaxNode, quoted = false) {
    const result = new Map<string, { type: SyntaxNode; optional: boolean }>()
    if (node.name !== 'ObjectType') return invalid
    for (const member of members(node)) {
      if (member.name !== 'PropertyType') return invalid
      const parts = children(member)
      const key = parts.shift()
      if (!key) return invalid
      const name = quoted
        ? readString(source, key)
        : key.name === 'PropertyDefinition'
          ? text(key)
          : undefined
      if (
        !name ||
        (!quoted && !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(name)) ||
        result.has(name)
      )
        return invalid
      const optional = parts[0]?.name === 'Optional'
      if (optional) parts.shift()
      if (parts.length !== 1 || parts[0].name !== 'TypeAnnotation')
        return invalid
      const type = children(parts[0])[1]
      if (!type) return invalid
      result.set(name, { type, optional })
    }
    return [...result].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  }
  function shape(node: SyntaxNode, depth = 0): DataShape | Error {
    if (depth > 12) return invalid
    if (node.name === 'TypeName') {
      const type = text(node)
      return type === 'string' || type === 'number' || type === 'boolean'
        ? type
        : invalid
    }
    if (node.name === 'ArrayType' && node.firstChild) {
      const element = shape(node.firstChild, depth + 1)
      return isErr(element) ? element : { element }
    }
    const fields: Field[] = []
    const props = properties(node)
    if (isErr(props)) return props
    for (const [name, { type, optional }] of props) {
      const value = shape(type, depth + 1)
      if (isErr(value)) return value
      fields.push({ name, optional, shape: value })
    }
    return { fields }
  }
  for (const statement of children(
    typescriptLanguage.parser.parse(source).topNode
  )) {
    const exported = statement.name === 'ExportDeclaration'
    const decl = exported ? children(statement)[1] : statement
    if (
      !decl ||
      !['InterfaceDeclaration', 'TypeAliasDeclaration'].includes(decl.name)
    )
      continue
    const parts = children(decl)
    if (!parts[1] || text(parts[1]) !== 'PluginContracts') continue
    if (
      !exported ||
      services.size ||
      parts.length !== 3 ||
      decl.name !== 'InterfaceDeclaration' ||
      decl.to - decl.from > 16000
    )
      return invalid
    let malformed = false
    decl.cursor().iterate((n) => {
      if (n.type.isError) malformed = true
    })
    if (malformed) return invalid
    const entries = properties(parts[2], true)
    if (isErr(entries) || !entries.length) return invalid
    for (const [id, entry] of entries) {
      if (
        entry.optional ||
        ![...(contracts.provides ?? []), ...(contracts.requires ?? [])].some(
          (k) => k === id
        )
      )
        return new Error(
          `Declare ${id} in provides or requires before describing its methods.`
        )
      const props = properties(entry.type)
      if (isErr(props) || !props.length || props.length > 32) return invalid
      const methods: Method[] = []
      for (const [name, { type, optional }] of props) {
        if (optional || type.name !== 'FunctionSignature') return invalid
        const [params, arrow, output] = children(type)
        if (params?.name !== 'ParamList' || arrow?.name !== 'Arrow' || !output)
          return invalid
        const args = children(params)
        if (
          args.length !== 4 ||
          args[1].name !== 'VariableDefinition' ||
          args[2].name !== 'TypeAnnotation'
        )
          return invalid
        const input = children(args[2])[1]
        if (input?.name !== 'ObjectType') return invalid
        const request = shape(input),
          reply = shape(output)
        if (isErr(request) || isErr(reply)) return invalid
        methods.push({ name, input: request, output: reply })
      }
      services.set(id, methods)
    }
  }
  if (!services.size) return
  const signature =
    'export interface PluginContracts {' +
    [...services]
      .map(
        ([id, methods]) =>
          JSON.stringify(id) +
          ':{' +
          methods
            .map(
              (m) =>
                m.name + ':(x:' + render(m.input) + ')=>' + render(m.output)
            )
            .join(';') +
          '}'
      )
      .join(';') +
    '}'
  if (signature.length > 16000) return invalid
  return { signature, services }
}

/** Every value sent must fit the receiver. Receivers ignore additional fields. */
function mismatch(
  sent: DataShape,
  accepted: DataShape,
  path: string
): string | undefined {
  if (typeof sent === 'string' || typeof accepted === 'string')
    return sent === accepted ? undefined : path
  if ('element' in sent || 'element' in accepted)
    return 'element' in sent && 'element' in accepted
      ? mismatch(sent.element, accepted.element, path + '[]')
      : path
  for (const field of accepted.fields) {
    const given = sent.fields.find((f) => f.name === field.name)
    const child = path + '.' + field.name
    if (!given) {
      if (!field.optional) return child
      continue
    }
    if (given.optional && !field.optional) return child
    const error = mismatch(given.shape, field.shape, child)
    if (error) return error
  }
}

export function incompatibleField(
  consumer: TypedContracts,
  provider: TypedContracts,
  id: string
): string | undefined {
  const expected = consumer.interfaces?.services.get(id)
  if (!expected) return
  if (consumer.exchange === 'call' && provider.exchange !== 'serve')
    return 'service unavailable'
  const offered = provider.interfaces?.services.get(id)
  for (const method of expected) {
    const found = offered?.find((m) => m.name === method.name)
    if (!found) return method.name
    const issue =
      mismatch(method.input, found.input, method.name + '.input') ??
      mismatch(found.output, method.output, method.name + '.output')
    if (issue) return issue
  }
}
