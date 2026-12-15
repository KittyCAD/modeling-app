import type { KCLNode } from '@src/lang/queryAst'
import { filterArtifacts, getFaceCodeRef } from '@src/lang/std/artifactGraph'
import type {
  ArrayExpression,
  ArtifactGraph,
  BinaryExpression,
  CallExpressionKw,
  Expr,
  Literal,
  LiteralValue,
  NumericSuffix,
  PathToNode,
} from '@src/lang/wasm'
import { isArray, isOverlap } from '@src/lib/utils'
import type { Selections } from '@src/machines/modelingSharedTypes'

import type { Point3d } from '@rust/kcl-lib/bindings/ModelingCmd'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import type { SourceRange } from '@rust/kcl-lib/bindings/SourceRange'

export function forceSuffix(unitStr: string): NumericSuffix {
  switch (unitStr) {
    case 'None':
    case 'Count':
    case 'Length':
    case 'Angle':
    case 'Mm':
    case 'Cm':
    case 'M':
    case 'Inch':
    case 'Ft':
    case 'Yd':
    case 'Deg':
    case 'Rad':
    case 'Unknown':
      return unitStr
    default:
      return 'Mm' // default to Mm if unknown
  }
}

/**
 * Create a SourceRange for the top-level module.
 */
export function topLevelRange(start: number, end: number): SourceRange {
  return [start, end, 0]
}

/**
 * Returns true if this source range is from the file being executed.  Returns
 * false if it's from a file that was imported.
 */
export function isTopLevelModule(range: SourceRange): boolean {
  return range[2] === 0
}

/**
 * Updates pathToNode body indices to account for the insertion of an expression
 * PathToNode expression is after the insertion index, that the body index is incremented
 * Negative insertion index means no insertion
 */
export function updatePathToNodePostExprInjection(
  pathToNode: PathToNode,
  exprInsertIndex: number
): PathToNode {
  if (exprInsertIndex < 0) return pathToNode
  const bodyIndex = Number(pathToNode[1][0])
  if (bodyIndex < exprInsertIndex) return pathToNode
  const clone = structuredClone(pathToNode)
  clone[1][0] = bodyIndex + 1
  return clone
}

export function updateSketchDetailsNodePaths({
  sketchEntryNodePath,
  sketchNodePaths,
  planeNodePath,
  exprInsertIndex,
}: {
  sketchEntryNodePath: PathToNode
  sketchNodePaths: Array<PathToNode>
  planeNodePath: PathToNode
  exprInsertIndex: number
}) {
  return {
    updatedSketchEntryNodePath: updatePathToNodePostExprInjection(
      sketchEntryNodePath,
      exprInsertIndex
    ),
    updatedSketchNodePaths: sketchNodePaths.map((path) =>
      updatePathToNodePostExprInjection(path, exprInsertIndex)
    ),
    updatedPlaneNodePath: updatePathToNodePostExprInjection(
      planeNodePath,
      exprInsertIndex
    ),
  }
}

export function isCursorInSketchCommandRange(
  artifactGraph: ArtifactGraph,
  selectionRanges: Selections
): string | false {
  const overlappingEntries = filterArtifacts(
    {
      types: ['segment', 'path', 'plane', 'cap', 'wall'],
      predicate: (artifact) => {
        const codeRefRange = getFaceCodeRef(artifact)?.range
        return selectionRanges.graphSelections.some(
          (selection: { codeRef?: { range?: [number, number, number] } }) => {
            const selRange = selection?.codeRef?.range
            return (
              isArray(selRange) &&
              selRange.length >= 3 &&
              isArray(codeRefRange) &&
              isOverlap(selRange, codeRefRange)
            )
          }
        )
      },
    },
    artifactGraph
  )
  const firstEntry = [...overlappingEntries.values()]?.[0]
  const parentId =
    firstEntry?.type === 'segment'
      ? firstEntry.pathId
      : ((firstEntry?.type === 'plane' ||
            firstEntry?.type === 'cap' ||
            firstEntry?.type === 'wall') &&
            firstEntry.pathIds?.length) ||
          false
        ? firstEntry.pathIds[0]
        : false

  return parentId
    ? parentId
    : [...overlappingEntries].find(
        ([, artifact]) => artifact.type === 'path'
      )?.[0] || false
}

