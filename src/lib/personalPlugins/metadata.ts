import { typescriptLanguage } from '@codemirror/lang-javascript'
import type { SyntaxNode } from '@lezer/common'

export function children(node: SyntaxNode): SyntaxNode[] {
  const result: SyntaxNode[] = []
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name !== 'LineComment' && child.name !== 'BlockComment')
      result.push(child)
  }
  return result
}

/** Locate the reviewed literal without executing the plugin or reading its activation method. */
export function findPluginMetadata(source: string): SyntaxNode | Error {
  const invalid = new Error(
    'Export a default plugin object with literal metadata and an activate method.'
  )
  let metadata: SyntaxNode | undefined
  for (const statement of children(
    typescriptLanguage.parser.parse(source).topNode
  )) {
    if (statement.name !== 'ExportDeclaration') continue
    const [, keyword, value, ...tail] = children(statement)
    if (keyword?.name !== 'default') continue
    if (metadata || !value || tail.some((node) => node.name !== ';'))
      return invalid
    const object = objectLiteral(value)
    if (!object) return invalid
    const fields = elements(object, '{', '}', 'Property')
    if (!fields) return invalid
    const names = new Set<string>()
    for (const field of fields) {
      const [key, separator, initializer, ...extra] = children(field)
      if (!key) return invalid
      const name = propertyName(source, key)
      if (!name || names.has(name)) return invalid
      names.add(name)
      if (name === 'metadata') {
        if (separator?.name !== ':' || !initializer || extra.length)
          return invalid
        metadata = objectLiteral(initializer)
        if (!metadata) return invalid
      } else if (name !== 'activate') {
        return invalid
      }
    }
    if (!metadata || !names.has('activate')) return invalid
  }
  return metadata ?? invalid
}

function propertyName(source: string, key: SyntaxNode) {
  return key.name === 'PropertyDefinition'
    ? source.slice(key.from, key.to)
    : readString(source, key)
}

function objectLiteral(initializer: SyntaxNode): SyntaxNode | undefined {
  let node: SyntaxNode | undefined = initializer
  while (node) {
    if (node.name === 'ObjectExpression') return node
    const parts = children(node)
    const [first, second, third] = parts
    if (parts.length !== 3) return
    if (
      node.name === 'ParenthesizedExpression' &&
      first.name === '(' &&
      third.name === ')'
    ) {
      node = second
    } else if (
      node.name === 'BinaryExpression' &&
      (second.name === 'satisfies' || second.name === 'as') &&
      !third.type.isError
    ) {
      node = first
    } else {
      return
    }
  }
}

function elements(node: SyntaxNode, open: string, close: string, kind: string) {
  const [first, ...rest] = children(node)
  if (first?.name !== open || rest.pop()?.name !== close) return
  if (rest.some((entry, index) => entry.name !== (index % 2 ? ',' : kind)))
    return
  return rest.filter((_, index) => index % 2 === 0)
}

const escapes = new Map([
  ['b', '\b'],
  ['f', '\f'],
  ['n', '\n'],
  ['r', '\r'],
  ['t', '\t'],
  ['v', '\v'],
  ['0', '\0'],
])

export function readString(source: string, node: SyntaxNode) {
  const literal = source.slice(node.from, node.to)
  const quote = literal[0]
  if (
    node.name !== 'String' ||
    children(node).some((child) => child.type.isError) ||
    literal.length < 2 ||
    (quote !== '"' && quote !== "'") ||
    literal.at(-1) !== quote
  )
    return
  let invalid = false
  const value = literal
    .slice(1, -1)
    .replace(
      /\\(?:u\{([\da-fA-F]+)\}|u([\da-fA-F]{4})|x([\da-fA-F]{2})|(\r\n|[\s\S])|$)/g,
      (
        _match: string,
        codePoint: string | undefined,
        unicode: string | undefined,
        hex: string | undefined,
        escaped: string | undefined,
        offset: number,
        body: string
      ) => {
        const digits = codePoint ?? unicode ?? hex
        if (digits !== undefined) {
          const code = Number.parseInt(digits, 16)
          if (code <= 0x10ffff) return String.fromCodePoint(code)
        } else if (escaped && !/^[ux1-9]$/.test(escaped)) {
          if (/^[\n\r\u2028\u2029]/.test(escaped)) return ''
          if (escaped !== '0' || !/\d/.test(body.charAt(offset + 2)))
            return escapes.get(escaped) ?? escaped
        }
        invalid = true
        return ''
      }
    )
  return invalid ? undefined : value
}

export function readPluginMetadata(
  source: string,
  object: SyntaxNode
): Record<string, unknown> | Error {
  const properties = elements(object, '{', '}', 'Property')
  const invalid = new Error(
    'Plugin metadata must use literal fields and a literal array of permission strings.'
  )
  if (!properties) return invalid
  const fields = new Map<string, unknown>()
  for (const property of properties) {
    const [key, colon, value, ...rest] = children(property)
    if (!key || colon?.name !== ':' || !value || rest.length) return invalid
    const name = propertyName(source, key)
    if (name === undefined || fields.has(name)) return invalid
    if (
      name === 'dependencies' ||
      name === 'devDependencies' ||
      name === 'peerDependencies'
    )
      return new Error(
        'Bundle private libraries into the plugin file. ZDS does not install packages or import other plugins.'
      )
    switch (value.name) {
      case 'String': {
        const text = readString(source, value)
        if (text === undefined) return invalid
        fields.set(name, text)
        break
      }
      case 'Number':
        fields.set(
          name,
          Number(source.slice(value.from, value.to).replaceAll('_', ''))
        )
        break
      case 'ArrayExpression': {
        const values = elements(value, '[', ']', 'String')?.map((entry) =>
          readString(source, entry)
        )
        if (!values || values.some((entry) => entry === undefined))
          return invalid
        fields.set(name, values)
        break
      }
      default:
        return invalid
    }
  }
  return Object.fromEntries(fields)
}

/** Check emitted JS so erased type imports remain valid. The sandbox independently omits a loader. */
export function moduleLoadError(javascript: string): Error | undefined {
  let found = false
  typescriptLanguage.parser.parse(javascript).iterate({
    enter(node) {
      if (found) return false
      if (
        node.name === 'DynamicImport' ||
        node.name === 'ImportDeclaration' ||
        (node.name === 'CallExpression' &&
          node.node.firstChild?.name === 'VariableName' &&
          javascript.slice(node.from, node.node.firstChild.to) === 'require')
      )
        found = true
    },
  })
  return found
    ? new Error(
        'Bundle private libraries into the plugin file. Only type imports are supported, for example import type { Plugin } from "@zoo/zds-plugin".'
      )
    : undefined
}
