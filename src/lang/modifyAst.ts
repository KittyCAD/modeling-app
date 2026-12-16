import type { Node } from '@rust/kcl-lib/bindings/Node'

import {
  createArrayExpression,
  createAnnotation,
  createCallExpressionStdLibKw,
  createExpressionStatement,
  createImportAsSelector,
  createImportStatement,
  createLabeledArg,
  createLiteral,
  createLocalName,
  createMemberExpression,
  createPipeExpression,
  createVariableDeclaration,
  findUniqueName,
} from '@src/lang/create'
import {
  findAllPreviousVariables,
  getBodyIndex,
  getNodeFromPath,
  getSettingsAnnotation,
  getSketchSegmentName,
  getVariableExprsFromSelection,
  getSketchVariableNameFromNodePath,
  isNodeSafeToReplace,
  isNodeSafeToReplacePath,
  stringifyPathToNode,
  valueOrVariable,
} from '@src/lang/queryAst'
import { ARG_INDEX_FIELD, LABELED_ARG_FIELD } from '@src/lang/queryAstConstants'
import type { SimplifiedArgDetails } from '@src/lang/std/stdTypes'
import type { PathToNodeMap } from '@src/lang/util'
import type {
  ArtifactGraph,
  CallExpressionKw,
  Expr,
  ExpressionStatement,
  LabeledArg,
  NumericSuffix,
  PathToNode,
  PipeExpression,
  Program,
  SourceRange,
  VariableMap,
} from '@src/lang/wasm'
import { baseUnitToNumericSuffix } from '@src/lang/wasm'
import type {
  KclCommandValue,
  KclExpression,
  KclExpressionWithVariable,
} from '@src/lib/commandTypes'
import {
  DEFAULT_LENGTH_UNIT_CONVERSION_DECIMAL_PLACES,
  KCL_DEFAULT_CONSTANT_PREFIXES,
} from '@src/lib/constants'

import { ARG_AT } from '@src/lang/constants'
import {
  getOriginalSegmentArtifact,
  getSketchBlockForArtifact,
} from '@src/lang/std/artifactGraph'
import {
  type removeSingleConstraint as RemoveSingleConstraintFn,
  type transformAstSketchLines as TransformAstSketchLinesFn,
} from '@src/lang/std/sketchcombos'
import { isLiteralArrayOrStatic } from '@src/lang/util'
import { err, trap } from '@src/lib/trap'
import { isArray } from '@src/lib/utils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type {
  EngineRegionSelection,
  Selections,
} from '@src/machines/modelingSharedTypes'

export function addSketchTo(
  node: Node<Program>,
  axis: 'xy' | 'xz' | 'yz',
  wasmInstance: ModuleType,
  name = ''
): { modifiedAst: Program; id: string; pathToNode: PathToNode } {
  const _node = { ...node }
  const _name =
    name || findUniqueName(node, KCL_DEFAULT_CONSTANT_PREFIXES.SKETCH)

  const startSketchOn = createCallExpressionStdLibKw(
    'startSketchOn',
    createLiteral(axis.toUpperCase(), wasmInstance),
    []
  )
  const startProfile = createCallExpressionStdLibKw('startProfile', null, [
    createLabeledArg(ARG_AT, createLiteral('default', wasmInstance)),
  ])
  const initialLineTo = createCallExpressionStdLibKw(
    'line',
    null, // Assumes this is being called in a pipeline, so the first arg is optional and if not given, will become pipeline substitution.
    [createLabeledArg('end', createLiteral('default', wasmInstance))]
  )

  const pipeBody = [startSketchOn, startProfile, initialLineTo]

  const variableDeclaration = createVariableDeclaration(
    _name,
    createPipeExpression(pipeBody)
  )

  _node.body = [...node.body, variableDeclaration]
  let sketchIndex = _node.body.length - 1
  let pathToNode: PathToNode = [
    ['body', ''],
    [sketchIndex, 'index'],
    ['declaration', 'VariableDeclaration'],
    ['init', 'VariableDeclarator'],
  ]
  if (axis !== 'xy') {
    pathToNode = [...pathToNode, ['body', ''], ['0', 'index']]
  }

  return {
    modifiedAst: _node,
    id: _name,
    pathToNode,
  }
}

