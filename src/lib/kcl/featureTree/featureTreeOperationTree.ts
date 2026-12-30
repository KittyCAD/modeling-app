import type { Operation } from '@rust/kcl-lib/bindings/Operation'

import {
  getOperationsForModule,
  type OperationsByModule,
  type Program,
  type SourceRange,
} from '@src/lang/wasm'
import {
  filterOperations,
  groupNestedOperations,
  groupOperationTypeStreaks,
} from '@src/lib/operationGrouping'
import { getModuleId, isArray } from '@src/lib/utils'

type ModuleInstanceOperation = Extract<Operation, { type: 'ModuleInstance' }>
type StdLibCallOperation = Extract<Operation, { type: 'StdLibCall' }>

export type OperationTreeBranch = {
  parent: ModuleInstanceOperation
  children: OperationTreeNode[]
}

export type FunctionDefinition = {
  type: 'FunctionDefinition'
  name: string
  sourceRange: SourceRange
}

export type OperationTreeNode =
  | Operation
  | Operation[]
  | OperationTreeBranch
  | FunctionDefinition

export function isOperationTreeBranch(
  node: OperationTreeNode
): node is OperationTreeBranch {
  return !isArray(node) && 'parent' in node && 'children' in node
}

/** Source ranges repeat when a function body executes more than once. */
export function getOperationTreeNodeKey(
  node: OperationTreeNode,
  siblingIndex: number
): string {
  return `${getOperationTreeNodeSourceKey(node)}-${siblingIndex}`
}

function getOperationTreeNodeSourceKey(node: OperationTreeNode): string {
  if (isArray(node)) {
    const first = node[0]
    const last = node[node.length - 1]
    return `group-${
      first?.type ?? 'unknown'
    }-${first ? getOperationKey(first) : 'start'}-${
      last ? getOperationKey(last) : 'end'
    }`
  }

  if (isOperationTreeBranch(node)) {
    return `module-${getModuleInstanceKey(node.parent)}`
  }

  return getOperationKey(node)
}

export function getOperationKey(
  operation: Operation | FunctionDefinition
): string {
  return `${operation.type}-${
    'name' in operation ? operation.name : 'anonymous'
  }-${'sourceRange' in operation ? operation.sourceRange.join('-') : 'start'}`
}

/**
 * Finds the same visible stdlib operation after a source rewrite by preserving its
 * index among all visible operations in the same module.
 */
export function findSameVisibleStdLibOperationAfterSourceChange(input: {
  operation: StdLibCallOperation
  beforeOperations: Operation[]
  afterOperations: Operation[]
}): StdLibCallOperation | undefined {
  const beforeOperations = getVisibleSameModuleOperations(
    input.beforeOperations,
    input.operation
  )
  const operationIndex = beforeOperations.findIndex((operation) =>
    isSameSourceOperation(operation, input.operation)
  )
  if (operationIndex === -1) {
    return undefined
  }

  const afterOperations = getVisibleSameModuleOperations(
    input.afterOperations,
    input.operation
  )
  if (beforeOperations.length !== afterOperations.length) {
    return undefined
  }

  const operation = afterOperations[operationIndex]
  if (
    operation?.type !== 'StdLibCall' ||
    operation.name !== input.operation.name
  ) {
    return undefined
  }

  return operation
}

/**
 * Returns operations visible in the feature tree for the same module as the
 * given operation.
 */
function getVisibleSameModuleOperations(
  operations: Operation[],
  operation: StdLibCallOperation
): Operation[] {
  const moduleId = getOperationModuleId(operation)
  return filterOperations(operations).filter(
    (candidate) => getOperationModuleId(candidate) === moduleId
  )
}

/**
 * Returns the module id encoded in an operation's source range.
 */
function getOperationModuleId(operation: Operation): number | undefined {
  return 'sourceRange' in operation
    ? getModuleId(operation.sourceRange)
    : undefined
}

/**
 * Checks whether two operations point at the same source operation before a
 * rewrite changes ranges.
 */
function isSameSourceOperation(left: Operation, right: Operation): boolean {
  if (left === right) {
    return true
  }
  if (
    left.type !== right.type ||
    !('sourceRange' in left) ||
    !('sourceRange' in right)
  ) {
    return false
  }

  return (
    left.sourceRange[0] === right.sourceRange[0] &&
    left.sourceRange[1] === right.sourceRange[1] &&
    left.sourceRange[2] === right.sourceRange[2]
  )
}

