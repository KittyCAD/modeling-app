import type { LabeledArg } from '@rust/kcl-lib/bindings/LabeledArg'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import {
  createArrayExpression,
  createCallExpressionStdLibKw,
  createIdentifier,
  createLabeledArg,
  createLiteral,
  createLocalName,
  createVariableDeclaration,
  findUniqueName,
} from '@src/lang/create'
import {
  createPoint2dExpression,
  deduplicateFaceExprs,
  insertVariableAndOffsetPathToNode,
  setCallInAst as setBaseCallInAst,
} from '@src/lang/modifyAst'
import {
  createEdgeRefObjectExpression,
  createPrimitiveEdgeExpression,
  entityReferenceToEdgeRefPayload,
  getEdgeSelections,
} from '@src/lang/modifyAst/edges'
import { isFaceArtifact } from '@src/lang/modifyAst/faces'
import type {
  ModelingCodemodResult,
  ModelingCodemodSuccess,
} from '@src/lang/modifyAst/modelingCodemodDefinition'
import { modifyAstWithTagsForSelection } from '@src/lang/modifyAst/tagManagement'
import type {
  DistanceFrame,
  DistanceMeasurement,
  DistanceSelectionTarget,
} from '@src/lib/gdtFramePosition'
import {
  getVariableExprsFromSelection,
  getBodyIndex,
  isEnginePrimitiveSelection,
  resolveToCodeRef,
  traverse,
  valueOrVariable,
} from '@src/lang/queryAst'
import {
  type ResolvedGraphSelection,
  getArtifactOfTypes,
  getCapForPathId,
  getMergedSweepBodyArtifact,
} from '@src/lang/std/artifactGraph'
import type {
  ArtifactGraph,
  ArtifactId,
  Expr,
  PathToNode,
  Program,
} from '@src/lang/wasm'
import { modelingStdLibCall } from '@src/lib/commandBarConfigs/modelingCommandStdLib'
import type { KclCommandValue } from '@src/lib/commandTypes'
import { err, isErr } from '@src/lib/trap'
import {
  getBodySelectionFromPrimitiveParentEntityId,
  getEngineTopologyFallbackNormalized,
} from '@src/lib/primitiveBodySelection'
import { isArray } from '@src/lib/utils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type {
  EntityReference,
  Selection,
  Selections,
} from '@src/machines/modelingSharedTypes'

const GDT_LABELED_SELECTION_ARG_NAMES = [
  'faces',
  'edges',
  'from',
  'to',
  'face',
] as const

function setCallInAst(args: Parameters<typeof setBaseCallInAst>[0]) {
  return setBaseCallInAst({
    ...args,
    variableIfNewDecl: 'annotation',
    labeledSelectionArgNames: GDT_LABELED_SELECTION_ARG_NAMES,
  })
}

function resolveSelectionsForTags(
  selections: Selections,
  artifactGraph: ArtifactGraph,
  artifactPredicate: (
    artifact: Selections['graphSelections'][number]['artifact']
  ) => boolean
): ResolvedGraphSelection[] {
  return selections.graphSelections.flatMap((selection) => {
    if (
      selection.artifact?.type === 'sweepEdge' &&
      artifactPredicate(selection.artifact)
    ) {
      const segment = getArtifactOfTypes(
        { key: selection.artifact.segId, types: ['segment'] },
        artifactGraph
      )
      if (!err(segment)) {
        return [
          {
            artifact: segment,
            codeRef: segment.codeRef,
          },
        ]
      }
    }

    const resolved = resolveToCodeRef(selection, artifactGraph)
    if (!resolved) return []

    const artifact = artifactPredicate(selection.artifact)
      ? selection.artifact
      : resolved.artifact
    if (!artifactPredicate(artifact)) return []
    return [{ ...resolved, artifact }]
  })
}

function getEdgeRefPayloadFromSelection(
  selection: Selection
): ReturnType<typeof entityReferenceToEdgeRefPayload> | null {
  if (selection.entityRef?.type === 'edge') {
    const payload = entityReferenceToEdgeRefPayload(selection.entityRef)
    const reference = selection.entityRef as {
      side_faces?: string[]
      sideFaces?: string[]
      faces?: string[]
      end_faces?: string[]
      endFaces?: string[]
      index?: number
    }
    return {
      side_faces:
        payload.side_faces ?? reference.sideFaces ?? reference.faces ?? [],
      end_faces: payload.end_faces ?? reference.endFaces,
      index: payload.index ?? reference.index,
    }
  }

  if (selection.artifact?.type === 'segment') {
    return {
      side_faces: selection.artifact.commonSurfaceIds ?? [],
    }
  }

  if (selection.artifact?.type !== 'sweepEdge') {
    return null
  }

  return {
    side_faces: selection.artifact.commonSurfaceIds ?? [],
  }
}

export type GdtQueryTarget = { kind: 'face' | 'edge'; expr: Expr }

function buildFaceAndEdgeGdtExprs({
  modifiedAst,
  artifactGraph,
  objects,
  wasmInstance,
  nodeToEdit,
  queryTargets,
}: {
  modifiedAst: Node<Program>
  artifactGraph: ArtifactGraph
  objects: Selections
  wasmInstance: ModuleType
  nodeToEdit?: PathToNode
  queryTargets?: GdtQueryTarget[]
}):
  | Error
  | {
      modifiedAst: Node<Program>
      faceExprs: Expr[]
      edgeExprs: Expr[]
    } {
  if (nodeToEdit) {
    // The placeholder selects which single edit call to build. setCallInAst
    // removes it and restores the existing selection argument verbatim.
    return {
      modifiedAst,
      faceExprs: [createLocalName('selection')],
      edgeExprs: [],
    }
  }

  if (queryTargets) {
    return {
      modifiedAst,
      faceExprs: queryTargets
        .filter(({ kind }) => kind === 'face')
        .map(({ expr }) => expr),
      edgeExprs: queryTargets
        .filter(({ kind }) => kind === 'edge')
        .map(({ expr }) => expr),
    }
  }

  const faceSelections = resolveSelectionsForTags(
    withoutEdgeLikeSelections(objects),
    artifactGraph,
    isFaceArtifact
  )
  const edgeSelections = objects.graphSelections.filter(
    (selection) => getEdgeRefPayloadFromSelection(selection) !== null
  )
  if (faceSelections.length === 0 && edgeSelections.length === 0) {
    return new Error('No valid selections found. Please select faces or edges.')
  }

  const faceExprs: Expr[] = []
  for (const faceSelection of faceSelections) {
    const tagResult = modifyAstWithTagsForSelection(
      modifiedAst,
      faceSelection,
      artifactGraph,
      wasmInstance
    )
    if (err(tagResult)) {
      console.warn('Failed to add tag for face selection', tagResult)
      continue
    }

    modifiedAst = tagResult.modifiedAst
    faceExprs.push(tagResult.exprs[0])
  }

  const edgeExprs: Expr[] = []
  for (const edgeSelection of edgeSelections) {
    const edgeResult = buildGdtEdgeExpressions({
      selections: { graphSelections: [edgeSelection], otherSelections: [] },
      artifactGraph,
      ast: modifiedAst,
      wasmInstance,
    })
    if (err(edgeResult)) {
      console.warn('Failed to add tags for edge selection', edgeResult)
      continue
    }
    modifiedAst = edgeResult.modifiedAst
    edgeExprs.push(...edgeResult.edgeExprs)
  }

  const uniqueFaceExprs = deduplicateFaceExprs(faceExprs)
  const uniqueEdgeExprs = deduplicateFaceExprs(edgeExprs)
  if (uniqueFaceExprs.length === 0 && uniqueEdgeExprs.length === 0) {
    return new Error('No valid face or edge expressions could be generated')
  }

  return {
    modifiedAst,
    faceExprs: uniqueFaceExprs,
    edgeExprs: uniqueEdgeExprs,
  }
}

function modelingStdLibCallWithModulePath(
  commandName: Parameters<typeof modelingStdLibCall>[0]
) {
  const stdLibCall = modelingStdLibCall(commandName)
  return {
    name: stdLibCall.name,
    modulePath: stdLibCall.path.map(createIdentifier),
  }
}

export type ProfileGdtFunction = 'profile' | 'profileLine' | 'profileSurface'

function buildGdtEdgeExpressions({
  selections,
  artifactGraph,
  ast,
  wasmInstance,
}: {
  selections: Selections
  artifactGraph: ArtifactGraph
  ast: Node<Program>
  wasmInstance: ModuleType
}): Error | { modifiedAst: Node<Program>; edgeExprs: Expr[] } {
  let modifiedAst = ast
  const edgeExprs: Expr[] = []

  for (const selection of selections.graphSelections) {
    const payload = getEdgeRefPayloadFromSelection(selection)
    if (!payload) continue

    const originalEdgeSelection =
      selection.artifact?.type === 'segment'
        ? {
            artifact: selection.artifact,
            codeRef: selection.artifact.codeRef,
          }
        : undefined

    const edgeRefResult = createEdgeRefObjectExpression(
      payload,
      wasmInstance,
      modifiedAst,
      artifactGraph,
      originalEdgeSelection
    )
    if (err(edgeRefResult)) return edgeRefResult

    modifiedAst = edgeRefResult.modifiedAst
    edgeExprs.push(edgeRefResult.expr)
  }

  return { modifiedAst, edgeExprs }
}

function withoutEdgeLikeSelections(selections: Selections): Selections {
  return {
    ...selections,
    graphSelections: selections.graphSelections.filter(
      (selection) =>
        selection.entityRef?.type !== 'edge' &&
        selection.artifact?.type !== 'segment' &&
        selection.artifact?.type !== 'sweepEdge'
    ),
  }
}

/**
 * Adds flatness GD&T annotation(s) to the AST.
 * Creates one gdt::flatness call for each selected face.
 * Always adds annotations at the end of the AST body.
 *
 * @param ast - The AST to modify
 * @param artifactGraph - The artifact graph for face lookups
 * @param faces - Selected faces to annotate (only face selections will be used)
 * @param tolerance - The flatness tolerance value (required)
 * @param precision - Number of decimal places to display (optional)
 * @param framePosition - Position of the feature control frame [x, y] (optional)
 * @param framePlane - Plane for displaying the frame (XY, XZ, YZ) (optional)
 * @param leaderScale - Scale of the leader (optional)
 * @param fontSize - Model-space font size for annotation text (optional)
 * @param nodeToEdit - Path to node to edit (for edit mode)
 * @returns Modified AST and path to the last created node, or an Error
 */
