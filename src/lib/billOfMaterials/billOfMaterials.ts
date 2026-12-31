import { readDetails, type PartDetails } from '@src/lib/billOfMaterials/details'
import { posix } from 'node:path'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import { type KCLNode, traverse } from '@src/lang/queryAst'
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
  // A local extrusion and an unresolved value both occupy an array slot.
  // Only the extrusion can safely be ignored when a copy is made.
  part?: ImportedValue
  localBody?: true
  mayExpand?: boolean
  cut?: boolean
  group?: Instances[]
  count: number
}

const scalarCalls = new Set(['assertIs', 'count', 'cos', 'sin'])

// An unlabeled name is shorthand only when it matches a keyword of this
// particular KCL operation. Other positional arguments are geometry.
const keywords = new Map([
  ['patternLinear3d', ['instances', 'distance', 'axis', 'useOriginal']],
  [
    'patternCircular3d',
    [
      'instances',
      'axis',
      'center',
      'arcDegrees',
      'rotateDuplicates',
      'useOriginal',
    ],
  ],
  ['mirror3d', ['across']],
  ['translate', ['x', 'y', 'z', 'xyz', 'global']],
  ['rotate', ['roll', 'pitch', 'yaw', 'axis', 'angle', 'global']],
  ['subtract', ['tools', 'tolerance']],
  [
    'appearance',
    ['color', 'backfaceColor', 'metalness', 'roughness', 'opacity'],
  ],
])

function isLocal(name: Name) {
  return !name.abs_path && name.path.length === 0
}

function partName(file: string) {
  const stem = posix.basename(file, '.kcl')
  return stem === 'main' && file.includes('/')
    ? posix.basename(posix.dirname(file))
    : stem
}

export interface BomPart {
  file: string
  name: string
  quantity: number | null
  bindings: { name: string; count: number }[]
  cutResults?: { name: string; count: number }[]
  details?: PartDetails
}

export type BillOfMaterials = {
  parts: BomPart[]
  total: number | null
}

type Classify = (binding: string) => ImportedValue['kind']

export type SourceReport = BillOfMaterials & {
  files?: string[]
  resolve?: (classify: Classify) => BillOfMaterials
}

