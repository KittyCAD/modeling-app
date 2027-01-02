import { posix } from 'node:path'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import { traverse } from '@src/lang/queryAst'
import {
  type Expr,
  type Name,
  type Program,
  parse,
  resultIsOk,
} from '@src/lang/wasm'
import { isErr } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'

interface ImportedValue {
  file: string
  name: string
  quantity: number | null
  kind?: 'geometry' | 'scalar'
}

interface Instances {
  part: ImportedValue
  count: number
}

function isLocal(name: Name) {
  return !name.abs_path && name.path.length === 0
}

function partName(file: string) {
  const stem = posix.basename(file, '.kcl')
  return stem === 'main' ? posix.basename(posix.dirname(file)) : stem
}

export function billOfMaterials(program: Node<Program>) {
  const hasImports = program.body.some(
    (item) => item.type === 'ImportStatement' && item.path.type !== 'Std'
  )
  if (!hasImports) return { parts: [], total: 0 }

  const imports = new Map<string, ImportedValue>()
  const bindings = new Map<string, Instances[]>()
  const numbers = new Map<string, number>()
  const valueNames = new Set<string>()
  const namespaces = new Set<string>()
  let partial = false
  let hasLocalGlob = false

  function bindImport(file: string, binding: string, exported?: string) {
    const key = exported ? `${file}::${exported}` : file
    const part: ImportedValue = imports.get(key) ?? {
      file,
      name: exported ?? partName(file).replace(/[-_]/g, ' '),
      quantity: 1,
      // Named exports can also be dimensions. Classify them at their use sites.
      kind: exported ? undefined : 'geometry',
    }
    imports.set(key, part)
    bindings.set(binding, [{ part, count: 1 }])
  }

  traverse(program, {
    enter(node) {
      if (node.type !== 'Name') return
      if (isLocal(node)) valueNames.add(node.name.name)
      else if (node.path[0]) namespaces.add(node.path[0].name)
    },
  })

  function numberOf(expr?: Expr) {
    if (
      expr?.type === 'Literal' &&
      typeof expr.value === 'object' &&
      (expr.value.suffix === 'None' || expr.value.suffix === 'Count')
    ) {
      return expr.value.value
    }
    if (expr?.type === 'Name' && isLocal(expr)) {
      return numbers.get(expr.name.name)
    }
  }

  function referencedInstances(expr: Expr) {
    const found: Instances[] = []
    traverse(expr, {
      enter(node) {
        if (node.type === 'Name' && isLocal(node)) {
          found.push(...(bindings.get(node.name.name) ?? []))
        }
      },
    })
    return found
  }

  function unknown(input: Instances[]): Instances[] {
    partial = true
    for (const { part } of input) part.quantity = null
    return []
  }

  function checkScalar(expr: Expr) {
    // Even a scalar argument can call a function that creates geometry.
    let hasCall = false
    traverse(expr, {
      enter(node) {
        if (node.type === 'CallExpressionKw') hasCall = true
        if (node.type === 'Name' && isLocal(node)) {
          for (const { part } of bindings.get(node.name.name) ?? []) {
            part.kind ??= 'scalar'
          }
        }
      },
    })
    if (hasCall) unknown(referencedInstances(expr))
  }

  function instancesOf(expr: Expr, piped: Instances[] = []): Instances[] {
    switch (expr.type) {
      case 'Name':
        return isLocal(expr)
          ? (bindings.get(expr.name.name) ?? [])
          : unknown([])
      case 'PipeSubstitution':
        return piped
      case 'PipeExpression':
        return expr.body.reduce<Instances[]>(
          (value, step) => instancesOf(step, value),
          []
        )
      case 'ArrayExpression':
        return expr.elements.flatMap((item) => instancesOf(item, piped))
      case 'CallExpressionKw': {
        const name = expr.callee.name.name
        if (!isLocal(expr.callee) || bindings.has(name) || hasLocalGlob) {
          return unknown([...piped, ...referencedInstances(expr)])
        }
        const input = expr.unlabeled
          ? instancesOf(expr.unlabeled, piped)
          : piped
        for (const { arg } of expr.arguments) checkScalar(arg)
        const transform = [
          'translate',
          'rotate',
          'appearance',
          'hide',
        ].includes(name)
        const pattern =
          name === 'patternLinear3d' || name === 'patternCircular3d'
        if (!transform && !pattern && name !== 'clone') {
          return unknown([...input, ...referencedInstances(expr)])
        }
        for (const { part } of input) part.kind = 'geometry'
        if (transform) return input
        let copies = 1
        if (pattern) {
          const n = numberOf(
            expr.arguments.find((arg) => arg.label?.name === 'instances')?.arg
          )
          if (
            n === undefined ||
            !Number.isSafeInteger(n) ||
            n < 1 ||
            n > 0xffff_ffff
          )
            return unknown(input)
          copies = n - 1
        }
        if (!input.length) return unknown([])
        for (const { part, count } of input) {
          if (part.quantity === null) continue
          const quantity = part.quantity + count * copies
          if (Number.isSafeInteger(quantity)) part.quantity = quantity
          else unknown([{ part, count }])
        }
        return name === 'clone'
          ? input
          : input.map(({ part, count }) => ({
              part,
              count: count * (copies + 1),
            }))
      }
      case 'MemberExpression': {
        const input = instancesOf(expr.object, piped)
        if (expr.computed) checkScalar(expr.property)
        const index = numberOf(expr.property)
        if (
          expr.computed &&
          index !== undefined &&
          Number.isSafeInteger(index) &&
          index >= 0 &&
          input.length === 1 &&
          index < input[0].count
        ) {
          return [{ part: input[0].part, count: 1 }]
        }
        return unknown(input)
      }
      case 'LabelledExpression':
      case 'AscribedExpression':
        return instancesOf(expr.expr, piped)
      case 'FunctionExpression':
        // A definition creates no copies. Its captures matter if it is called.
        return referencedInstances(expr)
      case 'IfExpression':
      case 'ObjectExpression':
        return unknown([...piped, ...referencedInstances(expr)])
      case 'BinaryExpression':
      case 'UnaryExpression':
      case 'ArrayRangeExpression':
        checkScalar(expr)
        return []
      case 'Literal':
      case 'TagDeclarator':
      case 'SketchVar':
        return []
    }
  }

  for (const item of program.body) {
    if (item.type === 'ImportStatement') {
      const file =
        item.path.type === 'Kcl'
          ? posix.normalize(item.path.filename.replaceAll('\\', '/'))
          : undefined
      if (item.selector.type === 'List') {
        for (const entry of item.selector.items) {
          const name = (entry.alias ?? entry.name).name
          if (!valueNames.has(name)) continue
          if (file) {
            bindImport(file, name, entry.name.name)
          } else {
            bindings.set(name, [])
            if (item.path.type !== 'Std') partial = true
          }
        }
        continue
      }
      if (item.path.type === 'Std') continue
      if (item.selector.type !== 'None') {
        hasLocalGlob = true
        partial = true
        continue
      }
      if (!file) {
        partial = true
        continue
      }
      const binding = item.selector.alias?.name ?? partName(file)
      if (namespaces.has(binding) && !valueNames.has(binding)) continue
      bindImport(file, binding)
    } else if (item.type === 'VariableDeclaration') {
      const { id, init } = item.declaration
      const number = numberOf(init)
      if (number !== undefined) numbers.set(id.name, number)
      bindings.set(id.name, instancesOf(init))
    } else if (item.type === 'ExpressionStatement') {
      instancesOf(item.expression)
    }
  }
  const rows: ImportedValue[] = []
  for (const part of imports.values()) {
    if (!part.kind) partial = true
    if (part.kind !== 'geometry') continue
    const wholeFile = imports.get(part.file)
    if (wholeFile && wholeFile !== part) {
      // The whole-file import may already include this export.
      wholeFile.quantity = null
      partial = true
      continue
    }
    rows.push(part)
  }
  const sum = rows.reduce((total, part) => total + (part.quantity ?? 0), 0)
  return {
    parts: rows.map(({ file, name, quantity }) => ({ file, name, quantity })),
    total: partial || !Number.isSafeInteger(sum) ? null : sum,
  }
}

export function parseBillOfMaterials(contents: string, wasm: ModuleType) {
  const parsed = parse(contents, wasm)
  if (isErr(parsed) || !resultIsOk(parsed)) {
    return new Error('Fix the assembly’s KCL syntax to update the BOM.')
  }
  return billOfMaterials(parsed.program)
}