export function addFlatnessGdt({
  ast,
  artifactGraph,
  faces,
  faceQuery,
  tolerance,
  wasmInstance,
  precision,
  framePosition,
  framePlane,
  leaderScale,
  fontSize,
  nodeToEdit,
}: {
  ast: Node<Program>
  artifactGraph: ArtifactGraph
  faces: Selections
  faceQuery?: Expr
  tolerance: KclCommandValue
  wasmInstance: ModuleType
  precision?: KclCommandValue
  framePosition?: KclCommandValue
  framePlane?: KclCommandValue | string
  leaderScale?: KclCommandValue
  fontSize?: KclCommandValue
  nodeToEdit?: PathToNode
}): Error | { modifiedAst: Node<Program>; pathToNode: PathToNode } {
  // Clone the AST to avoid mutating the original
  let modifiedAst = structuredClone(ast)
  const mNodeToEdit = structuredClone(nodeToEdit)

  // Resolve face selections only when creating an annotation.
  const resolved =
    mNodeToEdit || faceQuery
      ? []
      : faces.graphSelections.map((selV2) => {
          const r = resolveToCodeRef(selV2, artifactGraph)
          if (!r?.artifact) return r
          // When a cap face resolves to a path, recover its cap artifact.
          if (r.artifact.type === 'path') {
            const cap = getCapForPathId(r.artifact.id, artifactGraph)
            if (err(cap)) return r
            return { artifact: cap, codeRef: r.codeRef }
          }
          return r
        })
  const faceSelections = resolved.filter(
    (s): s is NonNullable<typeof s> => s != null && isFaceArtifact(s.artifact)
  )

  if (!mNodeToEdit && !faceQuery && faceSelections.length === 0) {
    return new Error(
      'No valid face selections found. Please select faces (caps, walls, or edge cuts).'
    )
  }

  const facesExprs: Expr[] = []
  if (mNodeToEdit) {
    facesExprs.push(createLocalName('selection'))
  } else if (faceQuery) {
    facesExprs.push(faceQuery)
  }
  for (const faceSelection of faceSelections) {
    const tagResult = modifyAstWithTagsForSelection(
      modifiedAst,
      faceSelection,
      artifactGraph,
      wasmInstance
    )
    if (err(tagResult)) {
      console.warn('Failed to add tag for face selection', tagResult)
      continue
    }

    // Update the AST with the tagged version
    modifiedAst = tagResult.modifiedAst

    // Create expression from the first tag (faces have one tag)
    facesExprs.push(tagResult.exprs[0])
  }

  if (facesExprs.length === 0) {
    return new Error(
      'No valid face expressions could be generated from selection'
    )
  }

  // Deduplicate face expressions based on their string representation
  const uniqueFacesExprs = deduplicateFaceExprs(facesExprs)

  if (uniqueFacesExprs.length === 0) {
    return new Error('No unique faces found after deduplication')
  }

  // Insert variables for tolerance and precision parameters
  if ('variableName' in tolerance && tolerance.variableName) {
    insertVariableAndOffsetPathToNode(tolerance, modifiedAst, mNodeToEdit)
  }
  if (precision && 'variableName' in precision && precision.variableName) {
    insertVariableAndOffsetPathToNode(precision, modifiedAst, mNodeToEdit)
  }

  // Process common GDT style parameters
  const styleResult = processGdtStyleParameters({
    modifiedAst,
    nodeToEdit: mNodeToEdit,
    wasmInstance,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
  })
  if (err(styleResult)) {
    return styleResult
  }

  // Create one gdt::flatness call for each unique face
  let lastPathToNode: PathToNode | undefined
  const stdLibCall = modelingStdLibCallWithModulePath('GDT Flatness')

  for (const faceExpr of uniqueFacesExprs) {
    const facesArray =
      faceQuery && !mNodeToEdit ? faceExpr : createArrayExpression([faceExpr])

    // Build labeled arguments starting with function-specific parameters
    const labeledArgs = [
      createLabeledArg('faces', facesArray),
      createLabeledArg('tolerance', valueOrVariable(tolerance)),
    ]

    // Add precision if provided
    if (precision !== undefined) {
      labeledArgs.push(
        createLabeledArg('precision', valueOrVariable(precision))
      )
    }

    // Add common style parameter labeled arguments
    labeledArgs.push(...styleResult.labeledArgs)

    // Create the gdt::flatness call
    // Using null for unlabeled args since all args are labeled
    const nonCodeMeta = undefined
    const call = createCallExpressionStdLibKw(
      stdLibCall.name,
      null,
      labeledArgs,
      nonCodeMeta,
      stdLibCall.modulePath
    )

    // Insert the function call into the AST at the appropriate location
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call,
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined, // GDT annotations don't pipe
      wasmInstance,
    })
    if (err(pathToNode)) {
      return pathToNode
    }

    lastPathToNode = pathToNode
  }

  if (!lastPathToNode) {
    return new Error('Failed to create any gdt::flatness calls')
  }

  return {
    modifiedAst,
    pathToNode: lastPathToNode,
  }
}

/**
 * Adds straightness GD&T annotation(s) to the AST.
 * Creates one gdt::straightness call per selected face or edge.
 * Always adds annotations at the end of the AST body.
 */
export function addStraightnessGdt({
  ast,
  artifactGraph,
  objects,
  tolerance,
  wasmInstance,
  precision,
  framePosition,
  framePlane,
  leaderScale,
  fontSize,
  nodeToEdit,
  queryTargets,
}: {
  ast: Node<Program>
  artifactGraph: ArtifactGraph
  objects: Selections
  tolerance: KclCommandValue
  wasmInstance: ModuleType
  precision?: KclCommandValue
  framePosition?: KclCommandValue
  framePlane?: KclCommandValue | string
  leaderScale?: KclCommandValue
  fontSize?: KclCommandValue
  nodeToEdit?: PathToNode
  queryTargets?: GdtQueryTarget[]
}): Error | { modifiedAst: Node<Program>; pathToNode: PathToNode } {
  let modifiedAst = structuredClone(ast)
  const mNodeToEdit = structuredClone(nodeToEdit)

  const targetExprs = buildFaceAndEdgeGdtExprs({
    modifiedAst,
    artifactGraph,
    objects,
    wasmInstance,
    nodeToEdit: mNodeToEdit,
    queryTargets,
  })
  if (err(targetExprs)) return targetExprs
  modifiedAst = targetExprs.modifiedAst
  const uniqueFaceExprs = targetExprs.faceExprs
  const uniqueEdgeExprs = targetExprs.edgeExprs

  if ('variableName' in tolerance && tolerance.variableName) {
    insertVariableAndOffsetPathToNode(tolerance, modifiedAst, mNodeToEdit)
  }
  if (precision && 'variableName' in precision && precision.variableName) {
    insertVariableAndOffsetPathToNode(precision, modifiedAst, mNodeToEdit)
  }

  const styleResult = processGdtStyleParameters({
    modifiedAst,
    nodeToEdit: mNodeToEdit,
    wasmInstance,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
  })
  if (err(styleResult)) {
    return styleResult
  }

  let lastPathToNode: PathToNode | undefined
  const stdLibCall = modelingStdLibCallWithModulePath('GDT Straightness')

  const createStraightnessCall = (
    targetArgName: 'faces' | 'edges',
    targetExpr: Expr
  ) => {
    const labeledArgs = [
      createLabeledArg(targetArgName, createArrayExpression([targetExpr])),
      createLabeledArg('tolerance', valueOrVariable(tolerance)),
    ]

    if (precision !== undefined) {
      labeledArgs.push(
        createLabeledArg('precision', valueOrVariable(precision))
      )
    }

    labeledArgs.push(...styleResult.labeledArgs)

    return createCallExpressionStdLibKw(
      stdLibCall.name,
      null,
      labeledArgs,
      undefined,
      stdLibCall.modulePath
    )
  }

  for (const faceExpr of uniqueFaceExprs) {
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call: createStraightnessCall('faces', faceExpr),
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined,
      wasmInstance,
    })
    if (err(pathToNode)) {
      return pathToNode
    }
    lastPathToNode = pathToNode
  }

  for (const edgeExpr of uniqueEdgeExprs) {
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call: createStraightnessCall('edges', edgeExpr),
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined,
      wasmInstance,
    })
    if (err(pathToNode)) {
      return pathToNode
    }
    lastPathToNode = pathToNode
  }

  if (!lastPathToNode) {
    return new Error('Failed to create any gdt::straightness calls')
  }

  return {
    modifiedAst,
    pathToNode: lastPathToNode,
  }
}

/**
 * Adds circularity GD&T annotation(s) to the AST.
 * Creates one gdt::circularity call per selected face or edge.
 * Always adds annotations at the end of the AST body.
 */
export function addCircularityGdt({
  ast,
  artifactGraph,
  objects,
  tolerance,
  wasmInstance,
  precision,
  framePosition,
  framePlane,
  leaderScale,
  fontSize,
  nodeToEdit,
  queryTargets,
}: {
  ast: Node<Program>
  artifactGraph: ArtifactGraph
  objects: Selections
  tolerance: KclCommandValue
  wasmInstance: ModuleType
  precision?: KclCommandValue
  framePosition?: KclCommandValue
  framePlane?: KclCommandValue | string
  leaderScale?: KclCommandValue
  fontSize?: KclCommandValue
  nodeToEdit?: PathToNode
  queryTargets?: GdtQueryTarget[]
}): Error | { modifiedAst: Node<Program>; pathToNode: PathToNode } {
  let modifiedAst = structuredClone(ast)
  const mNodeToEdit = structuredClone(nodeToEdit)

  const targetExprs = buildFaceAndEdgeGdtExprs({
    modifiedAst,
    artifactGraph,
    objects,
    wasmInstance,
    nodeToEdit: mNodeToEdit,
    queryTargets,
  })
  if (err(targetExprs)) return targetExprs
  modifiedAst = targetExprs.modifiedAst
  const uniqueFaceExprs = targetExprs.faceExprs
  const uniqueEdgeExprs = targetExprs.edgeExprs

  if ('variableName' in tolerance && tolerance.variableName) {
    insertVariableAndOffsetPathToNode(tolerance, modifiedAst, mNodeToEdit)
  }
  if (precision && 'variableName' in precision && precision.variableName) {
    insertVariableAndOffsetPathToNode(precision, modifiedAst, mNodeToEdit)
  }

  const styleResult = processGdtStyleParameters({
    modifiedAst,
    nodeToEdit: mNodeToEdit,
    wasmInstance,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
  })
  if (err(styleResult)) {
    return styleResult
  }

  let lastPathToNode: PathToNode | undefined
  const stdLibCall = modelingStdLibCallWithModulePath('GDT Circularity')

  const createCircularityCall = (
    targetArgName: 'faces' | 'edges',
    targetExpr: Expr
  ) => {
    const labeledArgs = [
      createLabeledArg(targetArgName, createArrayExpression([targetExpr])),
      createLabeledArg('tolerance', valueOrVariable(tolerance)),
    ]

    if (precision !== undefined) {
      labeledArgs.push(
        createLabeledArg('precision', valueOrVariable(precision))
      )
    }

    labeledArgs.push(...styleResult.labeledArgs)

    return createCallExpressionStdLibKw(
      stdLibCall.name,
      null,
      labeledArgs,
      undefined,
      stdLibCall.modulePath
    )
  }

  for (const faceExpr of uniqueFaceExprs) {
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call: createCircularityCall('faces', faceExpr),
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined,
      wasmInstance,
    })
    if (err(pathToNode)) {
      return pathToNode
    }
    lastPathToNode = pathToNode
  }

  for (const edgeExpr of uniqueEdgeExprs) {
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call: createCircularityCall('edges', edgeExpr),
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined,
      wasmInstance,
    })
    if (err(pathToNode)) {
      return pathToNode
    }
    lastPathToNode = pathToNode
  }

  if (!lastPathToNode) {
    return new Error('Failed to create any gdt::circularity calls')
  }

  return {
    modifiedAst,
    pathToNode: lastPathToNode,
  }
}

