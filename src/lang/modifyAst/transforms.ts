import type { Node } from '@rust/kcl-lib/bindings/Node'

import {
  createCallExpressionStdLibKw,
  createLabeledArg,
  createLiteral,
  createLocalName,
  createVariableDeclaration,
} from '@src/lang/create'
import {
  createPathToNodeForLastVariable,
  createVariableExpressionsArray,
  getSelectionVarsForCall,
  insertVariableAndOffsetPathToNode,
  setCallInAst,
} from '@src/lang/modifyAst'
import { getPlaneExprFromSelection } from '@src/lang/modifyAst/faces'
import { getAxisExpression } from '@src/lang/modifyAst/geometry'
import {
  getVariableExprsFromSelection,
  resolveToCodeRef,
  valueOrVariable,
} from '@src/lang/queryAst'
import type {
  ArtifactGraph,
  Expr,
  PathToNode,
  Program,
  VariableMap,
} from '@src/lang/wasm'
import { modelingStdLibCommandName } from '@src/lib/commandBarConfigs/modelingCommandStdLib'
import type { KclCommandValue } from '@src/lib/commandTypes'
import { KCL_DEFAULT_CONSTANT_PREFIXES } from '@src/lib/constants'
import { err } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { Selections } from '@src/machines/modelingSharedTypes'

