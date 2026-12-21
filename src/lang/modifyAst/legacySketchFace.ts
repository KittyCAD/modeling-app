import type { Node } from '@rust/kcl-lib/bindings/Node'

import {
  createCallExpressionStdLibKw,
  createLabeledArg,
  createLiteral,
  createLocalName,
  createMemberExpression,
  createVariableDeclaration,
  findUniqueName,
} from '@src/lang/create'
import {
  resolveToCodeRef,
  getNodeFromPath,
  getVariableExprsFromSelection,
} from '@src/lang/queryAst'
import type { CallExpressionKw } from '@src/lang/wasm'
import { buildSolidsAndFacesExprs } from '@src/lang/modifyAst/faces'
import {
  ROOT_MODULE_ID,
  type Artifact,
  type ArtifactGraph,
  type ExecState,
  type PathToNode,
  type Program,
} from '@src/lang/wasm'
import type { Expr } from '@rust/kcl-lib/bindings/Expr'
import { KCL_DEFAULT_CONSTANT_PREFIXES } from '@src/lib/constants'
import { err } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { Selection } from '@src/machines/modelingSharedTypes'

/**
 * Temporary legacy-compat helper for sketch solve.
 *
 * This creates a new sketch block directly in source for a legacy
 * `startSketchOn(...)` / `extrude(...)` flow instead of asking the Rust
 * frontend to derive it from a selected wall. Once sketch V1 is removed, this
 * helper and its call sites should be deleted.
 */
export function sketchBlockOnExtrudedFace(
  node: Node<Program>,
  faceSelection: Selection,
  sketchPathToNode: PathToNode,
  extrudePathToNode: PathToNode,
  artifactGraph: ArtifactGraph,
  wasmInstance: ModuleType
): { modifiedAst: Node<Program>; pathToNode: PathToNode } | Error {
  const resolved = resolveToCodeRef(faceSelection, artifactGraph)
  if (resolved?.artifact?.type === 'edgeCut') {
    const sourceCall = getNodeFromPath<CallExpressionKw>(
      node,
      resolved.artifact.codeRef.pathToNode,
      wasmInstance,
      ['CallExpressionKw']
    )
    if (
      err(sourceCall) ||
      !['fillet', 'chamfer'].includes(sourceCall.node.callee.name.name)
    ) {
      return new Error('Cannot create a sketch on this copied treatment face.')
    }
  }
  let modifiedAst = structuredClone(node)
  const result = buildSolidsAndFacesExprs(
    {
      graphSelections: [faceSelection],
      otherSelections: [],
    },
    artifactGraph,
    modifiedAst,
    wasmInstance
  )
  if (err(result)) return result

  const { solidsExpr, facesExpr } = result
  if (!solidsExpr || !facesExpr) {
    return new Error(
      'Failed to resolve solid and face expressions for selected face.'
    )
  }

  modifiedAst = result.modifiedAst

  const onExpr = createCallExpressionStdLibKw('faceOf', solidsExpr, [
    createLabeledArg('face', facesExpr),
  ])
  const expressionIndex = Math.max(
    sketchPathToNode[1][0] as number,
    extrudePathToNode[1][0] as number,
    node.body.length - 1
  )
  return insertSketchOnFace(modifiedAst, onExpr, expressionIndex + 1)
}

/** Materialize the exact instance operand of an implicit patterned cap. */
export function sketchBlockOnPatternCap(
  ast: Node<Program>,
  artifactGraph: ArtifactGraph,
  variables: ExecState['variables'],
  wasm: ModuleType,
  cap: {
    pattern: Extract<Artifact, { type: 'pattern' }>
    owner: string
    index: number
    role: 'start' | 'end'
  }
): { modifiedAst: Node<Program>; pathToNode: PathToNode } | Error {
  const { pattern, owner, index, role } = cap
  let copy: Expr
  if (pattern.codeRef.range[2] === ROOT_MODULE_ID) {
    const selection = {
      artifact: pattern,
      codeRef: pattern.codeRef,
      engineEntityId: owner,
      patternIndex: index,
    }
    const resolved = getVariableExprsFromSelection(
      { graphSelections: [selection], otherSelections: [] },
      artifactGraph,
      ast,
      wasm
    )
    if (err(resolved)) return resolved
    const [expression] = resolved.exprs
    if (resolved.exprs.length !== 1 || expression.type !== 'MemberExpression')
      return new Error('Could not resolve the selected pattern copy in KCL')
    copy = expression
  } else {
    const imported = visiblePatternArrayBinding(variables, pattern)
    if (!imported)
      return new Error('The pattern has no unique array binding in this file')
    copy = createMemberExpression(imported, createLiteral(index, wasm), true)
  }

  const onExpr = createCallExpressionStdLibKw('faceOf', copy, [
    createLabeledArg(
      'face',
      createLocalName(role === 'start' ? 'START' : 'END')
    ),
  ])
  return insertSketchOnFace(structuredClone(ast), onExpr, ast.body.length)
}

/** Resolve an imported pattern through an exact, uniquely visible result array. */
export function visiblePatternArrayBinding(
  variables: ExecState['variables'],
  pattern: Extract<Artifact, { type: 'pattern' }>
) {
  const bindings = Object.entries(variables).filter(
    ([, value]) =>
      value?.type === 'HomArray' &&
      value.value.length === pattern.copyIds.length + 1 &&
      value.value[0]?.type === 'Solid' &&
      pattern.copyIds.every((id, index) => {
        const copy = value.value[index + 1]
        return copy?.type === 'Solid' && copy.value.id === id
      })
  )
  if (bindings.length === 1) return bindings[0][0]
}

function insertSketchOnFace(
  modifiedAst: Node<Program>,
  onExpr: Expr,
  index: number
): { modifiedAst: Node<Program>; pathToNode: PathToNode } {
  const newSketchName = findUniqueName(
    modifiedAst,
    KCL_DEFAULT_CONSTANT_PREFIXES.SKETCH
  )
  const newSketchBlock = createVariableDeclaration(newSketchName, {
    ...createCallExpressionStdLibKw('sketch', null, [
      createLabeledArg('on', onExpr),
    ]),
    block: {
      type: 'Block',
      start: 0,
      end: 0,
      moduleId: 0,
      outerAttrs: [],
      preComments: [],
      commentStart: 0,
      items: [],
    },
  })

  modifiedAst.body.splice(index, 0, newSketchBlock)

  return {
    modifiedAst,
    pathToNode: [
      ['body', ''],
      [index, 'index'],
      ['declaration', 'VariableDeclaration'],
      ['init', ''],
    ],
  }
}