/**
 * Adds cylindricity GD&T annotation(s) to the AST.
 * Creates one gdt::cylindricity call per selected face or edge.
 * Always adds annotations at the end of the AST body.
 */
export function addCylindricityGdt({
  ast,
  artifactGraph,
  objects,
  tolerance,
  wasmInstance,
  precision,
  framePosition,
  framePlane,
  leaderScale,
  fontSize,
  nodeToEdit,
  queryTargets,
}: {
  ast: Node<Program>
  artifactGraph: ArtifactGraph
  objects: Selections
  tolerance: KclCommandValue
  wasmInstance: ModuleType
  precision?: KclCommandValue
  framePosition?: KclCommandValue
  framePlane?: KclCommandValue | string
  leaderScale?: KclCommandValue
  fontSize?: KclCommandValue
  nodeToEdit?: PathToNode
  queryTargets?: GdtQueryTarget[]
}): Error | { modifiedAst: Node<Program>; pathToNode: PathToNode } {
  let modifiedAst = structuredClone(ast)
  const mNodeToEdit = structuredClone(nodeToEdit)

  const targetExprs = buildFaceAndEdgeGdtExprs({
    modifiedAst,
    artifactGraph,
    objects,
    wasmInstance,
    nodeToEdit: mNodeToEdit,
    queryTargets,
  })
  if (err(targetExprs)) return targetExprs
  modifiedAst = targetExprs.modifiedAst
  const uniqueFaceExprs = targetExprs.faceExprs
  const uniqueEdgeExprs = targetExprs.edgeExprs

  if ('variableName' in tolerance && tolerance.variableName) {
    insertVariableAndOffsetPathToNode(tolerance, modifiedAst, mNodeToEdit)
  }
  if (precision && 'variableName' in precision && precision.variableName) {
    insertVariableAndOffsetPathToNode(precision, modifiedAst, mNodeToEdit)
  }

  const styleResult = processGdtStyleParameters({
    modifiedAst,
    nodeToEdit: mNodeToEdit,
    wasmInstance,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
  })
  if (err(styleResult)) {
    return styleResult
  }

  let lastPathToNode: PathToNode | undefined
  const stdLibCall = modelingStdLibCallWithModulePath('GDT Cylindricity')

  const createCylindricityCall = (
    targetArgName: 'faces' | 'edges',
    targetExpr: Expr
  ) => {
    const labeledArgs = [
      createLabeledArg(targetArgName, createArrayExpression([targetExpr])),
      createLabeledArg('tolerance', valueOrVariable(tolerance)),
    ]

    if (precision !== undefined) {
      labeledArgs.push(
        createLabeledArg('precision', valueOrVariable(precision))
      )
    }

    labeledArgs.push(...styleResult.labeledArgs)

    return createCallExpressionStdLibKw(
      stdLibCall.name,
      null,
      labeledArgs,
      undefined,
      stdLibCall.modulePath
    )
  }

  for (const faceExpr of uniqueFaceExprs) {
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call: createCylindricityCall('faces', faceExpr),
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined,
      wasmInstance,
    })
    if (err(pathToNode)) {
      return pathToNode
    }
    lastPathToNode = pathToNode
  }

  for (const edgeExpr of uniqueEdgeExprs) {
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call: createCylindricityCall('edges', edgeExpr),
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined,
      wasmInstance,
    })
    if (err(pathToNode)) {
      return pathToNode
    }
    lastPathToNode = pathToNode
  }

  if (!lastPathToNode) {
    return new Error('Failed to create any gdt::cylindricity calls')
  }

  return {
    modifiedAst,
    pathToNode: lastPathToNode,
  }
}

export function addPositionGdt({
  ast,
  artifactGraph,
  objects,
  datums,
  tolerance,
  wasmInstance,
  precision,
  framePosition,
  framePlane,
  leaderScale,
  fontSize,
  nodeToEdit,
  queryTargets,
}: {
  ast: Node<Program>
  artifactGraph: ArtifactGraph
  objects: Selections
  datums?: KclCommandValue
  tolerance: KclCommandValue
  wasmInstance: ModuleType
  precision?: KclCommandValue
  framePosition?: KclCommandValue
  framePlane?: KclCommandValue | string
  leaderScale?: KclCommandValue
  fontSize?: KclCommandValue
  nodeToEdit?: PathToNode
  queryTargets?: GdtQueryTarget[]
}): Error | { modifiedAst: Node<Program>; pathToNode: PathToNode } {
  let modifiedAst = structuredClone(ast)
  const mNodeToEdit = structuredClone(nodeToEdit)

  const targetExprs = buildFaceAndEdgeGdtExprs({
    modifiedAst,
    artifactGraph,
    objects,
    wasmInstance,
    nodeToEdit: mNodeToEdit,
    queryTargets,
  })
  if (err(targetExprs)) return targetExprs
  modifiedAst = targetExprs.modifiedAst
  const uniqueFaceExprs = targetExprs.faceExprs
  const uniqueEdgeExprs = targetExprs.edgeExprs

  if ('variableName' in tolerance && tolerance.variableName) {
    insertVariableAndOffsetPathToNode(tolerance, modifiedAst, mNodeToEdit)
  }
  if (datums && 'variableName' in datums && datums.variableName) {
    insertVariableAndOffsetPathToNode(datums, modifiedAst, mNodeToEdit)
  }
  if (precision && 'variableName' in precision && precision.variableName) {
    insertVariableAndOffsetPathToNode(precision, modifiedAst, mNodeToEdit)
  }

  const styleResult = processGdtStyleParameters({
    modifiedAst,
    nodeToEdit: mNodeToEdit,
    wasmInstance,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
  })
  if (err(styleResult)) {
    return styleResult
  }

  let lastPathToNode: PathToNode | undefined
  const stdLibCall = modelingStdLibCallWithModulePath('GDT Position')
  const createPositionCall = (
    targetArgName: 'faces' | 'edges',
    targetExpr: Expr
  ) => {
    const labeledArgs = [
      createLabeledArg(targetArgName, createArrayExpression([targetExpr])),
      createLabeledArg('tolerance', valueOrVariable(tolerance)),
    ]

    if (datums) {
      labeledArgs.push(createLabeledArg('datums', valueOrVariable(datums)))
    }

    if (precision !== undefined) {
      labeledArgs.push(
        createLabeledArg('precision', valueOrVariable(precision))
      )
    }

    labeledArgs.push(...styleResult.labeledArgs)

    return createCallExpressionStdLibKw(
      stdLibCall.name,
      null,
      labeledArgs,
      undefined,
      stdLibCall.modulePath
    )
  }

  for (const faceExpr of uniqueFaceExprs) {
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call: createPositionCall('faces', faceExpr),
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined,
      wasmInstance,
    })
    if (err(pathToNode)) {
      return pathToNode
    }
    lastPathToNode = pathToNode
  }

  for (const edgeExpr of uniqueEdgeExprs) {
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call: createPositionCall('edges', edgeExpr),
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined,
      wasmInstance,
    })
    if (err(pathToNode)) {
      return pathToNode
    }
    lastPathToNode = pathToNode
  }

  if (!lastPathToNode) {
    return new Error('Failed to create any gdt::position calls')
  }

  return {
    modifiedAst,
    pathToNode: lastPathToNode,
  }
}