export function billOfMaterials(program: Node<Program>): SourceReport {
  const hasImports = program.body.some(
    (item) => item.type === 'ImportStatement' && item.path.type !== 'Std'
  )
  if (!hasImports) return { parts: [], total: 0 }

  const files = new Set<string>()
  const importedNames = new Map<string, ImportedValue>()
  let details: Map<string, PartDetails> | undefined
  const imports = new Map<string, ImportedValue>()
  const bindings = new Map<string, Instances[]>()
  const unboundCuts = new Set<Instances>()
  const numbers = new Map<string, number>()
  const valueNames = new Set<string>()
  const namespaces = new Set<string>()
  const localNames = new Set<string>()
  const functions = new Set<string>()
  for (const item of program.body) {
    if (item.type === 'VariableDeclaration')
      localNames.add(item.declaration.id.name)
    if (item.type === 'ImportStatement' && item.selector.type === 'List') {
      for (const entry of item.selector.items)
        localNames.add((entry.alias ?? entry.name).name)
    }
  }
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
    // An ordinary KCL value shadows a same-name module. Keep that value
    // intact and never link its bodies to the file import.
    if (!exported && localNames.has(binding)) {
      partial = true
      part.quantity = null
      return
    }
    importedNames.set(binding, part)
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

  // Multiplication and division require numbers. Addition and subtraction
  // are also solid operations unless one operand is known to be numeric.
  function numericExpression(expr: Expr): boolean {
    if (expr.type === 'Literal') return typeof expr.value === 'object'
    if (expr.type === 'Name') return numberOf(expr) !== undefined
    if (expr.type !== 'BinaryExpression') return false
    const left = numericExpression(expr.left)
    const right = numericExpression(expr.right)
    if (
      (!left && expr.left.type !== 'Name') ||
      (!right && expr.right.type !== 'Name')
    )
      return false
    return (
      ['*', '/', '%', '^'].includes(expr.operator) ||
      (['+', '-'].includes(expr.operator) && (left || right))
    )
  }

  function referencedInstances(expr: KCLNode, piped?: Instances[]) {
    const found: Instances[] = []
    traverse(expr, {
      enter(node) {
        // A sketch block can construct a solid from a qualified export
        // without ever mentioning the module as a standalone name.
        if (expr.type === 'Block' && node.type === 'Name' && !isLocal(node))
          partial = true
        if (node.type === 'PipeSubstitution' && piped) found.push(...piped)
        if (node.type === 'Name' && isLocal(node)) {
          found.push(...(bindings.get(node.name.name) ?? []))
        }
      },
    })
    return found
  }

  function unknown(input: Instances[]): Instances[] {
    partial = true
    for (const { part, group } of input) {
      if (part) part.quantity = null
      if (group) unknown(group)
    }
    return []
  }

  function mayContainPart({ part, group }: Instances): boolean {
    return Boolean(
      (part && part.kind !== 'scalar') || group?.some(mayContainPart)
    )
  }

  function builtin(callee: Name) {
    return isLocal(callee) && !bindings.has(callee.name.name) && !hasLocalGlob
  }

  function checkScalar(expr: Expr, piped?: Instances[], standalone = false) {
    // Even a scalar argument can call a function that creates geometry.
    let uncertain = false
    let inspectsValues = false
    let qualified = false
    let arithmetic = false
    traverse(expr, {
      enter(node) {
        if (
          node.type === 'CallExpressionKw' &&
          (!builtin(node.callee) || !scalarCalls.has(node.callee.name.name))
        )
          uncertain = true
        if (node.type === 'Name' && !isLocal(node)) qualified = true
        // A label created inside a check can escape and be copied later.
        if (node.type === 'LabelledExpression') uncertain = true
        // An assertion can inspect the result of a solid boolean operation.
        // Leave those operands unknown even inside a scalar expression.
        if (
          node.type === 'BinaryExpression' &&
          ['+', '-', '&', '|'].includes(node.operator) &&
          referencedInstances(node, piped).some(mayContainPart)
        )
          arithmetic = true
        // Inspecting a collection says nothing about the type of its elements.
        if (
          node.type === 'MemberExpression' ||
          (node.type === 'CallExpressionKw' &&
            ['count', 'assertIs'].includes(node.callee.name.name))
        )
          inspectsValues = true
      },
    })
    const refs = referencedInstances(expr, piped)
    if ((standalone || inspectsValues) && qualified) partial = true
    if (uncertain || (arithmetic && inspectsValues))
      unknown(inspectsValues && piped ? [...piped, ...refs] : refs)
    else if (!inspectsValues) {
      for (const { part } of refs) if (part) part.kind ??= 'scalar'
    }
  }

  function arrayOf(elements: Expr[], piped?: Instances[]): Instances[] {
    return elements.flatMap((item) => {
      const values = instancesOf(item, piped)
      // Nested collections have a different index space from their contents.
      const first = values[0]
      if (
        values.length > 1 ||
        first?.count > 1 ||
        first?.mayExpand ||
        first?.cut ||
        first?.group
      ) {
        return [{ count: 1, group: values }]
      }
      return values.length ? values : [{ count: 1 }]
    })
  }

  // KCL flattens one level when coercing an array to solid inputs. Keep
  // grouping for ordinary indexing, and defer deeper shapes.
  function bodies(values: Instances[]) {
    const flat = values.flatMap((value) => value.group ?? value)
    if (flat.some((value) => value.group)) return unknown(flat)
    // An imported name may itself be a collection. Once KCL flattens
    // mixed inputs, its width can shift every subsequent index.
    if (flat.length < 2) return flat
    return flat.map((value) =>
      value.localBody || value.cut ? value : { ...value, mayExpand: true }
    )
  }

  function instancesOf(expr: Expr, piped?: Instances[]): Instances[] {
    switch (expr.type) {
      case 'Name':
        return isLocal(expr)
          ? (bindings.get(expr.name.name) ?? [])
          : unknown([])
      case 'PipeSubstitution':
        return piped ?? []
      case 'PipeExpression': {
        let value = piped
        for (const step of expr.body) value = instancesOf(step, value)
        return value ?? []
      }
      case 'ArrayExpression': {
        return arrayOf(expr.elements, piped)
      }
      case 'CallExpressionKw': {
        const name = expr.callee.name.name
        // Sketch properties can hold imported solids. Until we track their
        // names, a later clone(profile.seed) cannot be attributed safely.
        if (expr.block) {
          const captured = referencedInstances(expr.block, piped).filter(
            mayContainPart
          )
          if (captured.length) unknown(captured)
        }
        if (!builtin(expr.callee)) {
          return unknown([...(piped ?? []), ...referencedInstances(expr)])
        }
        if (scalarCalls.has(name)) {
          checkScalar(expr, piped)
          return []
        }
        // A locally drawn cutter is not an imported part. Keep imported tools
        // unresolved since the cut may consume them.
        if (['sketch', 'extrude', 'region'].includes(name)) {
          // A limit such as extrude(to = backstop) can itself be a solid.
          // Only infer a scalar for arguments that require one.
          if (expr.unlabeled) instancesOf(expr.unlabeled, piped)
          for (const { label, arg } of expr.arguments) {
            if (name === 'extrude' && label?.name === 'length')
              checkScalar(arg, piped)
            else instancesOf(arg, piped)
          }
          // Remember a local extrusion explicitly. An untracked copy input
          // elsewhere must not silently become a known local body.
          return name === 'extrude'
            ? [{ count: 1, localBody: true, mayExpand: true }]
            : []
        }
        const inputs: Expr[] = []
        let instances: Expr | undefined
        const args = expr.unlabeled
          ? [{ label: null, arg: expr.unlabeled }, ...expr.arguments]
          : expr.arguments
        for (const { label, arg } of args) {
          const key =
            label?.name ??
            (arg.type === 'Name' &&
            isLocal(arg) &&
            keywords.get(name)?.includes(arg.name.name) &&
            !expr.arguments.some((other) => other.label?.name === arg.name.name)
              ? arg.name.name
              : undefined)
          if (!key) inputs.push(arg)
          else if (name === 'subtract' && key === 'tools') {
            const tools = bodies(instancesOf(arg, piped))
            if (tools.some((tool) => tool.part)) unknown(tools)
          } else {
            if (key === 'instances') instances = arg
            checkScalar(arg, piped)
          }
        }
        const input = bodies(
          inputs.length > 1
            ? arrayOf(inputs, piped)
            : inputs.length
              ? instancesOf(inputs[0], piped)
              : (piped ?? [])
        )
        const transform = [
          'translate',
          'rotate',
          'appearance',
          'hide',
          'subtract',
        ].includes(name)
        const pattern =
          name === 'patternLinear3d' || name === 'patternCircular3d'
        const copy = name === 'clone' || name === 'mirror3d'
        if (!transform && !pattern && !copy) {
          return unknown([...input, ...referencedInstances(expr)])
        }
        for (const { part } of input) if (part) part.kind = 'geometry'
        if (name === 'subtract')
          return input.map((value) => ({ ...value, cut: true }))
        if (transform) return input
        let copies = 1
        if (pattern) {
          const n = numberOf(instances)
          if (
            n === undefined ||
            !Number.isSafeInteger(n) ||
            n < 1 ||
            n > 0xffff_ffff
          )
            return unknown(input)
          copies = n - 1
        }
        if (
          !input.length ||
          input.some((value) => !value.part && !value.localBody)
        )
          return unknown(input)
        for (const { part, count } of input) {
          if (!part || part.quantity === null) continue
          const quantity = part.quantity + count * copies
          if (Number.isSafeInteger(quantity)) part.quantity = quantity
          else unknown([{ part, count }])
        }
        // A cut may produce extra bodies. A named result lets Modeling
        // check the output size. Don't assume an unbound copy is exact.
        return input.map((value) => {
          const result = {
            ...value,
            count: copy ? value.count : value.count * (copies + 1),
          }
          if (value.cut && value.part) unboundCuts.add(result)
          return result
        })
      }
      case 'MemberExpression': {
        const input = instancesOf(expr.object, piped)
        if (expr.computed) checkScalar(expr.property, piped)
        if (!input.length) return []
        const index = numberOf(expr.property)
        if (
          expr.computed &&
          index !== undefined &&
          Number.isSafeInteger(index) &&
          index >= 0
        ) {
          // Patterns emit each seed followed by its copies. Keep runs compact
          // even for very large literal counts.
          let offset = index
          for (const value of input) {
            if (offset < value.count) {
              if (value.group) {
                // Indexing the outer container extracts the entire result.
                // Only indexing the result itself proves it is one body.
                return value.group.length === 1
                  ? value.group
                  : unknown(value.group)
              }
              // An inline index discards the rest of the cut. Only a
              // binding for the full result lets Modeling verify its size.
              if (value.cut && value.part) unboundCuts.add(value)
              return [
                { part: value.part, localBody: value.localBody, count: 1 },
              ]
            }
            // An extrusion can emit one body per region, and a cut can
            // split. A later index may still belong to this input.
            if (value.mayExpand || value.cut) return unknown(input)
            offset -= value.count
          }
        }
        return unknown(input)
      }
      case 'LabelledExpression': {
        const value = instancesOf(expr.expr, piped)
        bindings.set(expr.label.name, value)
        return value
      }
      case 'AscribedExpression':
        return instancesOf(expr.expr, piped)
      case 'FunctionExpression':
        // A definition creates no copies. Its captures matter if it is called.
        return referencedInstances(expr)
      case 'IfExpression':
      case 'ObjectExpression':
        return unknown([...(piped ?? []), ...referencedInstances(expr)])
      case 'BinaryExpression': {
        if (numericExpression(expr)) {
          checkScalar(expr, piped)
          return []
        }
        // KCL also overloads arithmetic for solids. A standalone expression
        // does not prove that the operands are dimensions.
        const refs = referencedInstances(expr, piped)
        if (refs.some(mayContainPart)) return unknown(refs)
        checkScalar(expr, piped, true)
        return []
      }
      case 'UnaryExpression':
      case 'ArrayRangeExpression':
        checkScalar(expr, piped)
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
      if (file) files.add(file)
      else if (item.path.type === 'Foreign')
        files.add(posix.normalize(item.path.path.replaceAll('\\', '/')))
      if (item.selector.type === 'List') {
        for (const entry of item.selector.items) {
          const name = (entry.alias ?? entry.name).name
          if (!valueNames.has(name)) {
            if (file && item.visibility === 'export') partial = true
            continue
          }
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
      if (id.name === 'bom') {
        details = readDetails(init)
        if (details) continue
      }
      if (init.type === 'FunctionExpression') functions.add(id.name)
      const number = numberOf(init)
      if (number !== undefined) numbers.set(id.name, number)
      bindings.set(id.name, instancesOf(init))
    } else if (item.type === 'ExpressionStatement') {
      instancesOf(item.expression)
    }
  }
  const byPart = new Map<ImportedValue, PartDetails | undefined>()
  for (const [name, values] of details ?? []) {
    const part = importedNames.get(name)
    if (part) byPart.set(part, byPart.has(part) ? undefined : values)
  }
  for (const values of bindings.values()) {
    for (const value of values) unboundCuts.delete(value)
  }
  if (unboundCuts.size) unknown([...unboundCuts])
  const rows: ImportedValue[] = []
  for (const part of imports.values()) {
    if (part.kind === 'scalar') continue
    const wholeFile = imports.get(part.file)
    if (wholeFile && wholeFile !== part) {
      // The whole-file import may already include this export.
      wholeFile.quantity = null
      partial = true
      continue
    }
    rows.push(part)
  }
  // The same solid can appear under its imported name and several local aliases.
  const names = new Map<ImportedValue, BomPart['bindings']>()
  const cuts = new Map<ImportedValue, BomPart['bindings']>()
  for (const [name, values] of bindings) {
    if (functions.has(name)) continue
    const count = values.reduce((sum, value) => sum + value.count, 0)
    // Mixed cuts and file modules can be checked for splits without
    // granting ownership of all their bodies to any one row.
    for (const part of new Set(
      values.filter((v) => v.cut).map((v) => v.part)
    )) {
      if (!part) continue
      const checks = cuts.get(part) ?? []
      checks.push({ name, count })
      cuts.set(part, checks)
    }
    const part = values[0]?.part
    if (!part || !values.every((v) => v.part === part)) continue
    const list = names.get(part) ?? []
    list.push({ name, count })
    names.set(part, list)
  }
  // A named import used only in an array could be a dimension or a part.
  // Leave the source report partial until a matching execution confirms its type.
  const candidates = rows.map((part) => ({
    kind: part.kind,
    row: {
      file: part.file,
      name: part.name,
      quantity: part.quantity,
      // A file module lives in a separate namespace. A bare name with the
      // same spelling can come from an unrelated wildcard import.
      bindings: imports.get(part.file) === part ? [] : (names.get(part) ?? []),
      cutResults: cuts.get(part),
      details: byPart.get(part),
    },
  }))
  function report(classify?: Classify): BillOfMaterials {
    let incomplete = partial
    const parts: BomPart[] = []
    for (const { kind, row } of candidates) {
      const seed = row.bindings[0]
      const resolved = kind ?? (seed && classify?.(seed.name))
      if (!resolved) incomplete = true
      if (resolved === 'geometry') parts.push(row)
    }
    const sum = parts.reduce((total, part) => total + (part.quantity ?? 0), 0)
    return {
      parts,
      total: incomplete || !Number.isSafeInteger(sum) ? null : sum,
    }
  }
  return {
    ...report(),
    files: [...files],
    resolve: candidates.some(({ kind }) => !kind) ? report : undefined,
  }
}

export function parseBillOfMaterials(contents: string, wasm: ModuleType) {
  const parsed = parse(contents, wasm)
  if (isErr(parsed) || !resultIsOk(parsed)) {
    return new Error('Fix the assembly’s KCL syntax to update the BOM.')
  }
  return billOfMaterials(parsed.program)
}
