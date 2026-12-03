import { posix } from 'node:path'
import type { Expr, Program } from '@src/lang/wasm'

interface Part {
  file: string
  name: string
  quantity: number
}

interface Instances {
  part: Part
  count: number
}

export function billOfMaterials(program: Program) {
  const parts = new Map<string, Part>()
  const bindings = new Map<string, Instances[]>()
  const numbers = new Map<string, number>()
  let partial = false

  function numberOf(expr?: Expr) {
    if (expr?.type === 'Literal' && typeof expr.value === 'object') {
      return expr.value.value
    }
    if (expr?.type === 'Name') {
      return numbers.get(expr.name.name)
    }
  }

  function instancesOf(expr: Expr, piped: Instances[] = []): Instances[] {
    switch (expr.type) {
      case 'Name':
        return bindings.get(expr.name.name) ?? []
      case 'PipeSubstitution':
        return piped
      case 'PipeExpression':
        return expr.body.reduce<Instances[]>(
          (value, step) => instancesOf(step, value),
          []
        )
      case 'ArrayExpression':
        return expr.elements.flatMap((item) => instancesOf(item))
      case 'CallExpressionKw': {
        const name = expr.callee.name.name
        const input = expr.unlabeled
          ? instancesOf(expr.unlabeled, piped)
          : piped
        if (['translate', 'rotate', 'appearance', 'hide'].includes(name)) {
          return input
        }
        let factor = 1
        if (name === 'patternLinear3d' || name === 'patternCircular3d') {
          const n = numberOf(
            expr.arguments.find((arg) => arg.label?.name === 'instances')?.arg
          )
          if (n === undefined || !Number.isSafeInteger(n) || n < 1) {
            partial = true
            return []
          }
          factor = n - 1
        } else if (name !== 'clone') {
          partial = true
          return []
        }
        if (!input.length) {
          partial = true
        }
        for (const { part, count } of input) {
          part.quantity += count * factor
        }
        return name === 'clone'
          ? input
          : input.map(({ part, count }) => ({
              part,
              count: count * (factor + 1),
            }))
      }
      case 'LabelledExpression':
      case 'AscribedExpression':
        return instancesOf(expr.expr, piped)
      case 'ObjectExpression':
      case 'IfExpression':
      case 'MemberExpression':
        partial = true
        return []
      case 'Literal':
      case 'BinaryExpression':
      case 'UnaryExpression':
      case 'TagDeclarator':
      case 'ArrayRangeExpression':
      case 'FunctionExpression':
      case 'SketchBlock':
      case 'SketchVar':
        return []
    }
  }

  for (const item of program.body) {
    if (item.type === 'ImportStatement') {
      if (item.path.type !== 'Kcl' || item.selector.type !== 'None') {
        continue
      }
      const file = posix.normalize(item.path.filename)
      const stem = posix.basename(file, '.kcl')
      const name = stem === 'main' ? posix.basename(posix.dirname(file)) : stem
      const part = parts.get(file) ?? {
        file,
        name: name.replace(/[-_]/g, ' '),
        quantity: 1,
      }
      parts.set(file, part)
      bindings.set(item.selector.alias?.name ?? name, [{ part, count: 1 }])
    } else if (item.type === 'VariableDeclaration') {
      const { id, init } = item.declaration
      const number = numberOf(init)
      if (number !== undefined) {
        numbers.set(id.name, number)
      }
      bindings.set(id.name, instancesOf(init))
    } else if (item.type === 'ExpressionStatement') {
      instancesOf(item.expression)
    }
  }
  return { parts: [...parts.values()], partial }
}