export function addProfileGdt({
  ast,
  artifactGraph,
  objects,
  edges,
  faces,
  profileFunction,
  datums,
  tolerance,
  wasmInstance,
  precision,
  framePosition,
  framePlane,
  leaderScale,
  fontSize,
  nodeToEdit,
  queryTargets,
}: {
  ast: Node<Program>
  artifactGraph: ArtifactGraph
  objects?: Selections
  edges?: Selections
  faces?: Selections
  profileFunction?: ProfileGdtFunction
  datums?: KclCommandValue
  tolerance: KclCommandValue
  wasmInstance: ModuleType
  precision?: KclCommandValue
  framePosition?: KclCommandValue
  framePlane?: KclCommandValue | string
  leaderScale?: KclCommandValue
  fontSize?: KclCommandValue
  nodeToEdit?: PathToNode
  queryTargets?: GdtQueryTarget[]
}): Error | { modifiedAst: Node<Program>; pathToNode: PathToNode } {
  let modifiedAst = structuredClone(ast)
  const mNodeToEdit = structuredClone(nodeToEdit)
  const selections = objects ??
    edges ??
    faces ?? {
      graphSelections: [],
      otherSelections: [],
    }

  const unsupportedSelections =
    selections.otherSelections.length > 0 ||
    selections.graphSelections.some(
      (selection) =>
        getEdgeRefPayloadFromSelection(selection) === null &&
        !isFaceArtifact(
          selection.artifact ??
            resolveToCodeRef(selection, artifactGraph)?.artifact
        )
    )
  if (!mNodeToEdit && !queryTargets && unsupportedSelections) {
    return new Error('Profile supports face selections or sketch/sweep edges.')
  }

  const faceSelections =
    mNodeToEdit || queryTargets
      ? []
      : withoutEdgeLikeSelections(selections).graphSelections.filter(
          (selection) =>
            isFaceArtifact(
              selection.artifact ??
                resolveToCodeRef(selection, artifactGraph)?.artifact
            )
        )
  const edgeSelections =
    mNodeToEdit || queryTargets
      ? []
      : selections.graphSelections.filter(
          (selection) => getEdgeRefPayloadFromSelection(selection) !== null
        )

  if (
    (faceSelections.length > 0 ||
      queryTargets?.some(({ kind }) => kind === 'face')) &&
    (edgeSelections.length > 0 ||
      queryTargets?.some(({ kind }) => kind === 'edge'))
  ) {
    return new Error(
      'Profile requires either faces or edges, not both. Select faces for profileSurface or edges for profileLine.'
    )
  }

  if (
    !mNodeToEdit &&
    !queryTargets &&
    faceSelections.length === 0 &&
    edgeSelections.length === 0
  ) {
    return new Error('No valid selections found. Please select faces or edges.')
  }

  if (
    profileFunction === 'profileLine' &&
    (faceSelections.length > 0 ||
      queryTargets?.some(({ kind }) => kind === 'face'))
  ) {
    return new Error('profileLine requires edge selections.')
  }
  if (
    profileFunction === 'profileSurface' &&
    (edgeSelections.length > 0 ||
      queryTargets?.some(({ kind }) => kind === 'edge'))
  ) {
    return new Error('profileSurface requires face selections.')
  }

  const expressions = buildFaceAndEdgeGdtExprs({
    modifiedAst,
    artifactGraph,
    objects: selections,
    wasmInstance,
    nodeToEdit: mNodeToEdit,
    queryTargets,
  })
  if (err(expressions)) return expressions

  modifiedAst = expressions.modifiedAst
  const uniqueFaceExprs = expressions.faceExprs
  const uniqueEdgeExprs = expressions.edgeExprs

  if ('variableName' in tolerance && tolerance.variableName) {
    insertVariableAndOffsetPathToNode(tolerance, modifiedAst, mNodeToEdit)
  }
  if (datums && 'variableName' in datums && datums.variableName) {
    insertVariableAndOffsetPathToNode(datums, modifiedAst, mNodeToEdit)
  }
  if (precision && 'variableName' in precision && precision.variableName) {
    insertVariableAndOffsetPathToNode(precision, modifiedAst, mNodeToEdit)
  }

  const styleResult = processGdtStyleParameters({
    modifiedAst,
    nodeToEdit: mNodeToEdit,
    wasmInstance,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
  })
  if (err(styleResult)) {
    return styleResult
  }

  let lastPathToNode: PathToNode | undefined

  const createProfileCall = (
    targetArgName: 'faces' | 'edges',
    targetExpr: Expr
  ) => {
    const functionName =
      profileFunction ??
      (mNodeToEdit
        ? 'profile'
        : targetArgName === 'faces'
          ? 'profileSurface'
          : 'profileLine')

    const labeledArgs = [
      createLabeledArg(targetArgName, createArrayExpression([targetExpr])),
      createLabeledArg('tolerance', valueOrVariable(tolerance)),
    ]

    if (datums) {
      labeledArgs.push(createLabeledArg('datums', valueOrVariable(datums)))
    }

    if (precision !== undefined) {
      labeledArgs.push(
        createLabeledArg('precision', valueOrVariable(precision))
      )
    }

    labeledArgs.push(...styleResult.labeledArgs)

    return createCallExpressionStdLibKw(
      functionName,
      null,
      labeledArgs,
      undefined,
      [createIdentifier('gdt')]
    )
  }

  for (const faceExpr of uniqueFaceExprs) {
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call: createProfileCall('faces', faceExpr),
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined,
      wasmInstance,
    })
    if (err(pathToNode)) {
      return pathToNode
    }
    lastPathToNode = pathToNode
  }

  for (const edgeExpr of uniqueEdgeExprs) {
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call: createProfileCall('edges', edgeExpr),
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined,
      wasmInstance,
    })
    if (err(pathToNode)) {
      return pathToNode
    }
    lastPathToNode = pathToNode
  }

  if (!lastPathToNode) {
    return new Error('Failed to create any GDT profile calls')
  }

  return {
    modifiedAst,
    pathToNode: lastPathToNode,
  }
}

type DistanceGdtArgs = {
  queryTargets?: GdtQueryTarget[]
  ast: Node<Program>
  artifactGraph: ArtifactGraph
  objects?: Selections
  edgeReferences?: ReadonlyMap<
    ArtifactId,
    Extract<EntityReference, { type: 'edge' }>
  >
  tolerance?: KclCommandValue
  wasmInstance: ModuleType
  precision?: KclCommandValue
  framePosition?: KclCommandValue
  framePlane?: KclCommandValue | string
  leaderScale?: KclCommandValue
  fontSize?: KclCommandValue
  nodeToEdit?: PathToNode
}

type ResolvedDistanceTarget = DistanceSelectionTarget & { expr: Expr }

type DistanceGdtSelections = {
  modifiedAst: Node<Program>
  measurements: (
    | [ResolvedDistanceTarget]
    | [ResolvedDistanceTarget, ResolvedDistanceTarget]
  )[]
}

function resolveDistanceEdgeSelection(
  selection: DistanceSelectionTarget['selection'],
  edgeReferences: DistanceGdtArgs['edgeReferences']
): DistanceSelectionTarget['selection'] {
  if (!isEnginePrimitiveSelection(selection)) return selection
  const { entityId, parentEntityId, primitiveIndex } = selection
  const entityRef = edgeReferences?.get(entityId)
  if (!entityRef) return selection
  return {
    entityRef,
    engineEntityId: entityId,
    engineTopologyFallback: parentEntityId
      ? { parentId: parentEntityId, primitiveIndex }
      : undefined,
  }
}

function resolveDistanceGdtSelections({
  queryTargets,
  ast,
  artifactGraph,
  objects,
  edgeReferences,
  tolerance,
  wasmInstance,
  precision,
  framePosition,
  framePlane,
  leaderScale,
  fontSize,
}: DistanceGdtArgs): Error | DistanceGdtSelections {
  let modifiedAst = structuredClone(ast)
  const selections = objects ?? {
    graphSelections: [],
    otherSelections: [],
  }

  const targetSelections = getEdgeSelections(selections)
  if (
    !targetSelections.length ||
    targetSelections.length !==
      selections.graphSelections.length + selections.otherSelections.length
  ) {
    return new Error(
      'No valid selections found. Select one edge, or exactly two faces or edges.'
    )
  }

  const targets: ResolvedDistanceTarget[] = []
  const unnamedBodies = new Map<number, string>()
  let nextBodyNumber = 1
  const declarationStart = modifiedAst.body.length
  // Stage argument declarations after the model so tag lookups see the names
  // and the artifact graph's paths still point at the original statements.
  const argumentValues: (KclCommandValue | string | undefined)[] = [
    tolerance,
    precision,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
  ]
  const declarations = argumentValues.flatMap((value) =>
    value &&
    typeof value !== 'string' &&
    'variableName' in value &&
    value.variableName
      ? [value.variableDeclarationAst]
      : []
  )
  modifiedAst.body.push(...declarations)
  type ResolvedBody = { expr: Expr; binding?: [number, string] }
  const bodyExpression = (
    selection: Selection,
    lastChildLookup = false
  ): ResolvedBody | Error => {
    const owner = getVariableExprsFromSelection(
      { graphSelections: [selection], otherSelections: [] },
      artifactGraph,
      modifiedAst,
      wasmInstance,
      undefined,
      {
        artifactTypeFilter: ['sweep', 'compositeSolid'],
        lastChildLookup,
      }
    )
    if (isErr(owner)) return owner
    if (owner.exprs.length !== 1)
      return new Error('Could not resolve the distance body.')
    if (!owner.pathIfPipe) return { expr: owner.exprs[0] }
    const index = getBodyIndex(owner.pathIfPipe)
    if (isErr(index)) return index
    const existingName = unnamedBodies.get(index)
    if (existingName) return { expr: createLocalName(existingName) }
    const name = findUniqueName(modifiedAst, 'body', 3, nextBodyNumber)
    return { expr: createLocalName(name), binding: [index, name] }
  }
  const bindBody = (body: ResolvedBody | undefined) => {
    if (!body?.binding) return
    unnamedBodies.set(...body.binding)
    nextBodyNumber = Number(body.binding[1].slice('body'.length)) + 1
  }
  for (const [index, picked] of targetSelections.entries()) {
    const query = queryTargets?.[index]
    if (query) {
      targets.push({
        selection: picked,
        isEdge: query.kind === 'edge',
        expr: query.expr,
      })
      continue
    }
    const selection = resolveDistanceEdgeSelection(picked, edgeReferences)
    const primitive = isEnginePrimitiveSelection(selection)
    const payload = primitive ? null : getEdgeRefPayloadFromSelection(selection)
    if (!primitive && !payload) {
      const [face] = resolveSelectionsForTags(
        { graphSelections: [selection], otherSelections: [] },
        artifactGraph,
        isFaceArtifact
      )
      if (!face)
        return new Error('Could not resolve the selected distance face.')
      const result = modifyAstWithTagsForSelection(
        modifiedAst,
        face,
        artifactGraph,
        wasmInstance
      )
      if (err(result)) return result
      modifiedAst = result.modifiedAst
      targets.push({ selection, isEdge: false, expr: result.exprs[0] })
      continue
    }

    let referenceError: Error | undefined
    if (!primitive && payload?.side_faces.length) {
      const cap = [...payload.side_faces, ...(payload.end_faces ?? [])]
        .map((id) => artifactGraph.get(id))
        .find((face) => face?.type === 'cap')
      const sweep = cap && artifactGraph.get(cap.sweepId)
      const owner =
        sweep?.type === 'sweep'
          ? bodyExpression({ artifact: sweep, codeRef: sweep.codeRef })
          : undefined
      if (isErr(owner)) {
        referenceError = owner
      } else {
        // Solid2D tagging mutates its input. Discard those edits on fallback.
        const edgeAst = payload.side_faces.some(
          (id) => artifactGraph.get(id)?.type === 'solid2d'
        )
          ? structuredClone(modifiedAst)
          : modifiedAst
        const result = createEdgeRefObjectExpression(
          payload,
          wasmInstance,
          edgeAst,
          artifactGraph,
          undefined,
          selection.codeRef,
          undefined,
          owner?.expr,
          { requireEveryFace: true, allowAstEdits: true }
        )
        if (!isErr(result)) {
          bindBody(owner)
          modifiedAst = result.modifiedAst
          targets.push({ selection, isEdge: true, expr: result.expr })
          continue
        }
        referenceError = result
      }
    }

    const topology = primitive
      ? {
          parentId: selection.parentEntityId,
          primitiveIndex: selection.primitiveIndex,
        }
      : getEngineTopologyFallbackNormalized(selection)
    if (
      !topology?.parentId ||
      !Number.isInteger(topology.primitiveIndex) ||
      topology.primitiveIndex < 0
    ) {
      return (
        referenceError ??
        new Error('Could not resolve the selected distance edge topology.')
      )
    }
    const body = getBodySelectionFromPrimitiveParentEntityId(
      topology.parentId,
      artifactGraph
    )
    if (!body) return new Error('Could not resolve the distance edge body.')
    if (body.artifact?.type === 'sweep') {
      const merged = getMergedSweepBodyArtifact(body.artifact, artifactGraph)
      if (err(merged)) return merged
      body.artifact = merged
      body.codeRef = merged.codeRef
    }
    const owner = bodyExpression(body, true)
    if (err(owner)) return owner
    bindBody(owner)
    targets.push({
      selection,
      isEdge: true,
      expr: createPrimitiveEdgeExpression(
        owner.expr,
        topology.primitiveIndex,
        wasmInstance
      ),
    })
  }

  if (targets.length !== 2 && targets.some((target) => !target.isEdge)) {
    return new Error(
      'Select one or more edges for edge lengths, or exactly two faces or edges for a distance.'
    )
  }

  // Remove the temporary declarations before inserting any argument variables.
  modifiedAst.body.splice(declarationStart, declarations.length)
  // Name variable-less bodies after tag lookups, before argument insertions shift paths.
  for (const [index, name] of unnamedBodies) {
    const statement = modifiedAst.body[index]
    if (statement?.type !== 'ExpressionStatement')
      return new Error('Could not name the distance body.')
    const declaration = createVariableDeclaration(name, statement.expression)
    declaration.preComments = statement.preComments
    modifiedAst.body[index] = declaration
  }

  if (targets.length === 2) {
    return { modifiedAst, measurements: [[targets[0], targets[1]]] }
  }

  const unique = new Set(deduplicateFaceExprs(targets.map(({ expr }) => expr)))
  return {
    modifiedAst,
    measurements: targets
      .filter(({ expr }) => unique.delete(expr))
      .map((target) => [target]),
  }
}