/**
Set the keyword argument to the given value.
Returns true if it overwrote an existing argument.
Returns false if no argument with the label existed before.
Returns 'no-mutate' if the label was found, but the value is constrained and not
mutated.
Also do some checks to see if it's actually trying to set a constraint on
a sketch line that's already fully constrained, and if so, duplicates the arg.
WILL BE FIXED SOON.
*/
export function mutateKwArg(
  label: string,
  node: CallExpressionKw,
  val: Expr
): boolean | 'no-mutate' {
  for (let i = 0; i < node.arguments.length; i++) {
    const arg = node.arguments[i]
    if (arg.label?.name === label) {
      if (isLiteralArrayOrStatic(val) && isLiteralArrayOrStatic(arg.arg)) {
        node.arguments[i].arg = val
        return true
      } else if (
        arg.arg.type === 'ArrayExpression' &&
        val.type === 'ArrayExpression'
      ) {
        const arrExp = arg.arg
        arrExp.elements.forEach((element, i) => {
          if (isLiteralArrayOrStatic(element)) {
            arrExp.elements[i] = val.elements[i]
          }
        })
        return true
      }
      // The label was found, but the value is not a literal or static.
      return 'no-mutate'
    }
  }
  node.arguments.push(createLabeledArg(label, val))
  return false
}

/**
Mutates the given node by removing the labeled arguments.
*/
export function removeKwArgs(labels: string[], node: CallExpressionKw) {
  for (const label of labels) {
    const i = node.arguments.findIndex((la) => la.label?.name === label)
    if (i == -1) {
      continue
    }
    node.arguments.splice(i, 1)
  }
}

/**
 * Add an import call to load a part
 */
export function addModuleImport({
  ast,
  path,
  localName,
  representation,
}: {
  ast: Node<Program>
  path: string
  localName: string
  representation?: 'mesh' | 'brep'
}): {
  modifiedAst: Node<Program>
  pathToNode: PathToNode
} {
  const modifiedAst = structuredClone(ast)

  // Add import statement
  const importStatement = createImportStatement(
    createImportAsSelector(localName),
    { type: 'Kcl', filename: path }
  )
  if (representation) {
    importStatement.outerAttrs = [
      createAnnotation({
        targetRepresentation: createLocalName(representation),
      }),
    ]
  }
  const lastImportIndex = modifiedAst.body.findLastIndex(
    (v) => v.type === 'ImportStatement'
  )
  const importIndex = lastImportIndex + 1 // either -1 + 1 = 0 or after the last import
  modifiedAst.body.splice(importIndex, 0, importStatement)
  const pathToNode: PathToNode = [
    ['body', ''],
    [importIndex, 'index'],
    ['path', 'ImportStatement'],
  ]

  return {
    modifiedAst,
    pathToNode,
  }
}

/**
 * Return a modified clone of an AST with a named constant inserted into the body
 */
export function insertNamedConstant({
  node,
  newExpression,
}: {
  node: Node<Program>
  newExpression: KclExpressionWithVariable
}): Node<Program> {
  const ast = structuredClone(node)
  ast.body.splice(
    newExpression.insertIndex,
    0,
    newExpression.variableDeclarationAst
  )
  return ast
}

export function splitPathAtLastIndex(pathToNode: PathToNode): {
  path: PathToNode
  index: number
} {
  const last = pathToNode[pathToNode.length - 1]
  if (last && typeof last[0] === 'number') {
    return {
      path: pathToNode.slice(0, -1),
      index: last[0],
    }
  } else if (pathToNode.length === 0) {
    return {
      path: [],
      index: -1,
    }
  }
  return splitPathAtLastIndex(pathToNode.slice(0, -1))
}

export function splitPathAtPipeExpression(pathToNode: PathToNode): {
  path: PathToNode
  index: number
} {
  const last = pathToNode[pathToNode.length - 1]

  if (
    last &&
    last[1] === 'index' &&
    pathToNode?.[pathToNode.length - 2]?.[1] === 'PipeExpression' &&
    typeof last[0] === 'number'
  ) {
    return {
      path: pathToNode.slice(0, -1),
      index: last[0],
    }
  } else if (pathToNode.length === 0) {
    return {
      path: [],
      index: -1,
    }
  }

  return splitPathAtPipeExpression(pathToNode.slice(0, -1))
}

/**
 * Replace a
 */