export function isSketchBlock(expr: KCLNode): expr is Node<CallExpressionKw> & {
  block: NonNullable<CallExpressionKw['block']>
} {
  if (expr.type !== 'CallExpressionKw' || expr.block === undefined) return false

  switch (expr.block.staticContext ?? 'byCalleeName') {
    case 'byCalleeName':
      return (
        expr.callee.name.name === 'sketch' &&
        !expr.callee.abs_path &&
        expr.callee.path.length === 0
      )
    case 'general':
      return false
    case 'sketch':
      return true
  }
}

export function isCallExpressionKw(e: any): e is CallExpressionKw {
  return e && e.type === 'CallExpressionKw'
}

export function isArrayExpression(e: any): e is ArrayExpression {
  return e && e.type === 'ArrayExpression'
}

export function isLiteral(e: any): e is Literal {
  return e && e.type === 'Literal'
}

export function isBinaryExpression(e: any): e is BinaryExpression {
  return e && e.type === 'BinaryExpression'
}

/**
Search the keyword arguments from a call for an argument with this label.
*/
export function findKwArg(
  label: string,
  call: CallExpressionKw
): Expr | undefined {
  return call?.arguments?.find((arg) => {
    return arg.label?.name === label
  })?.arg
}

/**
Search the keyword arguments from a call for an argument with this label,
returns the index of the argument as well.
*/
export function findKwArgWithIndex(
  label: string,
  call: CallExpressionKw
): { expr: Expr; argIndex: number } | undefined {
  const index = call.arguments.findIndex((arg) => {
    return arg.label?.name === label
  })
  return index >= 0
    ? { expr: call.arguments[index].arg, argIndex: index }
    : undefined
}

/**
Search the keyword arguments from a call for an argument with one of these labels.
*/
export function findKwArgAny(
  labels: string[],
  call: CallExpressionKw
): Expr | undefined {
  return call.arguments.find((arg) => {
    return labels.includes(arg.label?.name || '')
  })?.arg
}

/**
Search the keyword arguments from a call for an argument with one of these labels.
*/
export function findKwArgAnyIndex(
  labels: string[],
  call: CallExpressionKw
): number | undefined {
  const index = call.arguments.findIndex((arg) => {
    return labels.includes(arg.label?.name || '')
  })
  if (index == -1) {
    return undefined
  } else {
    return index
  }
}

export function isAbsolute(call: CallExpressionKw): boolean {
  return findKwArgAny(['endAbsolute'], call) !== undefined
}

export function isLiteralValueNumber(
  e: LiteralValue
): e is { value: number; suffix: NumericSuffix } {
  return (
    typeof e === 'object' &&
    'value' in e &&
    typeof e.value === 'number' &&
    'suffix' in e &&
    typeof e.suffix === 'string'
  )
}

export function crossProduct(a: Point3d, b: Point3d): Point3d {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  }
}

export type Coords2d = [number, number]

export function isLiteralArrayOrStatic(
  val: Expr | [Expr, Expr] | [Expr, Expr, Expr] | undefined
): boolean {
  if (!val) return false

  if (isArray(val)) {
    const a = val[0]
    const b = val[1]
    return isLiteralArrayOrStatic(a) && isLiteralArrayOrStatic(b)
  }
  return (
    val.type === 'Literal' ||
    (val.type === 'UnaryExpression' && val.argument.type === 'Literal')
  )
}

export function isNotLiteralArrayOrStatic(
  val: Expr | [Expr, Expr] | [Expr, Expr, Expr]
): boolean {
  if (isArray(val)) {
    const a = val[0]
    const b = val[1]
    return isNotLiteralArrayOrStatic(a) && isNotLiteralArrayOrStatic(b)
  }
  return (
    (val.type !== 'Literal' && val.type !== 'UnaryExpression') ||
    (val.type === 'UnaryExpression' && val.argument.type !== 'Literal')
  )
}

export type PathToNodeMap = { [key: number]: PathToNode }