type DistanceGdtResult = ModelingCodemodSuccess & {
  annotations: {
    measurement: DistanceMeasurement
    call: ReturnType<typeof createCallExpressionStdLibKw>
  }[]
}

export function addDistanceGdt(
  args: DistanceGdtArgs
): DistanceGdtResult | Error {
  const {
    ast,
    tolerance,
    wasmInstance,
    precision,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
    nodeToEdit,
  } = args
  const mNodeToEdit = structuredClone(nodeToEdit)
  const selections = mNodeToEdit
    ? { modifiedAst: structuredClone(ast), measurements: [] }
    : resolveDistanceGdtSelections(args)
  if (isErr(selections)) return selections
  const { modifiedAst, measurements } = selections

  if (tolerance && 'variableName' in tolerance && tolerance.variableName) {
    insertVariableAndOffsetPathToNode(tolerance, modifiedAst, mNodeToEdit)
  }
  if (precision && 'variableName' in precision && precision.variableName) {
    insertVariableAndOffsetPathToNode(precision, modifiedAst, mNodeToEdit)
  }

  const styleResult = processGdtStyleParameters({
    modifiedAst,
    nodeToEdit: mNodeToEdit,
    wasmInstance,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
  })
  if (err(styleResult)) return styleResult

  const paths: PathToNode[] = []
  const annotations: DistanceGdtResult['annotations'] = []
  const stdLibCall = modelingStdLibCallWithModulePath('GDT Distance')
  // Edits reuse the original call's selection arguments.
  const calls = mNodeToEdit ? [undefined] : measurements
  for (const measurement of calls) {
    const labeledArgs: LabeledArg[] = []
    if (measurement) {
      const [from, to] = measurement
      if (to) {
        labeledArgs.push(
          createLabeledArg('from', from.expr),
          createLabeledArg('to', to.expr)
        )
      } else {
        labeledArgs.push(
          createLabeledArg('edges', createArrayExpression([from.expr]))
        )
      }
    }
    if (tolerance !== undefined)
      labeledArgs.push(
        createLabeledArg('tolerance', valueOrVariable(tolerance))
      )
    if (precision !== undefined)
      labeledArgs.push(
        createLabeledArg('precision', valueOrVariable(precision))
      )
    labeledArgs.push(...styleResult.labeledArgs)
    const call = createCallExpressionStdLibKw(
      stdLibCall.name,
      null,
      labeledArgs,
      undefined,
      stdLibCall.modulePath
    )
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call,
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined,
      wasmInstance,
    })
    if (err(pathToNode)) return pathToNode
    paths.push(pathToNode)
    if (measurement) annotations.push({ measurement, call })
  }
  return {
    modifiedAst,
    pathToNode: paths.length === 1 ? paths[0] : paths,
    annotations,
  }
}

export function addDistanceGdtDefaults(
  { modifiedAst, pathToNode, annotations }: DistanceGdtResult,
  { frames, fontSize }: { frames: DistanceFrame[]; fontSize?: KclCommandValue },
  wasmInstance: ModuleType
): ModelingCodemodResult {
  for (const [index, { call }] of annotations.entries()) {
    const style = processGdtStyleParameters({
      modifiedAst,
      wasmInstance,
      ...frames[index],
      fontSize,
    })
    if (isErr(style)) return style
    call.arguments.push(...style.labeledArgs)
  }
  return { modifiedAst, pathToNode }
}

export function addPerpendicularityGdt({
  ast,
  artifactGraph,
  objects,
  datums,
  tolerance,
  wasmInstance,
  precision,
  framePosition,
  framePlane,
  leaderScale,
  fontSize,
  nodeToEdit,
  queryTargets,
}: {
  ast: Node<Program>
  artifactGraph: ArtifactGraph
  objects: Selections
  datums?: KclCommandValue
  tolerance: KclCommandValue
  wasmInstance: ModuleType
  precision?: KclCommandValue
  framePosition?: KclCommandValue
  framePlane?: KclCommandValue | string
  leaderScale?: KclCommandValue
  fontSize?: KclCommandValue
  nodeToEdit?: PathToNode
  queryTargets?: GdtQueryTarget[]
}): Error | { modifiedAst: Node<Program>; pathToNode: PathToNode } {
  let modifiedAst = structuredClone(ast)
  const mNodeToEdit = structuredClone(nodeToEdit)

  const targetExprs = buildFaceAndEdgeGdtExprs({
    modifiedAst,
    artifactGraph,
    objects,
    wasmInstance,
    nodeToEdit: mNodeToEdit,
    queryTargets,
  })
  if (err(targetExprs)) return targetExprs
  modifiedAst = targetExprs.modifiedAst
  const uniqueFaceExprs = targetExprs.faceExprs
  const uniqueEdgeExprs = targetExprs.edgeExprs

  if ('variableName' in tolerance && tolerance.variableName) {
    insertVariableAndOffsetPathToNode(tolerance, modifiedAst, mNodeToEdit)
  }
  if (datums && 'variableName' in datums && datums.variableName) {
    insertVariableAndOffsetPathToNode(datums, modifiedAst, mNodeToEdit)
  }
  if (precision && 'variableName' in precision && precision.variableName) {
    insertVariableAndOffsetPathToNode(precision, modifiedAst, mNodeToEdit)
  }

  const styleResult = processGdtStyleParameters({
    modifiedAst,
    nodeToEdit: mNodeToEdit,
    wasmInstance,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
  })
  if (err(styleResult)) {
    return styleResult
  }

  let lastPathToNode: PathToNode | undefined
  const stdLibCall = modelingStdLibCallWithModulePath('GDT Perpendicularity')

  const createPerpendicularityCall = (
    targetArgName: 'faces' | 'edges',
    targetExpr: Expr
  ) => {
    const labeledArgs = [
      createLabeledArg(targetArgName, createArrayExpression([targetExpr])),
      createLabeledArg('tolerance', valueOrVariable(tolerance)),
    ]

    if (datums) {
      labeledArgs.push(createLabeledArg('datums', valueOrVariable(datums)))
    }

    if (precision !== undefined) {
      labeledArgs.push(
        createLabeledArg('precision', valueOrVariable(precision))
      )
    }

    labeledArgs.push(...styleResult.labeledArgs)

    return createCallExpressionStdLibKw(
      stdLibCall.name,
      null,
      labeledArgs,
      undefined,
      stdLibCall.modulePath
    )
  }

  for (const faceExpr of uniqueFaceExprs) {
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call: createPerpendicularityCall('faces', faceExpr),
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined,
      wasmInstance,
    })
    if (err(pathToNode)) {
      return pathToNode
    }
    lastPathToNode = pathToNode
  }

  for (const edgeExpr of uniqueEdgeExprs) {
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call: createPerpendicularityCall('edges', edgeExpr),
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined,
      wasmInstance,
    })
    if (err(pathToNode)) {
      return pathToNode
    }
    lastPathToNode = pathToNode
  }

  if (!lastPathToNode) {
    return new Error('Failed to create any gdt::perpendicularity calls')
  }

  return {
    modifiedAst,
    pathToNode: lastPathToNode,
  }
}