export function replaceValueAtNodePath({
  ast,
  pathToNode,
  newExpressionString,
  wasmInstance,
}: {
  ast: Node<Program>
  pathToNode: PathToNode
  newExpressionString: string
  wasmInstance: ModuleType
}) {
  const replaceCheckResult = isNodeSafeToReplacePath(
    ast,
    pathToNode,
    wasmInstance
  )
  if (err(replaceCheckResult)) {
    return replaceCheckResult
  }
  const { isSafe, value, replacer } = replaceCheckResult

  if (!isSafe || value.type === 'Name') {
    return new Error('Not safe to replace')
  }

  return replacer(ast, newExpressionString)
}

export function moveValueIntoNewVariable(
  ast: Node<Program>,
  memVars: VariableMap,
  sourceRange: SourceRange,
  variableName: string,
  wasmInstance: ModuleType
): {
  modifiedAst: Node<Program>
  pathToReplacedNode?: PathToNode
} {
  const meta = isNodeSafeToReplace(ast, sourceRange, wasmInstance)
  if (trap(meta)) return { modifiedAst: ast }
  const { isSafe, value, replacer } = meta
  if (!isSafe || value.type === 'Name') return { modifiedAst: ast }

  const { insertIndex } = findAllPreviousVariables(
    ast,
    memVars,
    sourceRange,
    wasmInstance
  )
  let _node = structuredClone(ast)
  const replaced = replacer(_node, variableName)
  if (trap(replaced)) return { modifiedAst: ast }

  const { modifiedAst, pathToReplaced } = replaced
  _node = modifiedAst
  _node.body.splice(
    insertIndex,
    0,
    createVariableDeclaration(variableName, value)
  )
  return { modifiedAst: _node, pathToReplacedNode: pathToReplaced }
}

/**
 * Deletes a standalone top level statement from the AST
 * Used for removing both unassigned statements and variable declarations
 *
 * @param ast The AST to modify
 * @param pathToNode The path to the node to delete
 */
export function deleteTopLevelStatement(
  ast: Node<Program>,
  pathToNode: PathToNode
): Error | undefined {
  const pathStep = pathToNode[1]
  if (!isArray(pathStep) || typeof pathStep[0] !== 'number') {
    return new Error(
      'Invalid pathToNode structure: expected a number at path[1][0]'
    )
  }
  const statementIndex: number = pathStep[0]
  ast.body.splice(statementIndex, 1)

  updateCommentIndicesAfterDelete(ast, statementIndex)
}

/**
 * Deletes a value from the unlabeled argument of a standard library function.
 */
export function deleteTermFromUnlabeledArgumentArray(
  ast: Node<Program>,
  pathToNode: PathToNode,
  wasmInstance: ModuleType,
  termToDelete: string
): Error | Node<Program> {
  const pathStep = pathToNode[1]
  if (!isArray(pathStep) || typeof pathStep[0] !== 'number') {
    return new Error(
      'Invalid pathToNode structure: expected a number at path[1][0]'
    )
  }
  const newAst = structuredClone(ast)
  const nodeToEdit = getNodeFromPath<Node<CallExpressionKw>>(
    newAst,
    pathToNode,
    wasmInstance,
    'CallExpressionKw'
  )
  if (err(nodeToEdit)) {
    return nodeToEdit
  }

  if (nodeToEdit.node.unlabeled === null) {
    return new Error('Missing unlabeled argument, cannot edit it')
  }
  if (nodeToEdit.node.unlabeled.type !== 'ArrayExpression') {
    return new Error('Unlabeled argument is not an array, cannot edit it')
  }

  // Remove any literal array members that match the term to be deleted
  nodeToEdit.node.unlabeled.elements =
    nodeToEdit.node.unlabeled.elements.filter(
      (v) =>
        !(
          v.type === 'Name' &&
          v.name.type === 'Identifier' &&
          v.name.name === termToDelete
        )
    )

  return newAst
}

