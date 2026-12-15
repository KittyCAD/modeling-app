import type { Block } from '@rust/kcl-lib/bindings/Block'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import {
  createMemberExpression,
  createVariableDeclaration,
  createCallExpressionStdLibKw,
  createLabeledArg,
  findUniqueName,
} from '@src/lang/create'
import { modifyAstWithTagsForSelection } from '@src/lang/modifyAst/tagManagement'
import {
  getNodeFromPath,
  getVariableNameFromNodePath,
  getVariableExprsFromSelection,
} from '@src/lang/queryAst'
import { getFaceCodeRef } from '@src/lang/std/artifactGraph'
import {
  parse,
  recast,
  resultIsOk,
  type ArtifactGraph,
  type Program,
  type SourceRange,
} from '@src/lang/wasm'
import { KCL_DEFAULT_CONSTANT_PREFIXES } from '@src/lib/constants'
import { getPatternCopySelection } from '@src/lib/primitiveBodySelection'
import { err } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'

// Anonymous calls in a sketch block need a binding before the region can
// expose them through its tags. A second pick can reuse the same binding.
function nameRegionSegment(
  segmentId: string,
  currentAst: Node<Program>,
  artifactGraph: ArtifactGraph,
  wasmInstance: ModuleType
) {
  const segment = artifactGraph.get(segmentId)
  if (segment?.type !== 'segment' || !segment.originalSegId) return
  const original = artifactGraph.get(segment.originalSegId)
  if (original?.type !== 'segment') return
  const path = original.codeRef.pathToNode
  if (path.at(-1)?.[0] !== 'expression' || path.at(-3)?.[0] !== 'items') return
  const index = path.at(-2)?.[0]
  const region = getVariableNameFromNodePath(
    segment.codeRef.pathToNode,
    currentAst,
    wasmInstance
  )
  if (!region || typeof index !== 'number') return
  const modifiedAst = structuredClone(currentAst)
  const block = getNodeFromPath<Block>(
    modifiedAst,
    path.slice(0, -3),
    wasmInstance
  )
  if (err(block) || block.node.type !== 'Block') return
  const item = block.node.items[index]
  if (
    item?.type === 'ExpressionStatement' &&
    item.expression.type === 'CallExpressionKw'
  ) {
    const name = findUniqueName(
      modifiedAst,
      item.expression.callee.name.name,
      1
    )
    const declaration = createVariableDeclaration(name, item.expression)
    declaration.preComments = item.preComments
    block.node.items[index] = declaration
  }
  const named = block.node.items[index]
  if (named?.type !== 'VariableDeclaration') return
  return {
    modifiedAst,
    expr: createMemberExpression(
      createMemberExpression(region, 'tags'),
      named.declaration.id.name
    ),
  }
}

/** Edge cuts and sketch planes use the same source feature to name a copied face. */
export function tagPatternFace(
  sourceId: string,
  currentAst: Node<Program>,
  artifactGraph: ArtifactGraph,
  wasmInstance: ModuleType
) {
  const source = artifactGraph.get(sourceId)
  if (
    source?.type !== 'cap' &&
    source?.type !== 'wall' &&
    source?.type !== 'edgeCut'
  )
    return
  if (source.type === 'wall') {
    const named = nameRegionSegment(
      source.segId,
      currentAst,
      artifactGraph,
      wasmInstance
    )
    if (named) return named
  }
  const codeRef = getFaceCodeRef(source)
  if (!codeRef) return
  const tagged = modifyAstWithTagsForSelection(
    currentAst,
    { artifact: source, codeRef },
    artifactGraph,
    wasmInstance
  )
  if (err(tagged) || tagged.exprs.length !== 1) return
  const expr = tagged.exprs[0]
  const modifiedAst = tagged.modifiedAst
  if (source.type !== 'cap' || expr.type !== 'Name')
    return { expr, modifiedAst }

  // A merged body can have caps from several sweeps. Only the
  // introducing sweep exposes that cap in its faces object.
  const sweep = artifactGraph.get(source.sweepId)
  const owner =
    sweep?.type === 'sweep' &&
    getVariableNameFromNodePath(
      sweep.codeRef.pathToNode,
      currentAst,
      wasmInstance
    )
  return {
    modifiedAst,
    expr: owner
      ? createMemberExpression(
          createMemberExpression(owner, 'faces'),
          expr.name.name
        )
      : expr,
  }
}

/** Materialize the support before newSketch so Rust sees the current copy's face, even after retagging. */
export function preparePatternSketchFace(
  parentId: string,
  sourceId: string,
  ast: Node<Program>,
  graph: ArtifactGraph,
  wasm: ModuleType
) {
  const copy = getPatternCopySelection(parentId, graph)
  if (!copy) return
  const vars = getVariableExprsFromSelection(
    { graphSelections: [copy], otherSelections: [] },
    graph,
    ast,
    wasm
  )
  if (err(vars) || vars.exprs.length !== 1) return
  const tagged = tagPatternFace(sourceId, structuredClone(ast), graph, wasm)
  if (!tagged) return
  const name = findUniqueName(
    tagged.modifiedAst,
    KCL_DEFAULT_CONSTANT_PREFIXES.FACE
  )
  tagged.modifiedAst.body.push(
    createVariableDeclaration(
      name,
      createCallExpressionStdLibKw('faceOf', vars.exprs[0], [
        createLabeledArg('face', tagged.expr),
      ])
    )
  )
  const parsed = parse(recast(tagged.modifiedAst, wasm), wasm)
  if (err(parsed) || !resultIsOk(parsed))
    return new Error('Could not create the pattern face reference')
  const declaration = parsed.program.body.at(-1)
  if (declaration?.type !== 'VariableDeclaration')
    return new Error('Missing pattern face declaration')
  const init = declaration.declaration.init
  const range: SourceRange = [init.start, init.end, init.moduleId]
  return { program: parsed.program, range }
}