export function addAngularityGdt({
  ast,
  artifactGraph,
  objects,
  datums,
  tolerance,
  wasmInstance,
  precision,
  framePosition,
  framePlane,
  leaderScale,
  fontSize,
  nodeToEdit,
  queryTargets,
}: {
  ast: Node<Program>
  artifactGraph: ArtifactGraph
  objects: Selections
  datums?: KclCommandValue
  tolerance: KclCommandValue
  wasmInstance: ModuleType
  precision?: KclCommandValue
  framePosition?: KclCommandValue
  framePlane?: KclCommandValue | string
  leaderScale?: KclCommandValue
  fontSize?: KclCommandValue
  nodeToEdit?: PathToNode
  queryTargets?: GdtQueryTarget[]
}): Error | { modifiedAst: Node<Program>; pathToNode: PathToNode } {
  let modifiedAst = structuredClone(ast)
  const mNodeToEdit = structuredClone(nodeToEdit)

  const targetExprs = buildFaceAndEdgeGdtExprs({
    modifiedAst,
    artifactGraph,
    objects,
    wasmInstance,
    nodeToEdit: mNodeToEdit,
    queryTargets,
  })
  if (err(targetExprs)) return targetExprs
  modifiedAst = targetExprs.modifiedAst
  const uniqueFaceExprs = targetExprs.faceExprs
  const uniqueEdgeExprs = targetExprs.edgeExprs

  if ('variableName' in tolerance && tolerance.variableName) {
    insertVariableAndOffsetPathToNode(tolerance, modifiedAst, mNodeToEdit)
  }
  if (datums && 'variableName' in datums && datums.variableName) {
    insertVariableAndOffsetPathToNode(datums, modifiedAst, mNodeToEdit)
  }
  if (precision && 'variableName' in precision && precision.variableName) {
    insertVariableAndOffsetPathToNode(precision, modifiedAst, mNodeToEdit)
  }

  const styleResult = processGdtStyleParameters({
    modifiedAst,
    nodeToEdit: mNodeToEdit,
    wasmInstance,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
  })
  if (err(styleResult)) {
    return styleResult
  }

  let lastPathToNode: PathToNode | undefined
  const stdLibCall = modelingStdLibCallWithModulePath('GDT Angularity')

  const createAngularityCall = (
    targetArgName: 'faces' | 'edges',
    targetExpr: Expr
  ) => {
    const labeledArgs = [
      createLabeledArg(targetArgName, createArrayExpression([targetExpr])),
      createLabeledArg('tolerance', valueOrVariable(tolerance)),
    ]

    if (datums) {
      labeledArgs.push(createLabeledArg('datums', valueOrVariable(datums)))
    }

    if (precision !== undefined) {
      labeledArgs.push(
        createLabeledArg('precision', valueOrVariable(precision))
      )
    }

    labeledArgs.push(...styleResult.labeledArgs)

    return createCallExpressionStdLibKw(
      stdLibCall.name,
      null,
      labeledArgs,
      undefined,
      stdLibCall.modulePath
    )
  }

  for (const faceExpr of uniqueFaceExprs) {
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call: createAngularityCall('faces', faceExpr),
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined,
      wasmInstance,
    })
    if (err(pathToNode)) {
      return pathToNode
    }
    lastPathToNode = pathToNode
  }

  for (const edgeExpr of uniqueEdgeExprs) {
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call: createAngularityCall('edges', edgeExpr),
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined,
      wasmInstance,
    })
    if (err(pathToNode)) {
      return pathToNode
    }
    lastPathToNode = pathToNode
  }

  if (!lastPathToNode) {
    return new Error('Failed to create any gdt::angularity calls')
  }

  return {
    modifiedAst,
    pathToNode: lastPathToNode,
  }
}

export function addConcentricityGdt({
  ast,
  artifactGraph,
  objects,
  datums,
  tolerance,
  wasmInstance,
  precision,
  framePosition,
  framePlane,
  leaderScale,
  fontSize,
  nodeToEdit,
  queryTargets,
}: {
  ast: Node<Program>
  artifactGraph: ArtifactGraph
  objects: Selections
  datums: KclCommandValue
  tolerance: KclCommandValue
  wasmInstance: ModuleType
  precision?: KclCommandValue
  framePosition?: KclCommandValue
  framePlane?: KclCommandValue | string
  leaderScale?: KclCommandValue
  fontSize?: KclCommandValue
  nodeToEdit?: PathToNode
  queryTargets?: GdtQueryTarget[]
}): Error | { modifiedAst: Node<Program>; pathToNode: PathToNode } {
  let modifiedAst = structuredClone(ast)
  const mNodeToEdit = structuredClone(nodeToEdit)

  const targetExprs = buildFaceAndEdgeGdtExprs({
    modifiedAst,
    artifactGraph,
    objects,
    wasmInstance,
    nodeToEdit: mNodeToEdit,
    queryTargets,
  })
  if (err(targetExprs)) return targetExprs
  modifiedAst = targetExprs.modifiedAst
  const uniqueFaceExprs = targetExprs.faceExprs
  const uniqueEdgeExprs = targetExprs.edgeExprs

  if ('variableName' in tolerance && tolerance.variableName) {
    insertVariableAndOffsetPathToNode(tolerance, modifiedAst, mNodeToEdit)
  }
  if ('variableName' in datums && datums.variableName) {
    insertVariableAndOffsetPathToNode(datums, modifiedAst, mNodeToEdit)
  }
  if (precision && 'variableName' in precision && precision.variableName) {
    insertVariableAndOffsetPathToNode(precision, modifiedAst, mNodeToEdit)
  }

  const styleResult = processGdtStyleParameters({
    modifiedAst,
    nodeToEdit: mNodeToEdit,
    wasmInstance,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
  })
  if (err(styleResult)) {
    return styleResult
  }

  let lastPathToNode: PathToNode | undefined

  const createConcentricityCall = (
    targetArgName: 'faces' | 'edges',
    targetExpr: Expr
  ) => {
    const labeledArgs = [
      createLabeledArg(targetArgName, createArrayExpression([targetExpr])),
      createLabeledArg('datums', valueOrVariable(datums)),
      createLabeledArg('tolerance', valueOrVariable(tolerance)),
    ]

    if (precision !== undefined) {
      labeledArgs.push(
        createLabeledArg('precision', valueOrVariable(precision))
      )
    }

    labeledArgs.push(...styleResult.labeledArgs)

    return createCallExpressionStdLibKw(
      'concentricity',
      null,
      labeledArgs,
      undefined,
      [createIdentifier('gdt')]
    )
  }

  for (const faceExpr of uniqueFaceExprs) {
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call: createConcentricityCall('faces', faceExpr),
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined,
      wasmInstance,
    })
    if (err(pathToNode)) {
      return pathToNode
    }
    lastPathToNode = pathToNode
  }

  for (const edgeExpr of uniqueEdgeExprs) {
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call: createConcentricityCall('edges', edgeExpr),
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined,
      wasmInstance,
    })
    if (err(pathToNode)) {
      return pathToNode
    }
    lastPathToNode = pathToNode
  }

  if (!lastPathToNode) {
    return new Error('Failed to create any gdt::concentricity calls')
  }

  return {
    modifiedAst,
    pathToNode: lastPathToNode,
  }
}

export function addSymmetryGdt({
  ast,
  artifactGraph,
  objects,
  datums,
  tolerance,
  wasmInstance,
  precision,
  framePosition,
  framePlane,
  leaderScale,
  fontSize,
  nodeToEdit,
  queryTargets,
}: {
  ast: Node<Program>
  artifactGraph: ArtifactGraph
  objects: Selections
  datums: KclCommandValue
  tolerance: KclCommandValue
  wasmInstance: ModuleType
  precision?: KclCommandValue
  framePosition?: KclCommandValue
  framePlane?: KclCommandValue | string
  leaderScale?: KclCommandValue
  fontSize?: KclCommandValue
  nodeToEdit?: PathToNode
  queryTargets?: GdtQueryTarget[]
}): Error | { modifiedAst: Node<Program>; pathToNode: PathToNode } {
  let modifiedAst = structuredClone(ast)
  const mNodeToEdit = structuredClone(nodeToEdit)

  const targetExprs = buildFaceAndEdgeGdtExprs({
    modifiedAst,
    artifactGraph,
    objects,
    wasmInstance,
    nodeToEdit: mNodeToEdit,
    queryTargets,
  })
  if (err(targetExprs)) return targetExprs
  modifiedAst = targetExprs.modifiedAst
  const uniqueFaceExprs = targetExprs.faceExprs
  const uniqueEdgeExprs = targetExprs.edgeExprs

  if ('variableName' in tolerance && tolerance.variableName) {
    insertVariableAndOffsetPathToNode(tolerance, modifiedAst, mNodeToEdit)
  }
  if ('variableName' in datums && datums.variableName) {
    insertVariableAndOffsetPathToNode(datums, modifiedAst, mNodeToEdit)
  }
  if (precision && 'variableName' in precision && precision.variableName) {
    insertVariableAndOffsetPathToNode(precision, modifiedAst, mNodeToEdit)
  }

  const styleResult = processGdtStyleParameters({
    modifiedAst,
    nodeToEdit: mNodeToEdit,
    wasmInstance,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
  })
  if (err(styleResult)) {
    return styleResult
  }

  let lastPathToNode: PathToNode | undefined

  const createSymmetryCall = (
    targetArgName: 'faces' | 'edges',
    targetExpr: Expr
  ) => {
    const labeledArgs = [
      createLabeledArg(targetArgName, createArrayExpression([targetExpr])),
      createLabeledArg('datums', valueOrVariable(datums)),
      createLabeledArg('tolerance', valueOrVariable(tolerance)),
    ]

    if (precision !== undefined) {
      labeledArgs.push(
        createLabeledArg('precision', valueOrVariable(precision))
      )
    }

    labeledArgs.push(...styleResult.labeledArgs)

    return createCallExpressionStdLibKw(
      'symmetry',
      null,
      labeledArgs,
      undefined,
      [createIdentifier('gdt')]
    )
  }

  for (const faceExpr of uniqueFaceExprs) {
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call: createSymmetryCall('faces', faceExpr),
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined,
      wasmInstance,
    })
    if (err(pathToNode)) {
      return pathToNode
    }
    lastPathToNode = pathToNode
  }

  for (const edgeExpr of uniqueEdgeExprs) {
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call: createSymmetryCall('edges', edgeExpr),
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined,
      wasmInstance,
    })
    if (err(pathToNode)) {
      return pathToNode
    }
    lastPathToNode = pathToNode
  }

  if (!lastPathToNode) {
    return new Error('Failed to create any gdt::symmetry calls')
  }

  return {
    modifiedAst,
    pathToNode: lastPathToNode,
  }
}