function updateCommentIndicesAfterDelete(
  ast: Node<Program>,
  deletedIndex: number
) {
  const nonCodeMeta = ast.nonCodeMeta
  const nonCodeNodes = nonCodeMeta?.nonCodeNodes
  if (nonCodeNodes) {
    Object.keys(nonCodeNodes)
      // Note: ascending order by key is assumed, which is the case currently.
      .forEach((key) => {
        const index = Number(key) // index points to the top level profile AFTER which to place the comment
        const indexIsValid = index > 0 || index === 0
        if (indexIsValid && index >= deletedIndex) {
          const currentTarget = nonCodeNodes[index]
          if (currentTarget) {
            const newIndex = index - 1
            if (newIndex >= 0) {
              // Move index up by one, if there is already one, just add to it
              const newTarget = nonCodeNodes[index - 1]
              if (newTarget) {
                nonCodeNodes[index - 1] = [...newTarget, ...currentTarget]
              } else {
                // Just move up, nothing is there
                nonCodeNodes[index - 1] = currentTarget
              }
            } else {
              // the first top level statement was deleted -> move comment to nonCodeMeta.startNodes
              if (!nonCodeMeta.startNodes) {
                nonCodeMeta.startNodes = []
              }
              nonCodeMeta?.startNodes.push(...currentTarget)
            }
            delete nonCodeNodes[index]
          }
        }
      })
  }
}

export function removeSingleConstraintInfo(
  pathToCallExp: PathToNode,
  argDetails: SimplifiedArgDetails,
  ast: Node<Program>,
  memVars: VariableMap,
  removeSingleConstraint: typeof RemoveSingleConstraintFn,
  transformAstSketchLines: typeof TransformAstSketchLinesFn,
  wasmInstance: ModuleType
):
  | {
      modifiedAst: Node<Program>
      pathToNodeMap: PathToNodeMap
    }
  | false {
  const transform = removeSingleConstraint({
    pathToCallExp,
    inputDetails: argDetails,
    ast,
    wasmInstance,
  })
  if (!transform) return false
  const retval = transformAstSketchLines({
    ast,
    selectionRanges: [pathToCallExp],
    transformInfos: [transform],
    memVars,
    referenceSegName: '',
    wasmInstance,
  })
  if (err(retval)) return false
  return retval
}

export function insertVariableAndOffsetPathToNode(
  variable: KclCommandValue,
  modifiedAst: Node<Program>,
  pathToNode?: PathToNode
) {
  if ('variableName' in variable && variable.variableName) {
    modifiedAst.body.splice(
      variable.insertIndex,
      0,
      variable.variableDeclarationAst
    )
    if (pathToNode && pathToNode[1] && typeof pathToNode[1][0] === 'number') {
      pathToNode[1][0]++
    }
  }
}

function getSegmentExprForEngineRegion({
  segmentId,
  sketchId,
  sketchVarName,
  modifiedAst,
  artifactGraph,
  wasmInstance,
}: {
  segmentId: string
  sketchId: string
  sketchVarName: string
  modifiedAst: Node<Program>
  artifactGraph: ArtifactGraph
  wasmInstance: ModuleType
}): Error | Expr {
  const segmentArtifact = getOriginalSegmentArtifact(segmentId, artifactGraph)
  if (!segmentArtifact) {
    return new Error("Couldn't retrieve region segment artifact")
  }

  const sketchArtifact = getSketchBlockForArtifact(
    segmentArtifact,
    artifactGraph
  )
  if (sketchArtifact?.id !== sketchId) {
    return new Error('Region segment is not part of the selected sketch')
  }

  const segmentVarName = getSketchSegmentName(
    modifiedAst,
    segmentArtifact.id,
    artifactGraph,
    wasmInstance
  )
  if (!segmentVarName) {
    return new Error("Couldn't retrieve region segment variable")
  }

  return createMemberExpression(sketchVarName, segmentVarName)
}

