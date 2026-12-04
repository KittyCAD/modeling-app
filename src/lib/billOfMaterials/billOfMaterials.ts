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

interface Part {
  file: string
  name: string
  quantity: number | null
}

interface Instances {
  part: Part
  count: number
}

function isLocal(name: Name) {
  return !name.abs_path && name.path.length === 0
}

export function billOfMaterials(program: Node<Program>) {
  const parts = new Map<string, Part>()
  const bindings = new Map<string, Instances[]>()
  const numbers = new Map<string, number>()
  const valueNames = new Set<string>()
  const namespaces = new Set<string>()
  let partial = false
  let hasLocalGlob = false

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
        if (['translate', 'rotate', 'appearance', 'hide'].includes(name)) {
          return input
        }
        let copies = 1
        if (name === 'patternLinear3d' || name === 'patternCircular3d') {
          const n = numberOf(
            expr.arguments.find((arg) => arg.label?.name === 'instances')?.arg
          )
          if (n === undefined || !Number.isSafeInteger(n) || n < 1)
            return unknown(input)
          copies = n - 1
        } else if (name !== 'clone') {
          return unknown([...input, ...referencedInstances(expr)])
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
      case 'SketchBlock':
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
      if (item.selector.type === 'List') {
        for (const entry of item.selector.items) {
          const name = (entry.alias ?? entry.name).name
          bindings.set(name, [])
          if (item.path.type !== 'Std' && valueNames.has(name)) partial = true
        }
        continue
      }
      if (item.path.type === 'Std') continue
      if (item.selector.type !== 'None') {
        hasLocalGlob = true
        partial = true
        continue
      }
      if (item.path.type !== 'Kcl') {
        partial = true
        continue
      }
      const file = posix.normalize(item.path.filename.replaceAll('\\', '/'))
      const stem = posix.basename(file, '.kcl')
      const name = stem === 'main' ? posix.basename(posix.dirname(file)) : stem
      const binding = item.selector.alias?.name ?? name
      if (namespaces.has(binding) && !valueNames.has(binding)) continue
      const part = parts.get(file) ?? {
        file,
        name: name.replace(/[-_]/g, ' '),
        quantity: 1,
      }
      parts.set(file, part)
      bindings.set(binding, [{ part, count: 1 }])
    } else if (item.type === 'VariableDeclaration') {
      const { id, init } = item.declaration
      const number = numberOf(init)
      if (number !== undefined) numbers.set(id.name, number)
      bindings.set(id.name, instancesOf(init))
    } else if (item.type === 'ExpressionStatement') {
      instancesOf(item.expression)
    }
  }
  const rows = [...parts.values()]
  const sum = rows.reduce((total, part) => total + (part.quantity ?? 0), 0)
  return {
    parts: rows,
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