export function addRunoutGdt({
  ast,
  artifactGraph,
  objects,
  datums,
  tolerance,
  wasmInstance,
  precision,
  framePosition,
  framePlane,
  leaderScale,
  fontSize,
  nodeToEdit,
  queryTargets,
}: {
  ast: Node<Program>
  artifactGraph: ArtifactGraph
  objects: Selections
  datums: KclCommandValue
  tolerance: KclCommandValue
  wasmInstance: ModuleType
  precision?: KclCommandValue
  framePosition?: KclCommandValue
  framePlane?: KclCommandValue | string
  leaderScale?: KclCommandValue
  fontSize?: KclCommandValue
  nodeToEdit?: PathToNode
  queryTargets?: GdtQueryTarget[]
}): Error | { modifiedAst: Node<Program>; pathToNode: PathToNode } {
  let modifiedAst = structuredClone(ast)
  const mNodeToEdit = structuredClone(nodeToEdit)

  const targetExprs = buildFaceAndEdgeGdtExprs({
    modifiedAst,
    artifactGraph,
    objects,
    wasmInstance,
    nodeToEdit: mNodeToEdit,
    queryTargets,
  })
  if (err(targetExprs)) return targetExprs
  modifiedAst = targetExprs.modifiedAst
  const uniqueFaceExprs = targetExprs.faceExprs
  const uniqueEdgeExprs = targetExprs.edgeExprs

  if ('variableName' in tolerance && tolerance.variableName) {
    insertVariableAndOffsetPathToNode(tolerance, modifiedAst, mNodeToEdit)
  }
  if ('variableName' in datums && datums.variableName) {
    insertVariableAndOffsetPathToNode(datums, modifiedAst, mNodeToEdit)
  }
  if (precision && 'variableName' in precision && precision.variableName) {
    insertVariableAndOffsetPathToNode(precision, modifiedAst, mNodeToEdit)
  }

  const styleResult = processGdtStyleParameters({
    modifiedAst,
    nodeToEdit: mNodeToEdit,
    wasmInstance,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
  })
  if (err(styleResult)) {
    return styleResult
  }

  let lastPathToNode: PathToNode | undefined

  const createRunoutCall = (
    targetArgName: 'faces' | 'edges',
    targetExpr: Expr
  ) => {
    const labeledArgs = [
      createLabeledArg(targetArgName, createArrayExpression([targetExpr])),
      createLabeledArg('datums', valueOrVariable(datums)),
      createLabeledArg('tolerance', valueOrVariable(tolerance)),
    ]

    if (precision !== undefined) {
      labeledArgs.push(
        createLabeledArg('precision', valueOrVariable(precision))
      )
    }

    labeledArgs.push(...styleResult.labeledArgs)

    return createCallExpressionStdLibKw(
      'runout',
      null,
      labeledArgs,
      undefined,
      [createIdentifier('gdt')]
    )
  }

  for (const faceExpr of uniqueFaceExprs) {
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call: createRunoutCall('faces', faceExpr),
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined,
      wasmInstance,
    })
    if (err(pathToNode)) {
      return pathToNode
    }
    lastPathToNode = pathToNode
  }

  for (const edgeExpr of uniqueEdgeExprs) {
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call: createRunoutCall('edges', edgeExpr),
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined,
      wasmInstance,
    })
    if (err(pathToNode)) {
      return pathToNode
    }
    lastPathToNode = pathToNode
  }

  if (!lastPathToNode) {
    return new Error('Failed to create any gdt::runout calls')
  }

  return {
    modifiedAst,
    pathToNode: lastPathToNode,
  }
}

export function addParallelismGdt({
  ast,
  artifactGraph,
  objects,
  datums,
  tolerance,
  wasmInstance,
  precision,
  framePosition,
  framePlane,
  leaderScale,
  fontSize,
  nodeToEdit,
  queryTargets,
}: {
  ast: Node<Program>
  artifactGraph: ArtifactGraph
  objects: Selections
  datums?: KclCommandValue
  tolerance: KclCommandValue
  wasmInstance: ModuleType
  precision?: KclCommandValue
  framePosition?: KclCommandValue
  framePlane?: KclCommandValue | string
  leaderScale?: KclCommandValue
  fontSize?: KclCommandValue
  nodeToEdit?: PathToNode
  queryTargets?: GdtQueryTarget[]
}): Error | { modifiedAst: Node<Program>; pathToNode: PathToNode } {
  let modifiedAst = structuredClone(ast)
  const mNodeToEdit = structuredClone(nodeToEdit)

  const targetExprs = buildFaceAndEdgeGdtExprs({
    modifiedAst,
    artifactGraph,
    objects,
    wasmInstance,
    nodeToEdit: mNodeToEdit,
    queryTargets,
  })
  if (err(targetExprs)) return targetExprs
  modifiedAst = targetExprs.modifiedAst
  const uniqueFaceExprs = targetExprs.faceExprs
  const uniqueEdgeExprs = targetExprs.edgeExprs

  if ('variableName' in tolerance && tolerance.variableName) {
    insertVariableAndOffsetPathToNode(tolerance, modifiedAst, mNodeToEdit)
  }
  if (datums && 'variableName' in datums && datums.variableName) {
    insertVariableAndOffsetPathToNode(datums, modifiedAst, mNodeToEdit)
  }
  if (precision && 'variableName' in precision && precision.variableName) {
    insertVariableAndOffsetPathToNode(precision, modifiedAst, mNodeToEdit)
  }

  const styleResult = processGdtStyleParameters({
    modifiedAst,
    nodeToEdit: mNodeToEdit,
    wasmInstance,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
  })
  if (err(styleResult)) {
    return styleResult
  }

  let lastPathToNode: PathToNode | undefined
  const stdLibCall = modelingStdLibCallWithModulePath('GDT Parallelism')

  const createParallelismCall = (
    targetArgName: 'faces' | 'edges',
    targetExpr: Expr
  ) => {
    const labeledArgs = [
      createLabeledArg(targetArgName, createArrayExpression([targetExpr])),
      createLabeledArg('tolerance', valueOrVariable(tolerance)),
    ]

    if (datums) {
      labeledArgs.push(createLabeledArg('datums', valueOrVariable(datums)))
    }

    if (precision !== undefined) {
      labeledArgs.push(
        createLabeledArg('precision', valueOrVariable(precision))
      )
    }

    labeledArgs.push(...styleResult.labeledArgs)

    return createCallExpressionStdLibKw(
      stdLibCall.name,
      null,
      labeledArgs,
      undefined,
      stdLibCall.modulePath
    )
  }

  for (const faceExpr of uniqueFaceExprs) {
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call: createParallelismCall('faces', faceExpr),
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined,
      wasmInstance,
    })
    if (err(pathToNode)) {
      return pathToNode
    }
    lastPathToNode = pathToNode
  }

  for (const edgeExpr of uniqueEdgeExprs) {
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call: createParallelismCall('edges', edgeExpr),
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined,
      wasmInstance,
    })
    if (err(pathToNode)) {
      return pathToNode
    }
    lastPathToNode = pathToNode
  }

  if (!lastPathToNode) {
    return new Error('Failed to create any gdt::parallelism calls')
  }

  return {
    modifiedAst,
    pathToNode: lastPathToNode,
  }
}

export function addAnnotationGdt({
  ast,
  artifactGraph,
  objects,
  annotation,
  wasmInstance,
  framePosition,
  framePlane,
  leaderScale,
  fontSize,
  nodeToEdit,
  queryTargets,
  edgeQuery,
}: {
  ast: Node<Program>
  artifactGraph: ArtifactGraph
  objects: Selections
  annotation: string
  wasmInstance: ModuleType
  framePosition?: KclCommandValue
  framePlane?: KclCommandValue | string
  leaderScale?: KclCommandValue
  fontSize?: KclCommandValue
  nodeToEdit?: PathToNode
  queryTargets?: GdtQueryTarget[]
  edgeQuery?: Expr
}): Error | { modifiedAst: Node<Program>; pathToNode: PathToNode } {
  let modifiedAst = structuredClone(ast)
  const mNodeToEdit = structuredClone(nodeToEdit)

  const targetExprs = edgeQuery
    ? { modifiedAst, faceExprs: [], edgeExprs: [edgeQuery] }
    : buildFaceAndEdgeGdtExprs({
        modifiedAst,
        artifactGraph,
        objects,
        wasmInstance,
        nodeToEdit: mNodeToEdit,
        queryTargets,
      })
  if (err(targetExprs)) return targetExprs
  modifiedAst = targetExprs.modifiedAst
  const uniqueFaceExprs = targetExprs.faceExprs
  const uniqueEdgeExprs = targetExprs.edgeExprs

  const styleResult = processGdtStyleParameters({
    modifiedAst,
    nodeToEdit: mNodeToEdit,
    wasmInstance,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
  })
  if (err(styleResult)) {
    return styleResult
  }

  let lastPathToNode: PathToNode | undefined
  const stdLibCall = modelingStdLibCallWithModulePath('GDT Annotation')
  const createAnnotationCall = (
    targetArgName: 'faces' | 'edges',
    targetExpr: Expr
  ) =>
    createCallExpressionStdLibKw(
      stdLibCall.name,
      null,
      [
        createLabeledArg(
          targetArgName,
          edgeQuery ? targetExpr : createArrayExpression([targetExpr])
        ),
        createLabeledArg('annotation', createLiteral(annotation, wasmInstance)),
        ...styleResult.labeledArgs,
      ],
      undefined,
      stdLibCall.modulePath
    )

  for (const faceExpr of uniqueFaceExprs) {
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call: createAnnotationCall('faces', faceExpr),
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined,
      wasmInstance,
    })
    if (err(pathToNode)) {
      return pathToNode
    }
    lastPathToNode = pathToNode
  }

  for (const edgeExpr of uniqueEdgeExprs) {
    const pathToNode = setCallInAst({
      ast: modifiedAst,
      call: createAnnotationCall('edges', edgeExpr),
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: undefined,
      wasmInstance,
    })
    if (err(pathToNode)) {
      return pathToNode
    }
    lastPathToNode = pathToNode
  }

  if (!lastPathToNode) {
    return new Error('Failed to create any gdt::annotation calls')
  }

  return {
    modifiedAst,
    pathToNode: lastPathToNode,
  }
}

/**
 * Adds a free-floating GD&T note to the AST.
 * Unlike gdt::annotation, a note is not attached to any face or edge; it lives on a
 * plane (default XY). Creates a single gdt::note call at the end of the AST body.
 *
 * @param ast - The AST to modify
 * @param note - The note text to display
 * @param wasmInstance - The KCL wasm instance
 * @param framePosition - 2D position of the note within the plane (optional)
 * @param framePlane - Plane the note lies in: 'XY' | 'XZ' | 'YZ' or a variable (optional, default XY)
 * @param fontSize - Model-space font size for the note text (optional)
 * @param nodeToEdit - Path to node to edit (for edit mode)
 * @returns Modified AST and path to the created node, or an Error
 */