export function addTranslate({
  ast,
  artifactGraph,
  objects,
  wasmInstance,
  x,
  y,
  z,
  global,
  xyz,
  nodeToEdit,
}: {
  ast: Node<Program>
  artifactGraph: ArtifactGraph
  objects: Selections
  wasmInstance: ModuleType
  x?: KclCommandValue
  y?: KclCommandValue
  z?: KclCommandValue
  global?: boolean
  xyz?: KclCommandValue
  nodeToEdit?: PathToNode
}): Error | { modifiedAst: Node<Program>; pathToNode: PathToNode } {
  // 1. Clone the ast and nodeToEdit so we can freely edit them
  const modifiedAst = structuredClone(ast)
  const mNodeToEdit = structuredClone(nodeToEdit)

  // 2. Prepare unlabeled and labeled arguments
  // Map the sketches selection into a list of kcl expressions to be passed as unlabelled argument
  const vars = getSelectionVarsForCall({
    selection: objects,
    artifactGraph,
    modifiedAst,
    wasmInstance,
    nodeToEdit: mNodeToEdit,
  })
  if (err(vars)) {
    return vars
  }

  const xExpr = x ? [createLabeledArg('x', valueOrVariable(x))] : []
  const yExpr = y ? [createLabeledArg('y', valueOrVariable(y))] : []
  const zExpr = z ? [createLabeledArg('z', valueOrVariable(z))] : []
  const globalExpr =
    global !== undefined
      ? [createLabeledArg('global', createLiteral(global, wasmInstance))]
      : []
  const xyzExpr = xyz ? [createLabeledArg('xyz', valueOrVariable(xyz))] : []

  const objectsExpr = createVariableExpressionsArray(vars.exprs)
  const call = createCallExpressionStdLibKw(
    modelingStdLibCommandName('Translate'),
    objectsExpr,
    [...xExpr, ...yExpr, ...zExpr, ...globalExpr, ...xyzExpr]
  )

  // Insert variables for labeled arguments if provided
  if (x && 'variableName' in x && x.variableName) {
    insertVariableAndOffsetPathToNode(x, modifiedAst, mNodeToEdit)
  }
  if (y && 'variableName' in y && y.variableName) {
    insertVariableAndOffsetPathToNode(y, modifiedAst, mNodeToEdit)
  }
  if (z && 'variableName' in z && z.variableName) {
    insertVariableAndOffsetPathToNode(z, modifiedAst, mNodeToEdit)
  }
  if (xyz && 'variableName' in xyz && xyz.variableName) {
    insertVariableAndOffsetPathToNode(xyz, modifiedAst, mNodeToEdit)
  }

  // 3. If edit, we assign the new function call declaration to the existing node,
  // otherwise just push to the end
  const pathToNode = setCallInAst({
    ast: modifiedAst,
    call,
    pathToEdit: mNodeToEdit,
    pathIfNewPipe: vars.pathIfPipe,
    variableIfNewDecl: undefined, // No variable declaration for translate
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

export function addRotate({
  ast,
  artifactGraph,
  objects,
  wasmInstance,
  roll,
  pitch,
  yaw,
  axis,
  angle,
  global,
  nodeToEdit,
}: {
  ast: Node<Program>
  artifactGraph: ArtifactGraph
  objects: Selections
  wasmInstance: ModuleType
  roll?: KclCommandValue
  pitch?: KclCommandValue
  yaw?: KclCommandValue
  axis?: string
  angle?: KclCommandValue
  global?: boolean
  nodeToEdit?: PathToNode
}): Error | { modifiedAst: Node<Program>; pathToNode: PathToNode } {
  // 1. Clone the ast and nodeToEdit so we can freely edit them
  const modifiedAst = structuredClone(ast)
  const mNodeToEdit = structuredClone(nodeToEdit)

  // 2. Prepare unlabeled and labeled arguments
  // Map the sketches selection into a list of kcl expressions to be passed as unlabelled argument
  const vars = getSelectionVarsForCall({
    selection: objects,
    artifactGraph,
    modifiedAst,
    wasmInstance,
    nodeToEdit: mNodeToEdit,
  })
  if (err(vars)) {
    return vars
  }

  const rollExpr = roll ? [createLabeledArg('roll', valueOrVariable(roll))] : []
  const pitchExpr = pitch
    ? [createLabeledArg('pitch', valueOrVariable(pitch))]
    : []
  const yawExpr = yaw ? [createLabeledArg('yaw', valueOrVariable(yaw))] : []
  const axisExpr = axis ? [createLabeledArg('axis', createLocalName(axis))] : []
  const angleExpr = angle
    ? [createLabeledArg('angle', valueOrVariable(angle))]
    : []
  const globalExpr =
    global !== undefined
      ? [createLabeledArg('global', createLiteral(global, wasmInstance))]
      : []

  const objectsExpr = createVariableExpressionsArray(vars.exprs)
  const call = createCallExpressionStdLibKw(
    modelingStdLibCommandName('Rotate'),
    objectsExpr,
    [
      ...rollExpr,
      ...pitchExpr,
      ...yawExpr,
      ...axisExpr,
      ...angleExpr,
      ...globalExpr,
    ]
  )

  // Insert variables for labeled arguments if provided
  if (roll && 'variableName' in roll && roll.variableName) {
    insertVariableAndOffsetPathToNode(roll, modifiedAst, mNodeToEdit)
  }
  if (pitch && 'variableName' in pitch && pitch.variableName) {
    insertVariableAndOffsetPathToNode(pitch, modifiedAst, mNodeToEdit)
  }
  if (yaw && 'variableName' in yaw && yaw.variableName) {
    insertVariableAndOffsetPathToNode(yaw, modifiedAst, mNodeToEdit)
  }
  if (angle && 'variableName' in angle && angle.variableName) {
    insertVariableAndOffsetPathToNode(angle, modifiedAst, mNodeToEdit)
  }

  // 3. If edit, we assign the new function call declaration to the existing node,
  // otherwise just push to the end
  const pathToNode = setCallInAst({
    ast: modifiedAst,
    call,
    pathToEdit: mNodeToEdit,
    pathIfNewPipe: vars.pathIfPipe,
    variableIfNewDecl: undefined, // No variable declaration for transforms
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

export function addScale({
  ast,
  artifactGraph,
  objects,
  wasmInstance,
  x,
  y,
  z,
  factor,
  global,
  nodeToEdit,
}: {
  ast: Node<Program>
  artifactGraph: ArtifactGraph
  objects: Selections
  wasmInstance: ModuleType
  x?: KclCommandValue
  y?: KclCommandValue
  z?: KclCommandValue
  factor?: KclCommandValue
  global?: boolean
  nodeToEdit?: PathToNode
}): Error | { modifiedAst: Node<Program>; pathToNode: PathToNode } {
  // 1. Clone the ast and nodeToEdit so we can freely edit them
  const modifiedAst = structuredClone(ast)
  const mNodeToEdit = structuredClone(nodeToEdit)

  // 2. Prepare unlabeled and labeled arguments
  // Map the sketches selection into a list of kcl expressions to be passed as unlabelled argument
  const vars = getSelectionVarsForCall({
    selection: objects,
    artifactGraph,
    modifiedAst,
    wasmInstance,
    nodeToEdit: mNodeToEdit,
  })
  if (err(vars)) {
    return vars
  }

  const xExpr = x ? [createLabeledArg('x', valueOrVariable(x))] : []
  const yExpr = y ? [createLabeledArg('y', valueOrVariable(y))] : []
  const zExpr = z ? [createLabeledArg('z', valueOrVariable(z))] : []
  const factorExpr = factor
    ? [createLabeledArg('factor', valueOrVariable(factor))]
    : []
  const globalExpr =
    global !== undefined
      ? [createLabeledArg('global', createLiteral(global, wasmInstance))]
      : []

  const objectsExpr = createVariableExpressionsArray(vars.exprs)
  const call = createCallExpressionStdLibKw(
    modelingStdLibCommandName('Scale'),
    objectsExpr,
    [...xExpr, ...yExpr, ...zExpr, ...factorExpr, ...globalExpr]
  )

  // Insert variables for labeled arguments if provided
  if (x && 'variableName' in x && x.variableName) {
    insertVariableAndOffsetPathToNode(x, modifiedAst, mNodeToEdit)
  }
  if (y && 'variableName' in y && y.variableName) {
    insertVariableAndOffsetPathToNode(y, modifiedAst, mNodeToEdit)
  }
  if (z && 'variableName' in z && z.variableName) {
    insertVariableAndOffsetPathToNode(z, modifiedAst, mNodeToEdit)
  }
  if (factor && 'variableName' in factor && factor.variableName) {
    insertVariableAndOffsetPathToNode(factor, modifiedAst, mNodeToEdit)
  }

  // 3. If edit, we assign the new function call declaration to the existing node,
  // otherwise just push to the end
  const pathToNode = setCallInAst({
    ast: modifiedAst,
    call,
    pathToEdit: mNodeToEdit,
    pathIfNewPipe: vars.pathIfPipe,
    variableIfNewDecl: undefined, // No variable declaration for translate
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

export function addClone({
  ast,
  artifactGraph,
  objects,
  variableName,
  nodeToEdit,
  wasmInstance,
}: {
  ast: Node<Program>
  artifactGraph: ArtifactGraph
  objects: Selections
  variableName: string
  nodeToEdit?: PathToNode
  wasmInstance: ModuleType
}): Error | { modifiedAst: Node<Program>; pathToNode: PathToNode } {
  // 1. Clone the ast and nodeToEdit so we can freely edit them
  const modifiedAst = structuredClone(ast)
  const mNodeToEdit = structuredClone(nodeToEdit)

  // 2. Prepare unlabeled arguments
  // Map the sketches selection into a list of kcl expressions to be passed as unlabelled argument
  const vars = getVariableExprsFromSelection(
    objects,
    artifactGraph,
    modifiedAst,
    wasmInstance,
    mNodeToEdit,
    {
      lastChildLookup: true,
    }
  )
  if (err(vars)) {
    return vars
  }

  const objectsExpr = createVariableExpressionsArray(vars.exprs)
  const call = createCallExpressionStdLibKw(
    modelingStdLibCommandName('Clone'),
    objectsExpr,
    []
  )

  let pathToNode: PathToNode | Error
  if (!mNodeToEdit && !vars.pathIfPipe) {
    modifiedAst.body.push(createVariableDeclaration(variableName, call))
    pathToNode = createPathToNodeForLastVariable(modifiedAst, false)
  } else {
    pathToNode = setCallInAst({
      ast: modifiedAst,
      call,
      pathToEdit: mNodeToEdit,
      pathIfNewPipe: vars.pathIfPipe,
      variableIfNewPipe: variableName,
      wasmInstance,
    })
  }
  if (err(pathToNode)) {
    return pathToNode
  }

  return {
    modifiedAst,
    pathToNode,
  }
}

export function addAppearance({
  ast,
  artifactGraph,
  objects,
  color,
  backfaceColor,
  wasmInstance,
  metalness,
  roughness,
  opacity,
  nodeToEdit,
}: {
  ast: Node<Program>
  artifactGraph: ArtifactGraph
  objects: Selections
  color: string
  backfaceColor?: string
  wasmInstance: ModuleType
  metalness?: KclCommandValue
  roughness?: KclCommandValue
  opacity?: KclCommandValue
  nodeToEdit?: PathToNode
}): Error | { modifiedAst: Node<Program>; pathToNode: PathToNode } {
  // 1. Clone the ast and nodeToEdit so we can freely edit them
  const modifiedAst = structuredClone(ast)
  const mNodeToEdit = structuredClone(nodeToEdit)

  // 2. Prepare unlabeled and labeled arguments
  // Map the sketches selection into a list of kcl expressions to be passed as unlabelled argument
  const vars = getSelectionVarsForCall({
    selection: objects,
    artifactGraph,
    modifiedAst,
    wasmInstance,
    nodeToEdit: mNodeToEdit,
  })
  if (err(vars)) {
    return vars
  }

  const colorExpr = [
    createLabeledArg('color', createLiteral(color, wasmInstance)),
  ]
  const backfaceColorExpr = backfaceColor
    ? [
        createLabeledArg(
          'backfaceColor',
          createLiteral(backfaceColor, wasmInstance)
        ),
      ]
    : []

  const metalnessExpr = metalness
    ? [createLabeledArg('metalness', valueOrVariable(metalness))]
    : []
  const roughnessExpr = roughness
    ? [createLabeledArg('roughness', valueOrVariable(roughness))]
    : []
  const opacityExpr = opacity
    ? [createLabeledArg('opacity', valueOrVariable(opacity))]
    : []
  const objectsExpr = createVariableExpressionsArray(vars.exprs)
  const call = createCallExpressionStdLibKw(
    modelingStdLibCommandName('Appearance'),
    objectsExpr,
    [
      ...colorExpr,
      ...backfaceColorExpr,
      ...metalnessExpr,
      ...roughnessExpr,
      ...opacityExpr,
    ]
  )

  if (metalness && 'variableName' in metalness && metalness.variableName) {
    insertVariableAndOffsetPathToNode(metalness, modifiedAst, mNodeToEdit)
  }

  if (roughness && 'variableName' in roughness && roughness.variableName) {
    insertVariableAndOffsetPathToNode(roughness, modifiedAst, mNodeToEdit)
  }

  if (opacity && 'variableName' in opacity && opacity.variableName) {
    insertVariableAndOffsetPathToNode(opacity, modifiedAst, mNodeToEdit)
  }

  // 3. If edit, we assign the new function call declaration to the existing node,
  // otherwise just push to the end
  const pathToNode = setCallInAst({
    ast: modifiedAst,
    call,
    pathToEdit: mNodeToEdit,
    pathIfNewPipe: vars.pathIfPipe,
    variableIfNewDecl: undefined, // No variable declaration for transforms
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

type ObjectTransformName = 'hide' | 'delete'

function addObjectTransform({
  ast,
  artifactGraph,
  objects,
  wasmInstance,
  name,
  variableIfNewDecl,
}: {
  ast: Node<Program>
  artifactGraph: ArtifactGraph
  objects: Selections
  wasmInstance: ModuleType
  name: ObjectTransformName
  variableIfNewDecl?: string
}): Error | { modifiedAst: Node<Program>; pathToNode: PathToNode } {
  // 1. Clone the ast and nodeToEdit so we can freely edit them
  const modifiedAst = structuredClone(ast)

  // 2. Prepare unlabeled arguments
  const firstResolved =
    objects.graphSelections[0] != null
      ? resolveToCodeRef(objects.graphSelections[0], artifactGraph)
      : null
  const lastChildLookup =
    firstResolved?.artifact?.type !== 'helix' &&
    firstResolved?.artifact?.type !== 'sketchBlock'
  const vars = getVariableExprsFromSelection(
    objects,
    artifactGraph,
    modifiedAst,
    wasmInstance,
    undefined,
    {
      lastChildLookup,
    }
  )

  if (err(vars)) {
    return vars
  }

  const objectsExpr = createVariableExpressionsArray(vars.exprs)
  const call = createCallExpressionStdLibKw(name, objectsExpr, [])

  // 3. Just push the new function call to the end
  const pathToNode = setCallInAst({
    ast: modifiedAst,
    call,
    variableIfNewDecl,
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

export function addHide({
  ast,
  artifactGraph,
  objects,
  wasmInstance,
}: {
  ast: Node<Program>
  artifactGraph: ArtifactGraph
  objects: Selections
  wasmInstance: ModuleType
}): Error | { modifiedAst: Node<Program>; pathToNode: PathToNode } {
  return addObjectTransform({
    ast,
    artifactGraph,
    objects,
    wasmInstance,
    name: 'hide',
    variableIfNewDecl: KCL_DEFAULT_CONSTANT_PREFIXES.HIDDEN,
  })
}

export function addDelete({
  ast,
  artifactGraph,
  objects,
  wasmInstance,
}: {
  ast: Node<Program>
  artifactGraph: ArtifactGraph
  objects: Selections
  wasmInstance: ModuleType
}): Error | { modifiedAst: Node<Program>; pathToNode: PathToNode } {
  return addObjectTransform({
    ast,
    artifactGraph,
    objects,
    wasmInstance,
    name: modelingStdLibCommandName('Delete'),
  })
}

export function addMirror3D({
  ast,
  artifactGraph,
  variables,
  bodies,
  across,
  nodeToEdit,
  wasmInstance,
}: {
  ast: Node<Program>
  artifactGraph: ArtifactGraph
  variables: VariableMap
  bodies: Selections
  across: Selections
  nodeToEdit?: PathToNode
  wasmInstance: ModuleType
}): Error | { modifiedAst: Node<Program>; pathToNode: PathToNode } {
  // 1. Clone the ast and nodeToEdit so we can freely edit them
  let modifiedAst = structuredClone(ast)
  const mNodeToEdit = structuredClone(nodeToEdit)

  // 2. Prepare unlabeled and labeled arguments
  let vars: { exprs: Expr[]; pathIfPipe?: PathToNode } = { exprs: [] }
  let acrossArg: Expr | undefined
  if (!mNodeToEdit) {
    const selectionVars = getVariableExprsFromSelection(
      bodies,
      artifactGraph,
      modifiedAst,
      wasmInstance,
      undefined,
      {
        lastChildLookup: true,
        artifactTypeFilter: ['compositeSolid', 'sweep'],
      }
    )
    if (err(selectionVars)) {
      return selectionVars
    }
    vars = selectionVars

    const isEdgeSelection = across.graphSelections.some(
      (selection) =>
        selection.entityRef?.type === 'edge' ||
        selection.artifact?.type === 'segment' ||
        selection.artifact?.type === 'sweepEdge' ||
        selection.artifact?.type === 'edgeCutEdge'
    )
    const pick = across.graphSelections[0]
    const ref = pick?.entityRef
    const face =
      !isEdgeSelection && pick
        ? resolveToCodeRef(pick, artifactGraph)?.artifact
        : undefined
    const faces = ref?.type === 'edge' ? ref.side_faces : []
    const ids = face?.type === 'wall' ? [face.id] : faces
    if (face?.type === 'wall' || faces.length === 2) {
      for (const solid of Object.values(variables)) {
        if (solid?.type !== 'Solid') continue
        const { value: surfaces, startCapId, endCapId } = solid.value
        // A straight edge can also touch a curved wall. Check for a cap on this solid.
        if (
          isEdgeSelection &&
          !faces.some((id) => id === startCapId || id === endCapId)
        ) {
          continue
        }
        if (
          surfaces.some(
            (s) => s.type === 'extrudeArc' && ids.includes(s.faceId)
          )
        ) {
          return new Error('Choose a flat face, plane, or straight edge.')
        }
      }
    }
    if (isEdgeSelection) {
      const result = getAxisExpression(
        undefined,
        across,
        modifiedAst,
        wasmInstance,
        artifactGraph
      )
      if (err(result)) {
        return result
      }
      modifiedAst = result.modifiedAst
      acrossArg = result.generatedAxis
    } else {
      const result = getPlaneExprFromSelection({
        ast: modifiedAst,
        artifactGraph,
        variables,
        plane: across,
        wasmInstance,
      })
      if (err(result)) {
        return result
      }
      modifiedAst = result.modifiedAst
      acrossArg = result.expr
    }
  }

  const objectsExpr = createVariableExpressionsArray(vars.exprs)
  const call = createCallExpressionStdLibKw(
    modelingStdLibCommandName('Mirror 3D'),
    objectsExpr,
    acrossArg ? [createLabeledArg('across', acrossArg)] : []
  )

  // 3. If edit, we assign the new function call declaration to the existing node,
  // otherwise just push to the end
  const pathToNode = setCallInAst({
    ast: modifiedAst,
    call,
    pathToEdit: mNodeToEdit,
    pathIfNewPipe: vars.pathIfPipe,
    variableIfNewDecl: KCL_DEFAULT_CONSTANT_PREFIXES.SOLID,
    labeledSelectionArgNames: ['across'],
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