// Calls come from execution, but a function can be defined without ever running.
function functionDefinitions(program?: Program | null): FunctionDefinition[] {
  const definitions: FunctionDefinition[] = []
  for (const statement of program?.body ?? []) {
    if (
      statement.type !== 'VariableDeclaration' ||
      statement.declaration.init.type !== 'FunctionExpression'
    )
      continue

    const hidden = statement.outerAttrs?.some((attribute) =>
      attribute.properties?.some(
        ({ key, value }) =>
          key.name === 'feature_tree' &&
          value.type === 'Literal' &&
          value.value === false
      )
    )
    if (!hidden) {
      definitions.push({
        type: 'FunctionDefinition',
        name: statement.declaration.id.name,
        sourceRange: [statement.start, statement.end, statement.moduleId],
      })
    }
  }
  return definitions
}

function buildModuleOperationList(
  operations: Operation[],
  program?: Program | null
) {
  const items = groupNestedOperations(
    filterOperations(operations),
    operations,
    (groupBegin) => groupBegin.group.type === 'SketchBlock'
  )
  const definitions = functionDefinitions(program)
  const nodes: (Operation | Operation[] | FunctionDefinition)[] = []
  let next = 0

  // Keep each definition in source order, outside any parameter or sketch group.
  let pending: Operation[] = []
  function flush() {
    if (!pending.length) return
    for (const row of groupOperationTypeStreaks(pending, [
      'VariableDeclaration',
    ])) {
      nodes.push(row)
    }
    pending = []
  }
  for (const item of items) {
    const first = isArray(item) ? item[0] : item
    if ('sourceRange' in first) {
      while (
        next < definitions.length &&
        definitions[next].sourceRange[0] < first.sourceRange[0]
      ) {
        flush()
        nodes.push(definitions[next++])
      }
    }
    if (isArray(item)) {
      flush()
      nodes.push(item)
    } else {
      pending.push(item)
    }
  }
  flush()
  return nodes.concat(definitions.slice(next))
}

export function buildOperationTree(
  operationsByModule: OperationsByModule,
  moduleId: number,
  program?: Program | null
): OperationTreeNode[] {
  const expandedModules = new Set<number>()
  const nodes = buildModuleOperationTree(
    operationsByModule,
    moduleId,
    new Set(),
    expandedModules,
    program
  )
  const displayedModuleInstances = new Set<string>()
  collectModuleInstanceKeys(nodes, displayedModuleInstances)

  for (const operations of Object.values(operationsByModule.map)) {
    for (const operation of operations ?? []) {
      if (operation.type !== 'ModuleInstance') {
        continue
      }

      const key = getModuleInstanceKey(operation)
      if (displayedModuleInstances.has(key)) {
        continue
      }

      // Skip if this module was already expanded elsewhere in the tree.
      if (expandedModules.has(operation.moduleId)) {
        continue
      }

      const node = {
        parent: operation,
        children: buildModuleOperationTree(
          operationsByModule,
          operation.moduleId,
          new Set([operation.sourceRange[2]]),
          expandedModules
        ),
      }
      nodes.push(node)
      collectModuleInstanceKeys([node], displayedModuleInstances)
    }
  }

  return nodes
}

function getModuleInstanceKey(operation: ModuleInstanceOperation): string {
  return `${operation.moduleId}-${operation.sourceRange.join('-')}`
}

function collectModuleInstanceKeys(
  nodes: OperationTreeNode[],
  keys: Set<string>
) {
  for (const node of nodes) {
    if (isArray(node)) {
      for (const operation of node) {
        if (operation.type === 'ModuleInstance') {
          keys.add(getModuleInstanceKey(operation))
        }
      }
      continue
    }

    if (isOperationTreeBranch(node)) {
      keys.add(getModuleInstanceKey(node.parent))
      collectModuleInstanceKeys(node.children, keys)
      continue
    }

    if (node.type === 'ModuleInstance') {
      keys.add(getModuleInstanceKey(node))
    }
  }
}

function buildModuleOperationTree(
  operationsByModule: OperationsByModule,
  moduleId: number,
  path: Set<number>,
  expandedModules: Set<number>,
  program?: Program | null
): OperationTreeNode[] {
  if (path.has(moduleId)) {
    return []
  }

  const nextPath = new Set(path)
  nextPath.add(moduleId)

  return buildModuleOperationList(
    getOperationsForModule(operationsByModule, moduleId),
    program
  ).map((item) => {
    if (isArray(item) || item.type !== 'ModuleInstance') {
      return item
    }

    // Only expand a module's children the first time it appears in the tree.
    // Subsequent references to the same module render as a leaf row.
    if (expandedModules.has(item.moduleId)) {
      return item
    }
    expandedModules.add(item.moduleId)

    return {
      parent: item,
      children: buildModuleOperationTree(
        operationsByModule,
        item.moduleId,
        nextPath,
        expandedModules
      ),
    }
  })
}
