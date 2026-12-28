import type { Operation } from '@rust/kcl-lib/bindings/Operation'
import { filterOperations } from '@src/lib/operationGrouping'
import { getModuleId } from '@src/lib/utils'

type StdLibCallOperation = Extract<Operation, { type: 'StdLibCall' }>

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