export function insertRegionVariablesAndOffsetPathToNode({
  engineRegions,
  modifiedAst,
  artifactGraph,
  wasmInstance,
}: {
  engineRegions: EngineRegionSelection[]
  modifiedAst: Node<Program>
  artifactGraph: ArtifactGraph
  wasmInstance: ModuleType
}): Error | Expr[] {
  if (engineRegions.length === 0) {
    return []
  }

  const pointRegions = engineRegions.filter(({ point }) => point)
  let unitSuffix: NumericSuffix | undefined
  if (pointRegions.length > 0) {
    const settings = getSettingsAnnotation(modifiedAst, wasmInstance)
    if (err(settings)) {
      return settings
    }
    unitSuffix = baseUnitToNumericSuffix(settings.defaultLengthUnit)
  }

  let insertIndex = modifiedAst.body.length
  const regionExprs: Expr[] = []
  for (const [index, regionSelection] of engineRegions.entries()) {
    const sketchArtifact = artifactGraph.get(regionSelection.sketchId)
    if (!sketchArtifact || sketchArtifact.type !== 'sketchBlock') {
      return new Error("Couldn't retrieve sketch block artifact")
    }
    const sketchVarName = getSketchVariableNameFromNodePath(
      sketchArtifact.codeRef.pathToNode,
      modifiedAst,
      wasmInstance
    )
    if (!sketchVarName) {
      return new Error("Couldn't retrieve sketch block variable")
    }

    let regionExpr: Expr
    if (regionSelection.resolvableIntersectionInfo) {
      const {
        segment,
        intersection_segment: intersectionSegment,
        intersection_count: intersectionCount,
        intersection_index: intersectionIndex,
        curve_clockwise: curveClockwise,
      } = regionSelection.resolvableIntersectionInfo
      // Closed primitive curves, such as circles, can report the same curve as
      // both the walking curve and intersecting curve. KCL only needs that curve
      // once to resolve the region.
      const segmentIds =
        segment === intersectionSegment
          ? [segment]
          : [segment, intersectionSegment]

      const segmentExprs: Expr[] = []
      for (const segmentId of segmentIds) {
        const segmentExpr = getSegmentExprForEngineRegion({
          segmentId,
          sketchId: regionSelection.sketchId,
          sketchVarName,
          modifiedAst,
          artifactGraph,
          wasmInstance,
        })
        if (err(segmentExpr)) {
          return segmentExpr
        }
        segmentExprs.push(segmentExpr)
      }

      const labeledArgs = [
        createLabeledArg('segments', createArrayExpression(segmentExprs)),
      ]
      // KCL defaults to -1, which resolves the last intersection.
      // The engine reports that same case as the final zero-based index.
      if (intersectionIndex !== intersectionCount - 1) {
        labeledArgs.push(
          createLabeledArg(
            'intersectionIndex',
            createLiteral(intersectionIndex, wasmInstance)
          )
        )
      }
      if (curveClockwise) {
        labeledArgs.push(createLabeledArg('direction', createLocalName('CW')))
      }

      regionExpr = createCallExpressionStdLibKw('region', null, labeledArgs)
    } else {
      const { x, y } = regionSelection.point
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return new Error('Region point coordinates are invalid')
      }
      if (!unitSuffix) {
        return new Error("Couldn't retrieve region point unit suffix")
      }

      const decimals = DEFAULT_LENGTH_UNIT_CONVERSION_DECIMAL_PLACES
      regionExpr = createCallExpressionStdLibKw('region', null, [
        createLabeledArg(
          'point',
          createArrayExpression([
            createLiteral(x, wasmInstance, unitSuffix, decimals),
            createLiteral(y, wasmInstance, unitSuffix, decimals),
          ])
        ),
        createLabeledArg('sketch', createLocalName(sketchVarName)),
      ])
    }

    const variableName = findUniqueName(modifiedAst, 'region')
    const variableIdentifierAst = createLocalName(variableName)
    insertVariableAndOffsetPathToNode(
      {
        valueAst: regionExpr,
        valueText: '',
        valueCalculated: '',
        variableName,
        variableDeclarationAst: createVariableDeclaration(
          variableName,
          regionExpr
        ),
        variableIdentifierAst,
        insertIndex: insertIndex + index,
      },
      modifiedAst
    )

    regionExprs.push(variableIdentifierAst)
  }

  return regionExprs
}

// Create an array expression for variables,
// or keep it null if all are PipeSubstitutions
export function createVariableExpressionsArray(exprs: Expr[]): Expr | null {
  let expr: Expr | null = null
  if (exprs.every((s) => s.type === 'PipeSubstitution')) {
    // Keeping null so we don't even put it the % sign
  } else if (exprs.length === 1) {
    expr = exprs[0]
  } else {
    expr = createArrayExpression(exprs)
  }
  return expr
}