export function addNoteGdt({
  ast,
  note,
  wasmInstance,
  framePosition,
  framePlane,
  fontSize,
  nodeToEdit,
}: {
  ast: Node<Program>
  note: string
  wasmInstance: ModuleType
  framePosition?: KclCommandValue
  framePlane?: KclCommandValue | string
  fontSize?: KclCommandValue
  nodeToEdit?: PathToNode
}): Error | { modifiedAst: Node<Program>; pathToNode: PathToNode } {
  const modifiedAst = structuredClone(ast)
  const mNodeToEdit = structuredClone(nodeToEdit)

  // A note has no leader and selects no geometry, so it only carries style params.
  const styleResult = processGdtStyleParameters({
    modifiedAst,
    nodeToEdit: mNodeToEdit,
    wasmInstance,
    framePosition,
    framePlane,
    fontSize,
  })
  if (err(styleResult)) {
    return styleResult
  }

  const call = createCallExpressionStdLibKw(
    'note',
    null,
    [
      createLabeledArg('note', createLiteral(note, wasmInstance)),
      ...styleResult.labeledArgs,
    ],
    undefined,
    [createIdentifier('gdt')]
  )

  const pathToNode = setCallInAst({
    ast: modifiedAst,
    call,
    pathToEdit: mNodeToEdit,
    pathIfNewPipe: undefined,
    wasmInstance,
  })
  if (err(pathToNode)) {
    return pathToNode
  }

  return {
    modifiedAst,
    pathToNode,
  }
}

/**
 * Adds datum GD&T annotation to the AST.
 * Creates a single gdt::datum call for a selected face.
 * Always adds annotation at the end of the AST body.
 *
 * @param ast - The AST to modify
 * @param artifactGraph - The artifact graph for face lookups
 * @param faces - Selected face to annotate (only first face selection will be used)
 * @param name - The datum identifier (e.g., 'A', 'B', 'C')
 * @param framePosition - Position of the feature control frame [x, y] (optional)
 * @param framePlane - Plane for displaying the frame (XY, XZ, YZ) (optional)
 * @param leaderScale - Scale of the leader (optional)
 * @param fontSize - Model-space font size for annotation text (optional)
 * @param nodeToEdit - Path to node to edit (for edit mode)
 * @returns Modified AST and path to the created node, or an Error
 */
export function addDatumGdt({
  ast,
  artifactGraph,
  faces,
  name,
  wasmInstance,
  framePosition,
  framePlane,
  leaderScale,
  fontSize,
  nodeToEdit,
  queryTargets,
}: {
  ast: Node<Program>
  artifactGraph: ArtifactGraph
  faces: Selections
  name: string
  wasmInstance: ModuleType
  framePosition?: KclCommandValue
  framePlane?: KclCommandValue | string
  leaderScale?: KclCommandValue
  fontSize?: KclCommandValue
  nodeToEdit?: PathToNode
  queryTargets?: GdtQueryTarget[]
}): Error | { modifiedAst: Node<Program>; pathToNode: PathToNode } {
  // Clone the AST to avoid mutating the original
  let modifiedAst = structuredClone(ast)
  const mNodeToEdit = structuredClone(nodeToEdit)

  // Resolve face selections only when creating a datum.
  const faceSelections =
    mNodeToEdit || queryTargets
      ? []
      : faces.graphSelections
          .map((selV2) => resolveToCodeRef(selV2, artifactGraph))
          .filter(
            (s): s is NonNullable<typeof s> =>
              s != null && isFaceArtifact(s.artifact)
          )

  // Validate datum name is a single character
  if (name.length !== 1) {
    return new Error('Datum name must be a single character')
  }

  // Validate datum name does not contain double quotes
  if (name.includes('"')) {
    return new Error('Datum name cannot contain double quotes')
  }

  // Datum requires exactly one face
  if (!mNodeToEdit && !queryTargets && faceSelections.length === 0) {
    return new Error('No face selected for datum annotation')
  }
  if (!mNodeToEdit && !queryTargets && faceSelections.length > 1) {
    return new Error(
      'Datum annotation requires exactly one face, but multiple faces were selected'
    )
  }

  let faceExpr = queryTargets?.[0]?.expr ?? createLocalName('selection')
  if (!mNodeToEdit && !queryTargets) {
    const tagResult = modifyAstWithTagsForSelection(
      modifiedAst,
      faceSelections[0],
      artifactGraph,
      wasmInstance
    )
    if (err(tagResult)) {
      return tagResult
    }
    modifiedAst = tagResult.modifiedAst
    faceExpr = tagResult.exprs[0]
  }

  // Process common GDT style parameters
  const styleResult = processGdtStyleParameters({
    modifiedAst,
    wasmInstance,
    nodeToEdit: mNodeToEdit,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
  })
  if (err(styleResult)) {
    return styleResult
  }

  // Build labeled arguments starting with function-specific parameters
  const labeledArgs = [
    createLabeledArg('face', faceExpr),
    createLabeledArg('name', createLiteral(name, wasmInstance)),
  ]

  // Add common style parameter labeled arguments
  labeledArgs.push(...styleResult.labeledArgs)

  // Create the gdt::datum call
  const nonCodeMeta = undefined
  const stdLibCall = modelingStdLibCallWithModulePath('GDT Datum')
  const call = createCallExpressionStdLibKw(
    stdLibCall.name,
    null,
    labeledArgs,
    nonCodeMeta,
    stdLibCall.modulePath
  )

  // Insert the function call into the AST at the appropriate location
  const pathToNode = setCallInAst({
    ast: modifiedAst,
    call,
    pathToEdit: mNodeToEdit,
    pathIfNewPipe: undefined, // GDT annotations don't pipe
    wasmInstance,
  })
  if (err(pathToNode)) {
    return pathToNode
  }

  return {
    modifiedAst,
    pathToNode,
  }
}

/**
 * Scans the AST and returns all datum names currently in use
 * @param ast - The AST program node to scan for datum names
 * @returns Array of datum names that are currently in use
 */
export function getUsedDatumNames(ast: Node<Program>): string[] {
  const usedNames: string[] = []

  traverse(ast, {
    enter: (node) => {
      // Look for gdt::datum calls
      if (
        node.type === 'CallExpressionKw' &&
        node.callee.type === 'Name' &&
        node.callee.path.length === 1 &&
        node.callee.path[0]?.name === 'gdt' &&
        node.callee.name.name === 'datum'
      ) {
        // Extract the name argument
        const nameArg = node.arguments?.find(
          (arg) =>
            arg.label?.name === 'name' &&
            arg.arg.type === 'Literal' &&
            typeof arg.arg.value === 'string'
        )

        if (nameArg && nameArg.arg.type === 'Literal') {
          usedNames.push(nameArg.arg.value as string)
        }
      }
    },
  })

  return usedNames
}

/**
 * Returns the first available datum character (A, B, C, ..., Z)
 * @param ast - The AST program node to scan for existing datum names
 * @returns The next available datum character, or 'A' as fallback if all letters are used
 */
export function getNextAvailableDatumName(ast?: Node<Program>): string {
  // Fallback if all A-Z are used (unlikely but safe)
  const fallback = 'A'
  if (!ast) {
    return fallback
  }

  const usedNames = getUsedDatumNames(ast)
  const usedNamesSet = new Set(usedNames.map((name) => name.toUpperCase()))

  // Check A-Z
  for (let charCode = 65; charCode <= 90; charCode++) {
    const char = String.fromCharCode(charCode)
    if (!usedNamesSet.has(char)) {
      return char
    }
  }

  return fallback
}

/**
 * Handles common GDT style parameters for all GDT annotation functions.
 * Inserts variables into AST if needed and creates labeled arguments for style parameters.
 *
 * @param params - Object containing style parameters and AST modification context
 * @param params.modifiedAst - The AST being modified (will be mutated for variable insertion)
 * @param params.nodeToEdit - Path to node being edited (for edit mode)
 * @param params.framePosition - Position of the feature control frame [x, y] (optional)
 * @param params.framePlane - Plane for displaying the frame (XY, XZ, YZ) or variable (optional)
 * @param params.fontSize - Model-space font size for annotation text (optional)
 * @returns Object containing labeled arguments for the style parameters, or Error if parameter processing fails
 */
function processGdtStyleParameters({
  modifiedAst,
  wasmInstance,
  nodeToEdit,
  framePosition,
  framePlane,
  leaderScale,
  fontSize,
}: {
  modifiedAst: Node<Program>
  wasmInstance: ModuleType
  nodeToEdit?: PathToNode
  framePosition?: KclCommandValue
  framePlane?: KclCommandValue | string
  leaderScale?: KclCommandValue
  fontSize?: KclCommandValue
}): Error | { labeledArgs: ReturnType<typeof createLabeledArg>[] } {
  const labeledArgs: ReturnType<typeof createLabeledArg>[] = []

  // Insert variables for labeled arguments only once (before creating any calls)
  // Only insert framePosition variable if we used valueOrVariable (not for arrays)
  if (
    framePosition &&
    !('value' in framePosition && isArray(framePosition.value)) &&
    'variableName' in framePosition &&
    framePosition.variableName
  ) {
    insertVariableAndOffsetPathToNode(framePosition, modifiedAst, nodeToEdit)
  }
  // Only insert framePlane variable if we used valueOrVariable (not for strings)
  if (
    framePlane &&
    typeof framePlane !== 'string' &&
    'variableName' in framePlane &&
    framePlane.variableName
  ) {
    insertVariableAndOffsetPathToNode(framePlane, modifiedAst, nodeToEdit)
  }
  if (
    leaderScale &&
    'variableName' in leaderScale &&
    leaderScale.variableName
  ) {
    insertVariableAndOffsetPathToNode(leaderScale, modifiedAst, nodeToEdit)
  }
  if (fontSize && 'variableName' in fontSize && fontSize.variableName) {
    insertVariableAndOffsetPathToNode(fontSize, modifiedAst, nodeToEdit)
  }

  // Handle framePlane parameter - can be a named plane (XY, XZ, YZ) or variable
  if (framePlane) {
    let framePlaneExpr: Expr
    if (typeof framePlane === 'string') {
      // Named plane like 'XY', 'XZ', 'YZ'
      framePlaneExpr = createLocalName(framePlane)
    } else {
      // Variable reference
      framePlaneExpr = valueOrVariable(framePlane)
    }
    labeledArgs.push(createLabeledArg('framePlane', framePlaneExpr))
  }

  // Handle framePosition parameter - should be Point2d [x, y]
  if (framePosition) {
    const framePositionExpr = createPoint2dExpression(
      framePosition,
      wasmInstance
    )
    if (err(framePositionExpr)) {
      return framePositionExpr
    }
    labeledArgs.push(createLabeledArg('framePosition', framePositionExpr))
  }

  // Add scale-related optional labeled arguments if provided
  if (leaderScale !== undefined) {
    labeledArgs.push(
      createLabeledArg('leaderScale', valueOrVariable(leaderScale))
    )
  }
  if (fontSize !== undefined) {
    labeledArgs.push(createLabeledArg('fontSize', valueOrVariable(fontSize)))
  }

  return { labeledArgs }
}