export function getSelectionVarsForCall({
  selection,
  artifactGraph,
  modifiedAst,
  wasmInstance,
  nodeToEdit,
}: {
  selection: Selections
  artifactGraph: ArtifactGraph
  modifiedAst: Node<Program>
  wasmInstance: ModuleType
  nodeToEdit?: PathToNode
}) {
  // Edit codemods preserve the existing selection argument, so only rebuild
  // selection expressions when creating a new call.
  if (nodeToEdit) {
    return { exprs: [] }
  }

  return getVariableExprsFromSelection(
    selection,
    artifactGraph,
    modifiedAst,
    wasmInstance,
    undefined,
    { lastChildLookup: true }
  )
}

// Create a path to node to the last variable declaroator of an ast
// Optionally, can point to the first kwarg of the CallExpressionKw
export function createPathToNodeForLastVariable(
  ast: Node<Program>,
  toFirstKwarg = true
): PathToNode {
  const argIndex = 0 // first kwarg for all sweeps here
  const pathToCall: PathToNode = [
    ['body', ''],
    [ast.body.length - 1, 'index'],
    ['declaration', 'VariableDeclaration'],
    ['init', 'VariableDeclarator'],
  ]
  if (toFirstKwarg) {
    pathToCall.push(
      ['arguments', 'CallExpressionKw'],
      [argIndex, ARG_INDEX_FIELD],
      ['arg', LABELED_ARG_FIELD]
    )
  }

  return pathToCall
}

export function pathsReferToSamePipe(
  first: PathToNode,
  second: PathToNode
): boolean {
  const firstPipe = splitPathAtPipeExpression(first)
  const secondPipe = splitPathAtPipeExpression(second)
  return (
    firstPipe.index !== -1 &&
    secondPipe.index !== -1 &&
    stringifyPathToNode(firstPipe.path) === stringifyPathToNode(secondPipe.path)
  )
}

export function replaceCallInPlace(
  existingCall: CallExpressionKw,
  replacementCall: CallExpressionKw,
  labeledSelectionArgNames: readonly string[] = [],
  preserveUnlabeledArgument = true
) {
  // Until selection edits can roll back, reconstructed selections are
  // display-only. Drop them, then restore the originals at their old positions.
  const isLabeledSelectionArgument = (argument: LabeledArg) =>
    argument.label !== null &&
    labeledSelectionArgNames.includes(argument.label.name)
  const mergedArguments = replacementCall.arguments.filter(
    (argument) => !isLabeledSelectionArgument(argument)
  )

  for (const [index, argument] of existingCall.arguments.entries()) {
    if (isLabeledSelectionArgument(argument)) {
      mergedArguments.splice(index, 0, structuredClone(argument))
    }
  }

  Object.assign(existingCall, replacementCall, {
    unlabeled: structuredClone(
      preserveUnlabeledArgument
        ? existingCall.unlabeled
        : replacementCall.unlabeled
    ),
    arguments: mergedArguments,
  })
}

export function setCallInAst({
  ast,
  call,
  pathToEdit,
  pathIfNewPipe,
  variableIfNewDecl,
  variableIfNewPipe,
  labeledSelectionArgNames,
  preserveUnlabeledArgument,
  wasmInstance,
}: {
  ast: Node<Program>
  call: Node<CallExpressionKw>
  pathToEdit?: PathToNode
  pathIfNewPipe?: PathToNode
  variableIfNewDecl?: string
  variableIfNewPipe?: string
  labeledSelectionArgNames?: readonly string[]
  preserveUnlabeledArgument?: boolean
  wasmInstance: ModuleType
}): Error | PathToNode {
  let pathToNode: PathToNode | undefined
  if (pathToEdit) {
    if (pathIfNewPipe && !pathsReferToSamePipe(pathIfNewPipe, pathToEdit)) {
      // A pipe substitution reconstructed outside the edited call's pipe is
      // invalid. Discard the reconstruction so replaceCallInPlace preserves
      // the existing unlabeled argument and applies only the labeled edits.
      call.unlabeled = null
    }

    const result = getNodeFromPath<CallExpressionKw>(
      ast,
      pathToEdit,
      wasmInstance,
      'CallExpressionKw'
    )
    if (err(result)) {
      return result
    }

    replaceCallInPlace(
      result.node,
      call,
      labeledSelectionArgNames,
      preserveUnlabeledArgument
    )
    pathToNode = pathToEdit
  } else if (pathIfNewPipe) {
    const pipe = getNodeFromPath<Node<PipeExpression> | Node<CallExpressionKw>>(
      ast,
      pathIfNewPipe,
      wasmInstance,
      'PipeExpression'
    )
    if (err(pipe)) {
      return pipe
    }
    let pipeExpression: Node<PipeExpression>
    if (pipe.node.type === 'PipeExpression') {
      pipe.node.body.push(call)
      pipeExpression = pipe.node
    } else if (pipe.node.type === 'CallExpressionKw') {
      const expression = getNodeFromPath<ExpressionStatement>(
        ast,
        pathIfNewPipe,
        wasmInstance,
        'ExpressionStatement'
      )
      if (err(expression) || expression.node.type !== 'ExpressionStatement') {
        return new Error('Could not retrieve ExpressionStatement')
      }

      pipeExpression = createPipeExpression([expression.node.expression, call])
      expression.node.expression = pipeExpression
    } else {
      return new Error(
        'Expected pipeIfPipe to be a PipeExpression or CallExpressionKw'
      )
    }
    if (variableIfNewPipe) {
      const expression = getNodeFromPath<ExpressionStatement>(
        ast,
        pathIfNewPipe,
        wasmInstance,
        'ExpressionStatement'
      )
      if (err(expression) || expression.node.type !== 'ExpressionStatement') {
        return new Error('Could not retrieve ExpressionStatement')
      }
      const bodyIndex = getBodyIndex(expression.shallowPath)
      if (err(bodyIndex)) {
        return bodyIndex
      }
      const sourceStatement = ast.body[bodyIndex]
      if (!sourceStatement) {
        return new Error('Could not find source statement')
      }
      const declaration = createVariableDeclaration(
        variableIfNewPipe,
        pipeExpression
      )
      declaration.preComments = sourceStatement.preComments
      ast.body[bodyIndex] = declaration
      pathToNode = [
        ['body', ''],
        [bodyIndex, 'index'],
        ['declaration', 'VariableDeclaration'],
        ['init', 'VariableDeclarator'],
        ['body', 'PipeExpression'],
        [pipeExpression.body.length - 1, 'index'],
      ]
    } else {
      pathToNode = pathIfNewPipe
    }
  } else if (variableIfNewDecl) {
    const name = findUniqueName(ast, variableIfNewDecl)
    const declaration = createVariableDeclaration(name, call)
    ast.body.push(declaration)
    const toFirstKwarg = call.arguments.length > 0
    pathToNode = createPathToNodeForLastVariable(ast, toFirstKwarg)
  } else {
    ast.body.push(createExpressionStatement(call))
    pathToNode = [
      ['body', ''],
      [ast.body.length - 1, 'index'],
      ['expression', 'ExpressionStatement'],
    ]
  }

  return pathToNode
}

export function createPoint2dExpression(
  value: KclExpression,
  wasmInstance: ModuleType
): Node<Expr> | Error {
  let expr: Node<Expr> | undefined
  if ('value' in value && isArray(value.value)) {
    // Direct array value [x, y]
    const arrayElements = []
    for (const val of value.value) {
      if (
        typeof val === 'number' ||
        typeof val === 'string' ||
        typeof val === 'boolean'
      ) {
        arrayElements.push(createLiteral(val, wasmInstance))
      } else {
        return new Error('Invalid value type for point2d')
      }
    }
    expr = createArrayExpression(arrayElements)
  } else {
    // Variable reference or other format
    expr = valueOrVariable(value)
  }

  return expr
}

/**
 * Deduplicates face expressions based on their string representation.
 * This prevents creating multiple annotations for the same face.
 */
export function deduplicateFaceExprs(facesExprs: Expr[]): Expr[] {
  const seen = new Set<string>()
  const unique: Expr[] = []

  for (const expr of facesExprs) {
    // Create a stable string representation for comparison
    const key = exprToKey(expr)
    if (!seen.has(key)) {
      seen.add(key)
      unique.push(expr)
    }
  }

  return unique
}

/**
 * Converts an expression to a stable string key for deduplication.
 */
function exprToKey(expr: Expr): string {
  if (expr.type === 'Literal') {
    return `literal:${JSON.stringify(expr.value)}`
  }
  if (expr.type === 'Name') {
    // Name has a nested Identifier: expr.name.name is the actual string
    return `name:${expr.name.name}`
  }
  // Fallback for other expression types (though currently only Name is used)
  return JSON.stringify(expr)
}
