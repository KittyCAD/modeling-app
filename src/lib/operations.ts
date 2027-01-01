import { isolateHistory } from '@codemirror/commands'
import type { ImportStatement } from '@rust/kcl-lib/bindings/ImportStatement'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import type {
  Group,
  OpArg,
  OpKclValue,
  Operation,
} from '@rust/kcl-lib/bindings/Operation'
import type { CustomIconName } from '@src/components/CustomIcon'
import type { KclManager } from '@src/lang/KclManager'
import type { Editor } from '@src/lib/editors/registry/contract'
import { documentChanges } from '@src/lib/editors/changes'
import { toUtf16 } from '@src/lang/errors'
import { updateModelingState } from '@src/lang/modelingWorkflows'
import {
  deleteTermFromUnlabeledArgumentArray,
  deleteTopLevelStatement,
} from '@src/lang/modifyAst'
import {
  retrieveEdgeSelectionsFromOpArg,
  retrieveEdgeSelectionsFromLegacyOpArgs,
  retrieveEdgeSelectionFromOpValue,
} from '@src/lang/modifyAst/edges'
import {
  retrieveFaceSelectionsFromOpArgs,
  retrieveHoleBodyArgs,
  retrieveHoleBottomArgs,
  retrieveHoleTypeArgs,
  retrieveNonDefaultPlaneSelectionFromOpArg,
} from '@src/lang/modifyAst/faces'
import {
  SWEEP_CONSTANTS,
  SWEEP_MODULE,
  type SweepRelativeTo,
  retrieveAxisOrEdgeSelectionsFromOpArg,
  retrieveBodyTypeFromOpArg,
  retrieveTagDeclaratorFromOpArg,
} from '@src/lang/modifyAst/sweeps'
import {
  artifactToEntityRef,
  getNodeFromPath,
  getSketchVariableNameFromNodePath,
  getVariableNameFromNodePath,
  retrieveSelectionsFromOpArg,
  traverse,
} from '@src/lang/queryAst'
import type { StdLibCallOp } from '@src/lang/queryAst'
import type { Artifact } from '@src/lang/std/artifactGraph'
import {
  getArtifactOfTypes,
  getCodeRefsByArtifactId,
} from '@src/lang/std/artifactGraph'
import { findKwArg, isTopLevelModule } from '@src/lang/util'
import {
  type ArtifactGraph,
  type CallExpressionKw,
  type Expr,
  type OperationsByModule,
  type Program,
  type VariableDeclaration,
  getRootOperations,
  kclSettings,
  parse,
  resultIsOk,
  ROOT_MODULE_ID,
  pathToNodeFromRustNodePath,
} from '@src/lang/wasm'
import type {
  HelixModes,
  ModelingCommandSchema,
} from '@src/lib/commandBarConfigs/modelingCommandConfig'
import type {
  Command,
  KclCommandValue,
  KclExpression,
} from '@src/lib/commandTypes'
import {
  EXECUTION_TYPE_REAL,
  KCL_DEFAULT_CONSTANT_PREFIXES,
  KCL_DEFAULT_ORIGIN,
  KCL_PRELUDE_EXTRUDE_METHOD_MERGE,
  KCL_PRELUDE_EXTRUDE_METHOD_NEW,
  type KclPreludeBodyType,
  type KclPreludeExtrudeMethod,
  LEGACY_SKETCH_MODE_REMOVED_MESSAGE,
} from '@src/lib/constants'
import { isKclCommandValue } from '@src/lib/commandUtils'
import { deferOperation } from '@src/lib/commands/operation'
import { MODE_MODELING_COMMAND_SCOPE } from '@src/registry/contracts/commands'
import { getStringValue, stringToKclExpression } from '@src/lib/kclHelpers'
import { isDefaultPlaneStr } from '@src/lib/planes'
import type RustContext from '@src/lib/rustContext'
import { err, isErr } from '@src/lib/trap'
import { isNonNullable, stripQuotes } from '@src/lib/utils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { CommandBarMachineEvent } from '@src/machines/commandBarMachine'
import type { modelingMachine } from '@src/machines/modelingMachine'
import type { Selection, Selections } from '@src/machines/modelingSharedTypes'
import isEqual from 'react-fast-compare'
import type { ActorRefFrom } from 'xstate'

type ExecuteCommandEvent = CommandBarMachineEvent & {
  type: 'Find and select command'
}
type ExecuteCommandEventPayload = ExecuteCommandEvent['data']
type PrepareToEditFailurePayload = { reason: string }
type PrepareToEditCallback = (
  props: Omit<EnterEditFlowProps, 'commandBarSend'>
) =>
  | ExecuteCommandEventPayload
  | Promise<ExecuteCommandEventPayload | PrepareToEditFailurePayload>

interface StdLibCallInfo {
  label: string
  icon: CustomIconName
  /**
   * There are operations which are honored by the feature tree
   * that do not yet have a corresponding modeling command.
   */
  prepareToEdit?:
    | ExecuteCommandEventPayload
    | PrepareToEditCallback
    | PrepareToEditFailurePayload
  supportsAppearance?: boolean
  supportsTransform?: boolean
  supportsTranslate?: boolean
  supportsRotate?: boolean
  supportsScale?: boolean
}

export type FunctionCallOperation = Extract<
  Operation,
  { type: 'GroupBegin' }
> & {
  group: Extract<Group, { type: 'FunctionCall' }>
}

export function isFunctionCallOperation(
  operation: Operation
): operation is FunctionCallOperation {
  return (
    operation.type === 'GroupBegin' && operation.group.type === 'FunctionCall'
  )
}

// Whitespace changes can leave cached byte offsets behind. Use the same AST
// path for the row's selection and the dialog's arguments.
export function getFunctionCallNode(
  operation: FunctionCallOperation,
  program: Program,
  wasmInstance: ModuleType
) {
  const path = pathToNodeFromRustNodePath(operation.nodePath)
  const result = getNodeFromPath<
    Node<CallExpressionKw> | CallExpressionKw['arguments']
  >(program, path, wasmInstance)
  if (isErr(result) || result.deepPath.length !== path.length) return
  const name = operation.group.name?.split('::').at(-1)
  const { node } = result
  if (Array.isArray(node)) {
    // Older Engine paths stop at the sketch's argument list. Only a
    // unique matching call is safe to resolve after whitespace changes.
    if (!name || operation.nodePath.steps.at(-1)?.type !== 'CallKwArgs') return
    const matches: Node<CallExpressionKw>[] = []
    for (const { arg } of node) {
      traverse(arg, {
        enter(child) {
          if (
            child.type === 'CallExpressionKw' &&
            child.callee.name.name === name
          )
            matches.push(child)
        },
      })
    }
    return matches.length === 1 ? matches[0] : undefined
  }
  if (
    node.type === 'CallExpressionKw' &&
    (name == null || node.callee.name.name === name)
  )
    return node
}

interface FunctionCallEditView {
  editor: Editor
  render: () => Promise<void>
  isCurrent: () => boolean
}

function callArguments(call: CallExpressionKw) {
  return call.unlabeled
    ? [{ arg: call.unlabeled, label: null }, ...call.arguments]
    : call.arguments
}

function isBareName(
  expression: Expr
): expression is Extract<Expr, { type: 'Name' }> {
  return (
    expression.type === 'Name' &&
    !expression.abs_path &&
    expression.path.length === 0
  )
}

function isScalarValue(value: OpKclValue) {
  return (
    value.type === 'Number' || value.type === 'Bool' || value.type === 'String'
  )
}

function functionCallFields(
  code: string,
  call: Node<CallExpressionKw>,
  operation: FunctionCallOperation
) {
  const { labeledArgs, unlabeledArg, inputIndex } = operation.group
  const expressions = callArguments(call)
  const explicitLabels = new Set(call.arguments.map(({ label }) => label?.name))
  const isShorthand = (arg: Expr): arg is Extract<Expr, { type: 'Name' }> =>
    isBareName(arg) &&
    !explicitLabels.has(arg.name.name) &&
    Object.hasOwn(labeledArgs, arg.name.name)
  const inputs = expressions.filter(({ label }) => !label).map(({ arg }) => arg)
  // Formatted calls can have stale byte offsets. Older executions without a
  // position may still have one unambiguous input alongside shorthand names.
  const input =
    unlabeledArg?.sourceRange[0] !== operation.sourceRange[0]
      ? unlabeledArg
      : undefined
  let inputExpr = inputIndex == null ? undefined : inputs[inputIndex]
  if (input && isScalarValue(input.value) && !inputExpr) {
    const candidates = inputs.filter((arg) => !isShorthand(arg))
    const definite = candidates.filter((arg) => !isBareName(arg))
    if (candidates.length === 1) inputExpr = candidates[0]
    else if (definite.length === 1) inputExpr = definite[0]
    else
      return new Error(
        'Cannot identify the unlabeled input from this execution. Edit the call in the code editor.'
      )
  }
  // Spreading an array can legitimately repeat an input (n, n). Only
  // treat it as a spread if every unlabeled value is accounted for.
  const spread =
    !inputExpr &&
    input?.value.type === 'Array' &&
    inputs.filter((arg) => !isShorthand(arg)).length ===
      input.value.value.length
  const fields = []
  const seen = new Set<string>()
  for (const [index, { arg, label }] of expressions.entries()) {
    // Optional shorthand set to None is absent from runtime arguments.
    const shorthand =
      isBareName(arg) &&
      arg !== inputExpr &&
      (!spread || isShorthand(arg)) &&
      !explicitLabels.has(arg.name.name)
    const name = label?.name ?? (shorthand ? arg.name.name : null)
    if (name === null && arg !== inputExpr) continue
    if (name !== null) {
      if (seen.has(name))
        return new Error(
          `This call supplies ${name} more than once. Fix it in the code editor.`
        )
      seen.add(name)
    }
    const runtime =
      name === null
        ? input
        : Object.hasOwn(labeledArgs, name)
          ? labeledArgs[name]
          : undefined
    if (!runtime || !isScalarValue(runtime.value)) continue
    const prefix = name !== null && !label ? `${name} = ` : ''
    const range = call.argumentRanges?.[index]
    const from = toUtf16(range?.[0] ?? arg.start, code)
    const to = toUtf16(range?.[1] ?? arg.end, code)
    fields.push({
      key: `argument${fields.length}`,
      name,
      prefix,
      from,
      to,
      source: code.slice(from, to),
    })
  }
  if (!fields.length)
    return new Error(
      'This call has no editable number, boolean, or string arguments.'
    )

  // A bare name can silently turn into shorthand in a pipe. Optional
  // shorthand can also be absent from runtime arguments when it is None.
  const piped = operation.nodePath.steps.some(
    (step) => step.type === 'PipeBodyItem' && step.index > 0
  )
  // Replace from right to left so earlier source offsets stay valid.
  const reversed = fields.toReversed()
  const ambiguousInput = (value: Expr, values: Record<string, unknown>) => {
    if (!isBareName(value)) return false
    const name = value.name.name
    if (explicitLabels.has(name)) return false
    if (
      !piped &&
      !inputs.some(
        (arg) => arg !== inputExpr && isBareName(arg) && arg.name.name === name
      )
    )
      return false
    // An edited shorthand becomes an explicit label, leaving its former name
    // available as the positional input. Omitted arguments have no field.
    const shorthand = reversed.find(
      (field) => field.prefix && field.name === name
    )
    const replacement = shorthand && values[shorthand.key]
    return (
      !shorthand ||
      !isKclCommandValue(replacement) ||
      replacement.valueText === shorthand.source
    )
  }
  const draftFor = (values: Record<string, unknown>) => {
    let draft = code
    for (const field of reversed) {
      const value = values[field.key]
      if (!isKclCommandValue(value))
        return new Error(`Enter ${field.name ?? 'the unlabeled input'}.`)
      if (value.valueText === field.source) continue
      if (field.name === null && ambiguousInput(value.valueAst, values)) {
        return new Error(
          'This name could be a shorthand argument. Edit the input in the code editor.'
        )
      }
      draft =
        draft.slice(0, field.from) +
        field.prefix +
        value.valueText +
        draft.slice(field.to)
    }
    return draft
  }
  return { fields, draftFor }
}

// Look up scalar values by declaration. An outer variable can have the same
// name as a local one, and cached byte offsets can predate formatting.
function variablesAtCall(
  program: Program,
  operations: Operation[],
  call: FunctionCallOperation,
  wasmInstance: ModuleType
) {
  const scalars = new Set<Node<VariableDeclaration>>()
  for (const op of operations) {
    if (
      op.type !== 'VariableDeclaration' ||
      op.sourceRange[2] !== ROOT_MODULE_ID ||
      !isScalarValue(op.value)
    )
      continue
    const path = pathToNodeFromRustNodePath(op.nodePath)
    const declaration = getNodeFromPath<Node<VariableDeclaration>>(
      program,
      path,
      wasmInstance,
      'VariableDeclaration'
    )
    if (
      !isErr(declaration) &&
      declaration.deepPath.length === path.length &&
      declaration.node.type === 'VariableDeclaration' &&
      declaration.node.declaration.id.name === op.name
    )
      scalars.add(declaration.node)
  }

  // Visit only enclosing bodies, from outermost to innermost. A nearer
  // declaration shadows an earlier scalar even if it is an array or object.
  const names = new Set<string>()
  const path = pathToNodeFromRustNodePath(call.nodePath)
  for (const [depth, [field, kind]] of path.entries()) {
    if (field !== 'body' && !(field === 'items' && kind === 'Block')) continue
    const index = path[depth + 1]?.[0]
    if (typeof index !== 'number') continue
    const body = getNodeFromPath<Program['body']>(
      program,
      path.slice(0, depth + 1),
      wasmInstance
    )
    if (isErr(body)) continue
    for (const item of body.node.slice(0, index)) {
      const value =
        item.type === 'ExpressionStatement'
          ? item.expression
          : item.type === 'VariableDeclaration'
            ? item.declaration.init
            : undefined
      if (value?.type === 'LabelledExpression') names.delete(value.label.name)
      if (item.type !== 'VariableDeclaration') continue
      const { name } = item.declaration.id
      if (scalars.has(item)) names.add(name)
      else names.delete(name)
    }
  }
  return [...names]
}

export async function prepareToEditFunctionCall({
  operation,
  kclManager,
  owningView,
}: {
  operation: FunctionCallOperation
  kclManager: KclManager
  owningView: FunctionCallEditView
}): Promise<
  { command: Command; argDefaultValues: Record<string, unknown> } | Error
> {
  const code = kclManager.lastSuccessfulCode
  const path = kclManager.path
  const wasmInstance = await kclManager.wasmInstancePromise
  const isIdle = () => kclManager.modelingState?.matches('idle') === true
  const isCurrent = () =>
    isIdle() &&
    kclManager.code === code &&
    kclManager.path === path &&
    owningView.isCurrent() &&
    getRootOperations(kclManager.lastSuccessfulOperations).includes(operation)
  const staleError = () =>
    new Error(
      'The code changed. Close this dialog and reopen the function to edit it.'
    )
  if (!isIdle()) {
    return new Error('Finish the current tool before editing a function call.')
  }
  if (operation.sourceRange[2] !== ROOT_MODULE_ID) {
    return new Error(
      'Open the file containing this function call to edit its arguments.'
    )
  }
  const operations = getRootOperations(kclManager.lastSuccessfulOperations)
  if (!isCurrent()) {
    return new Error('Render your changes before editing this function call.')
  }
  if (!operation.group.name) {
    return new Error('Edit this callback in the code editor.')
  }
  if (
    operations.some(
      (other) =>
        other !== operation &&
        isFunctionCallOperation(other) &&
        isEqual(other.nodePath, operation.nodePath)
    )
  ) {
    return new Error(
      'This call runs multiple times. Edit it in the code editor to change all instances.'
    )
  }
  if (
    operation.nodePath.steps.some(
      (step) =>
        step.type === 'FunctionExpressionBody' ||
        step.type === 'FunctionExpressionBodyItem'
    )
  ) {
    return new Error('Edit calls inside function bodies in the code editor.')
  }
  const parsed = parse(code, wasmInstance)
  if (isErr(parsed)) return parsed
  if (!resultIsOk(parsed)) return staleError()
  const call = getFunctionCallNode(operation, parsed.program, wasmInstance)
  if (!call) return staleError()
  const settings = kclSettings(parsed.program, wasmInstance)
  if (isErr(settings)) return settings

  const editable = functionCallFields(code, call, operation)
  if (isErr(editable)) return editable
  const { fields, draftFor } = editable
  const suggestions = variablesAtCall(
    parsed.program,
    operations,
    operation,
    wasmInstance
  )
  const commandArgs: NonNullable<Command['args']> = {}
  const argDefaultValues: Record<string, string> = {}
  for (const { key, name, source } of fields) {
    commandArgs[key] = {
      inputType: 'kcl',
      displayName: name ?? 'Unlabeled input',
      required: true,
      // A bare positional name may bind to an omitted keyword parameter.
      variableSuggestions: name === null ? [] : suggestions,
      parseOnly: {
        kclVersion: parsed.kclVersion,
        experimentalFeatures: settings?.experimentalFeatures,
      },
      createVariable: 'disallow',
    }
    argDefaultValues[key] = source
  }

  let validatedCode: string | undefined
  const command: Command = {
    name: 'Edit Function Call',
    displayName: `Edit ${operation.group.name}`,
    groupId: 'modeling',
    scopes: [MODE_MODELING_COMMAND_SCOPE],
    useModelingDialog: true,
    needsReview: true,
    args: commandArgs,
    reviewValidation: async ({ argumentsToSubmit }) => {
      validatedCode = undefined
      if (!isCurrent()) return staleError()
      const draft = draftFor(argumentsToSubmit)
      if (isErr(draft)) return draft
      if (draft === code) {
        validatedCode = code
        return
      }
      const parsedDraft = parse(draft, wasmInstance)
      if (isErr(parsedDraft)) return parsedDraft
      if (!resultIsOk(parsedDraft)) {
        return new Error(
          parsedDraft.errors[0]?.message ?? 'Invalid function call.'
        )
      }
      const draftCall = getFunctionCallNode(
        operation,
        parsedDraft.program,
        wasmInstance
      )
      if (
        !draftCall ||
        parsedDraft.program.body.length !== parsed.program.body.length ||
        callArguments(draftCall).length !== callArguments(call).length
      ) {
        return new Error('Enter one expression per argument.')
      }
      validatedCode = draft
    },
    operation: deferOperation((values: Record<string, unknown> = {}) => {
      if (!isCurrent()) return staleError()
      if (validatedCode === undefined || draftFor(values) !== validatedCode) {
        return new Error(
          'Review the current arguments before submitting this edit.'
        )
      }
      if (validatedCode === code) return
      const { editor, render } = owningView
      if (
        editor.signal.aborted ||
        editor.readOnly.peek() ||
        editor.contents.peek() !== code
      )
        return staleError()
      editor.dispatch({
        changes: documentChanges(editor.state.doc, validatedCode),
        annotations: [isolateHistory.of('full')],
      })
      if (editor.contents.peek() !== validatedCode) return staleError()
      return render()
    }),
  }
  return { command, argDefaultValues }
}

function retrieveUnlabeledSelectionsForEdit(
  operation: StdLibCallOp,
  artifactGraph: ArtifactGraph
): Selections {
  if (!operation.unlabeledArg) {
    return emptySelections()
  }

  return selectionResultOrEmpty(
    retrieveSelectionsFromOpArg(operation.unlabeledArg, artifactGraph)
  )
}

function emptySelections(): Selections {
  return { graphSelections: [], otherSelections: [] }
}

// Selection reconstruction is best-effort in edit flows. The edit codemods
// preserve existing selection arguments when this fallback is used.
function selectionResultOrEmpty(result: Selections | Error): Selections {
  return isErr(result) ? emptySelections() : result
}

// Axis arguments can hold either an option value or a selection. Only the
// direction-vector form is an option value whose retrieval errors should fail.
function isExplicitAxisArgument(argument: OpArg): boolean {
  return argument.value.type === 'Object' && 'direction' in argument.value.value
}

// Helper functions for argument extraction
async function extractKclArgument(
  code: string,
  operation: StdLibCallOp,
  argName: string,
  rustContext: RustContext,
  isArray?: boolean,
  allowStringArrays?: boolean
): Promise<KclCommandValue | { error: string }> {
  const arg = operation.labeledArgs?.[argName]
  if (!arg?.sourceRange) {
    return { error: `Missing or invalid ${argName} argument` }
  }

  const result = await stringToKclExpression(
    code.slice(...arg.sourceRange.map((r) => toUtf16(r, code))),
    rustContext,
    { allowArrays: isArray, allowStringArrays }
  )

  if (err(result) || 'errors' in result) {
    return { error: `Failed to parse ${argName} argument as KCL expression` }
  }

  return result
}

/**
 * Extracts face selections for GDT annotations.
 *
 * Handles following types of face selections through direct tagging:
 * - Segment faces: Tagged directly on segments, converted to wall artifacts
 * - Cap faces: Tagged directly on sweeps using tagEnd/tagStart
 * GDT uses direct tagging for explicit face references.
 */
function extractFaceSelections(
  artifactGraph: ArtifactGraph,
  facesArg: OpArg
): Selection[] {
  const faceValues: OpKclValue[] =
    facesArg.value.type === 'Array' ? facesArg.value.value : [facesArg.value]

  const graphSelections: Selection[] = []

  for (const v of faceValues) {
    if (v.type !== 'TagIdentifier' || !v.artifact_id) {
      continue
    }

    const artifact = artifactGraph.get(v.artifact_id)
    if (!artifact) {
      continue
    }

    let targetArtifact = artifact
    let targetCodeRefs = getCodeRefsByArtifactId(v.artifact_id, artifactGraph)

    // Handle segment faces: Convert segment artifacts to wall artifacts for 3D operations
    if (artifact.type === 'segment') {
      const wallArtifact = Array.from(artifactGraph.values()).find(
        (candidate) =>
          candidate.type === 'wall' && candidate.segId === artifact.id
      )

      if (wallArtifact) {
        targetArtifact = wallArtifact
        const wallCodeRefs = getCodeRefsByArtifactId(
          wallArtifact.id,
          artifactGraph
        )

        if (wallCodeRefs && wallCodeRefs.length > 0) {
          targetCodeRefs = wallCodeRefs
        } else {
          const segArtifact = getArtifactOfTypes(
            { key: artifact.id, types: ['segment'] },
            artifactGraph
          )
          if (!isErr(segArtifact)) {
            targetCodeRefs = [segArtifact.codeRef]
          }
        }
      }
    }

    // Cap faces (from tagEnd/tagStart) are handled directly
    // as they already reference the correct cap artifacts
    if (targetCodeRefs && targetCodeRefs.length > 0) {
      graphSelections.push({
        artifact: targetArtifact,
        codeRef: targetCodeRefs[0],
      })
    }
  }

  return graphSelections
}

function extractDistanceTargetSelections(
  artifactGraph: ArtifactGraph,
  targetArg: OpArg
): Selection[] {
  const value = targetArg.value

  if (value.type === 'Object') {
    const selection = retrieveEdgeSelectionFromOpValue(value, artifactGraph)
    return isErr(selection) ? [] : [selection]
  }

  if (value.type === 'Uuid') {
    return retrieveEdgeSelectionsFromLegacyOpArgs(
      null,
      targetArg,
      artifactGraph
    ).graphSelections
  }

  if (value.type === 'Face') {
    const artifactId = value.artifact_id
    const artifact = artifactGraph.get(artifactId)
    const codeRefs = getCodeRefsByArtifactId(artifactId, artifactGraph)
    if (artifact && codeRefs && codeRefs.length > 0) {
      return [{ artifact, codeRef: codeRefs[0] }]
    }
  }

  const faceSelections = extractFaceSelections(artifactGraph, targetArg)
  if (faceSelections.length > 0) {
    return faceSelections
  }

  const edgeSelections = retrieveEdgeSelectionsFromLegacyOpArgs(
    null,
    targetArg,
    artifactGraph
  ).graphSelections
  if (edgeSelections.length > 0) {
    return edgeSelections
  }

  return []
}

function retrieveFaceAndEdgeSelectionsForEdit(
  artifactGraph: ArtifactGraph,
  facesArg?: OpArg,
  edgesArg?: OpArg
): Selections {
  const graphSelections: Selection[] = facesArg?.sourceRange
    ? extractFaceSelections(artifactGraph, facesArg).map((s) =>
        s.artifact
          ? {
              entityRef: artifactToEntityRef(s.artifact.type, s.artifact.id),
              codeRef: s.codeRef,
            }
          : { codeRef: s.codeRef }
      )
    : []

  if (edgesArg?.sourceRange) {
    const edgeValues =
      edgesArg.value.type === 'Array' ? edgesArg.value.value : [edgesArg.value]
    for (const value of edgeValues) {
      const edgeArg = { ...edgesArg, value }
      if (value.type === 'Object') {
        const selection = retrieveEdgeSelectionFromOpValue(value, artifactGraph)
        if (!isErr(selection)) graphSelections.push(selection)
      } else {
        const edges = retrieveEdgeSelectionsFromLegacyOpArgs(
          null,
          edgeArg,
          artifactGraph
        )
        graphSelections.push(...edges.graphSelections)
      }
    }
  }

  return { graphSelections, otherSelections: [] }
}

function retrieveFaceSelectionsForEdit(
  solidArg: OpArg | null | undefined,
  faceArg: OpArg | undefined,
  artifactGraph: ArtifactGraph
): Selections {
  if (!solidArg || !faceArg) {
    return emptySelections()
  }

  const result = retrieveFaceSelectionsFromOpArgs(
    solidArg,
    faceArg,
    artifactGraph
  )
  return isErr(result) ? emptySelections() : result.faces
}

function extractBooleanArgument(operation: StdLibCallOp, name: string) {
  const value = operation.labeledArgs[name]?.value
  return value?.type === 'Bool' ? value.value : undefined
}

function extractStringArgument(
  code: string,
  operation: StdLibCallOp,
  argName: string
): string | undefined {
  const arg = operation.labeledArgs?.[argName]
  return arg?.sourceRange
    ? code.slice(...arg.sourceRange.map((r) => toUtf16(r, code)))
    : undefined
}

function extractRequiredStringArgument(
  code: string,
  operation: StdLibCallOp,
  argName: string
): string | { error: string } {
  const arg = operation.labeledArgs?.[argName]
  if (!arg?.sourceRange) {
    return { error: `Missing or invalid ${argName} argument` }
  }

  const value = code.slice(...arg.sourceRange.map((r) => toUtf16(r, code)))
  if (!value) {
    return { error: `Couldn't retrieve ${argName} argument` }
  }

  return value
}

async function extractOptionalKclArgument(
  code: string,
  operation: StdLibCallOp,
  argName: string,
  rustContext: RustContext,
  isArray?: boolean,
  allowStringArrays?: boolean
): Promise<KclCommandValue | undefined | { error: string }> {
  if (!operation.labeledArgs?.[argName]?.sourceRange) {
    return undefined
  }

  return extractKclArgument(
    code,
    operation,
    argName,
    rustContext,
    isArray,
    allowStringArrays
  )
}

async function extractOptionalKclArrayArgument(
  code: string,
  operation: StdLibCallOp,
  argName: string,
  rustContext: RustContext
): Promise<KclCommandValue | undefined | { error: string }> {
  return extractOptionalKclArgument(
    code,
    operation,
    argName,
    rustContext,
    true,
    true
  )
}

/**
 * Gather up the a Parameter operation's data
 * to be used in the command bar edit flow.
 */
const prepareToEditParameter: PrepareToEditCallback = async ({
  operation,
  rustContext,
  code,
}) => {
  if (operation.type !== 'VariableDeclaration') {
    return { reason: 'Called on something not a variable declaration' }
  }

  const baseCommand = {
    name: 'parameter.edit',
    groupId: 'code',
  }

  // 1. Convert from the parameter's Operation to a KCL-type arg value
  const value = await stringToKclExpression(
    code.slice(...operation.sourceRange.map((r) => toUtf16(r, code))),
    rustContext
  )
  if (err(value) || 'errors' in value) {
    return { reason: "Couldn't retrieve length argument" }
  }

  // 2. The nodeToEdit is much simpler to transform.
  // We need the VariableDeclarator PathToNode though, so we slice it
  const nodeToEdit = pathToNodeFromRustNodePath(operation.nodePath).slice(0, -1)

  // 3. Assemble the default argument values for the command,
  // with `nodeToEdit` set, which will let the actor know
  // to edit the node that corresponds to the StdLibCall.
  const argDefaultValues = {
    value,
    nodeToEdit,
  }
  return {
    ...baseCommand,
    argDefaultValues,
  }
}

/**
 * Gather up the argument values for the Extrude command
 * to be used in the command bar edit flow.
 */
const prepareToEditExtrude: PrepareToEditCallback = async ({
  operation,
  rustContext,
  artifactGraph,
  code,
}) => {
  /** Version of `toUtf16` bound to our code, for mapping source range values. */
  const boundToUtf16 = (n: number) => toUtf16(n, code)
  const baseCommand = {
    name: 'Extrude',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  const sketches = retrieveUnlabeledSelectionsForEdit(operation, artifactGraph)

  // 2. Convert the length argument from a string to a KCL expression
  let length: KclCommandValue | undefined
  if ('length' in operation.labeledArgs && operation.labeledArgs.length) {
    const result = await stringToKclExpression(
      code.slice(...operation.labeledArgs.length.sourceRange.map(boundToUtf16)),
      rustContext
    )
    if (err(result) || 'errors' in result) {
      return { reason: "Couldn't retrieve length argument" }
    }

    length = result
  }

  let to: Selections | undefined
  if ('to' in operation.labeledArgs && operation.labeledArgs.to) {
    const graphSelections = extractFaceSelections(
      artifactGraph,
      operation.labeledArgs.to
    )
    to = {
      graphSelections: graphSelections.map((s) =>
        s.artifact
          ? {
              entityRef: artifactToEntityRef(s.artifact.type, s.artifact.id),
              codeRef: s.codeRef,
            }
          : { codeRef: s.codeRef }
      ),
      otherSelections: [],
    }
  }

  let direction: ModelingCommandSchema['Extrude']['direction'] | undefined
  if ('direction' in operation.labeledArgs && operation.labeledArgs.direction) {
    const axisEdgeSelection = retrieveAxisOrEdgeSelectionsFromOpArg(
      operation.labeledArgs.direction,
      artifactGraph
    )
    direction =
      isErr(axisEdgeSelection) || !axisEdgeSelection.edge
        ? emptySelections()
        : axisEdgeSelection.edge
  }

  // symmetric argument from a string to boolean
  let symmetric: boolean | undefined
  if ('symmetric' in operation.labeledArgs && operation.labeledArgs.symmetric) {
    symmetric =
      code.slice(
        ...operation.labeledArgs.symmetric.sourceRange.map(boundToUtf16)
      ) === 'true'
  }

  // bidirectionalLength argument from a string to a KCL expression
  let bidirectionalLength: KclCommandValue | undefined
  if (
    'bidirectionalLength' in operation.labeledArgs &&
    operation.labeledArgs.bidirectionalLength
  ) {
    const result = await stringToKclExpression(
      code.slice(
        ...operation.labeledArgs.bidirectionalLength.sourceRange.map(
          boundToUtf16
        )
      ),
      rustContext
    )
    if (err(result) || 'errors' in result) {
      return { reason: "Couldn't retrieve bidirectionalLength argument" }
    }

    bidirectionalLength = result
  }

  // tagStart and tagEng arguments
  let tagStart: string | undefined
  let tagEnd: string | undefined
  if ('tagStart' in operation.labeledArgs && operation.labeledArgs.tagStart) {
    tagStart = retrieveTagDeclaratorFromOpArg(
      operation.labeledArgs.tagStart,
      code
    )
  }
  if ('tagEnd' in operation.labeledArgs && operation.labeledArgs.tagEnd) {
    tagEnd = retrieveTagDeclaratorFromOpArg(operation.labeledArgs.tagEnd, code)
  }

  // twistAngle argument from a string to a KCL expression
  let twistAngle: KclCommandValue | undefined
  if (
    'twistAngle' in operation.labeledArgs &&
    operation.labeledArgs.twistAngle
  ) {
    const result = await stringToKclExpression(
      code.slice(
        ...operation.labeledArgs.twistAngle.sourceRange.map(boundToUtf16)
      ),
      rustContext
    )
    if (err(result) || 'errors' in result) {
      return { reason: "Couldn't retrieve twistAngle argument" }
    }

    twistAngle = result
  }

  // draftAngle argument from a string to a KCL expression
  let draftAngle: KclCommandValue | undefined
  if (
    'draftAngle' in operation.labeledArgs &&
    operation.labeledArgs.draftAngle
  ) {
    const result = await stringToKclExpression(
      code.slice(
        ...operation.labeledArgs.draftAngle.sourceRange.map(boundToUtf16)
      ),
      rustContext
    )
    if (err(result) || 'errors' in result) {
      return { reason: "Couldn't retrieve draftAngle argument" }
    }

    draftAngle = result
  }

  // twistAngleStep argument from a string to a KCL expression
  let twistAngleStep: KclCommandValue | undefined
  if (
    'twistAngleStep' in operation.labeledArgs &&
    operation.labeledArgs.twistAngleStep
  ) {
    const result = await stringToKclExpression(
      code.slice(
        ...operation.labeledArgs.twistAngleStep.sourceRange.map(boundToUtf16)
      ),
      rustContext
    )
    if (err(result) || 'errors' in result) {
      return { reason: "Couldn't retrieve twistAngleStep argument" }
    }

    twistAngleStep = result
  }

  // twistCenter argument from a Point2d to two KCL expression
  const twistCenterResult = await extractKclArgument(
    code,
    operation,
    'twistCenter',
    rustContext,
    true
  )
  const twistCenter: KclCommandValue | undefined =
    'error' in twistCenterResult ? undefined : twistCenterResult

  // method argument from a string to boolean
  let method: KclPreludeExtrudeMethod | undefined
  if ('method' in operation.labeledArgs && operation.labeledArgs.method) {
    const result = code.slice(
      ...operation.labeledArgs.method.sourceRange.map(boundToUtf16)
    )
    if (result === KCL_PRELUDE_EXTRUDE_METHOD_MERGE) {
      method = KCL_PRELUDE_EXTRUDE_METHOD_MERGE
    } else if (result === KCL_PRELUDE_EXTRUDE_METHOD_NEW) {
      method = KCL_PRELUDE_EXTRUDE_METHOD_NEW
    } else {
      return { reason: "Couldn't retrieve method argument" }
    }
  }

  // hideSeams argument from a string to boolean
  let hideSeams: boolean | undefined
  if ('hideSeams' in operation.labeledArgs && operation.labeledArgs.hideSeams) {
    hideSeams =
      code.slice(
        ...operation.labeledArgs.hideSeams.sourceRange.map(boundToUtf16)
      ) === 'true'
  }

  // bodyType argument from a string
  let bodyType: KclPreludeBodyType | undefined
  if ('bodyType' in operation.labeledArgs && operation.labeledArgs.bodyType) {
    const res = retrieveBodyTypeFromOpArg(operation.labeledArgs.bodyType, code)
    if (err(res)) return { reason: res.message }
    bodyType = res
  }

  // 3. Assemble the default argument values for the command,
  // with `nodeToEdit` set, which will let the actor know
  // to edit the node that corresponds to the StdLibCall.
  const argDefaultValues: ModelingCommandSchema['Extrude'] = {
    sketches,
    length,
    to,
    direction,
    symmetric,
    bidirectionalLength,
    tagStart,
    tagEnd,
    draftAngle,
    twistAngle,
    twistAngleStep,
    twistCenter,
    method,
    hideSeams,
    bodyType,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }
  return {
    ...baseCommand,
    argDefaultValues,
  }
}

/**
 * Gather up the argument values for the Loft command
 * to be used in the command bar edit flow.
 */
const prepareToEditLoft: PrepareToEditCallback = async ({
  operation,
  rustContext,
  code,
  artifactGraph,
}) => {
  const baseCommand = {
    name: 'Loft',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  /** Version of `toUtf16` bound to our code, for mapping source range values. */
  const boundToUtf16 = (n: number) => toUtf16(n, code)

  const sketches = retrieveUnlabeledSelectionsForEdit(operation, artifactGraph)

  // 2.
  // vDegree argument from a string to a KCL expression
  let vDegree: KclCommandValue | undefined
  if ('vDegree' in operation.labeledArgs && operation.labeledArgs.vDegree) {
    const result = await stringToKclExpression(
      code.slice(
        ...operation.labeledArgs.vDegree.sourceRange.map(boundToUtf16)
      ),
      rustContext
    )
    if (err(result) || 'errors' in result) {
      return { reason: "Couldn't retrieve vDegree argument" }
    }

    vDegree = result
  }

  // bezApproximateRational argument from a string to boolean
  let bezApproximateRational: boolean | undefined
  if (
    'bezApproximateRational' in operation.labeledArgs &&
    operation.labeledArgs.bezApproximateRational
  ) {
    bezApproximateRational =
      code.slice(
        ...operation.labeledArgs.bezApproximateRational.sourceRange.map(
          boundToUtf16
        )
      ) === 'true'
  }

  // baseCurveIndex argument from a string to a KCL expression
  let baseCurveIndex: KclCommandValue | undefined
  if (
    'baseCurveIndex' in operation.labeledArgs &&
    operation.labeledArgs.baseCurveIndex
  ) {
    const result = await stringToKclExpression(
      code.slice(
        ...operation.labeledArgs.baseCurveIndex.sourceRange.map(boundToUtf16)
      ),
      rustContext
    )
    if (err(result) || 'errors' in result) {
      return { reason: "Couldn't retrieve baseCurveIndex argument" }
    }

    baseCurveIndex = result
  }

  const toleranceResult = await extractOptionalKclArgument(
    code,
    operation,
    'tolerance',
    rustContext
  )
  if (toleranceResult && 'error' in toleranceResult) {
    return { reason: toleranceResult.error }
  }
  const tolerance = toleranceResult

  // tagStart and tagEnd arguments
  let tagStart: string | undefined
  let tagEnd: string | undefined
  if ('tagStart' in operation.labeledArgs && operation.labeledArgs.tagStart) {
    tagStart = retrieveTagDeclaratorFromOpArg(
      operation.labeledArgs.tagStart,
      code
    )
  }
  if ('tagEnd' in operation.labeledArgs && operation.labeledArgs.tagEnd) {
    tagEnd = retrieveTagDeclaratorFromOpArg(operation.labeledArgs.tagEnd, code)
  }

  // bodyType argument from a string
  let bodyType: KclPreludeBodyType | undefined
  if ('bodyType' in operation.labeledArgs && operation.labeledArgs.bodyType) {
    const res = retrieveBodyTypeFromOpArg(operation.labeledArgs.bodyType, code)
    if (err(res)) return { reason: res.message }
    bodyType = res
  }

  // 3. Assemble the default argument values for the command,
  // with `nodeToEdit` set, which will let the actor know
  // to edit the node that corresponds to the StdLibCall.
  const argDefaultValues: ModelingCommandSchema['Loft'] = {
    sketches,
    vDegree,
    bezApproximateRational,
    baseCurveIndex,
    tolerance,
    tagStart,
    tagEnd,
    bodyType,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }
  return {
    ...baseCommand,
    argDefaultValues,
  }
}

/**
 * Gather up the argument values for the Chamfer command
 * to be used in the command bar edit flow.
 */
const prepareToEditFillet: PrepareToEditCallback = async ({
  operation,
  rustContext,
  code,
  artifactGraph,
}) => {
  const baseCommand = {
    name: 'Fillet',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  // 1. Map the selected edges from either legacy tags or the new edges kwarg.
  const edgesArg =
    operation.labeledArgs?.edges ?? operation.labeledArgs?.edgeRefs

  let selection: Selections
  if (edgesArg) {
    selection = selectionResultOrEmpty(
      retrieveEdgeSelectionsFromOpArg(edgesArg, artifactGraph)
    )
  } else if (operation.labeledArgs?.tags) {
    selection = retrieveEdgeSelectionsFromLegacyOpArgs(
      operation.unlabeledArg,
      operation.labeledArgs.tags,
      artifactGraph,
      code
    )
  } else {
    selection = emptySelections()
  }

  // 2. Convert the radius argument from a string to a KCL expression
  const radius = await extractKclArgument(
    code,
    operation,
    'radius',
    rustContext
  )
  if ('error' in radius) {
    return { reason: radius.error }
  }

  const tagValue = operation.labeledArgs.tag?.value
  const tag = tagValue?.type === 'TagDeclarator' ? tagValue.name : undefined
  const toleranceResult = await extractOptionalKclArgument(
    code,
    operation,
    'tolerance',
    rustContext
  )
  if (toleranceResult && 'error' in toleranceResult) {
    return { reason: toleranceResult.error }
  }
  const tolerance = toleranceResult
  const versionResult = await extractKclArgument(
    code,
    operation,
    'version',
    rustContext
  )
  const version = 'error' in versionResult ? undefined : versionResult

  // 3. Assemble the default argument values for the command,
  // with `nodeToEdit` set, which will let the actor know
  // to edit the node that corresponds to the StdLibCall.
  const tangentChain = extractBooleanArgument(operation, 'tangentChain')
  const argDefaultValues: ModelingCommandSchema['Fillet'] = {
    tangentChain,
    tangentChainOnOpen: tangentChain,
    selection,
    radius,
    tolerance,
    tag,
    version,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }
  return {
    ...baseCommand,
    argDefaultValues,
  }
}

/**
 * Gather up the argument values for the Chamfer command
 * to be used in the command bar edit flow.
 */
const prepareToEditChamfer: PrepareToEditCallback = async ({
  operation,
  rustContext,
  code,
  artifactGraph,
}) => {
  const baseCommand = {
    name: 'Chamfer',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  // 1. Map the selected edges from either legacy tags or the new edges kwarg.
  const edgesArg =
    operation.labeledArgs?.edges ?? operation.labeledArgs?.edgeRefs

  let selection: Selections
  if (edgesArg) {
    selection = selectionResultOrEmpty(
      retrieveEdgeSelectionsFromOpArg(edgesArg, artifactGraph)
    )
  } else if (operation.labeledArgs?.tags) {
    selection = retrieveEdgeSelectionsFromLegacyOpArgs(
      operation.unlabeledArg,
      operation.labeledArgs.tags,
      artifactGraph,
      code
    )
  } else {
    selection = emptySelections()
  }

  // 2. Convert the length argument from a string to a KCL expression
  const length = await extractKclArgument(
    code,
    operation,
    'length',
    rustContext
  )
  if ('error' in length) return { reason: length.error }

  const optionalArgs = await Promise.all([
    extractKclArgument(code, operation, 'secondLength', rustContext),
    extractKclArgument(code, operation, 'angle', rustContext),
    extractKclArgument(code, operation, 'version', rustContext),
  ])

  const [secondLength, angle, version] = optionalArgs.map((arg) =>
    'error' in arg ? undefined : arg
  )

  const tagValue = operation.labeledArgs.tag?.value
  const tag = tagValue?.type === 'TagDeclarator' ? tagValue.name : undefined

  // 3. Assemble the default argument values for the command,
  // with `nodeToEdit` set, which will let the actor know
  // to edit the node that corresponds to the StdLibCall.
  const argDefaultValues: ModelingCommandSchema['Chamfer'] = {
    tangentChain: extractBooleanArgument(operation, 'tangentChain'),
    selection,
    length,
    secondLength,
    angle,
    tag,
    version,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }
  return {
    ...baseCommand,
    argDefaultValues,
  }
}

/**
 * Gather up the argument values for the Shell command
 * to be used in the command bar edit flow.
 */
const prepareToEditShell: PrepareToEditCallback = async ({
  operation,
  rustContext,
  code,
  artifactGraph,
}) => {
  const baseCommand = {
    name: 'Shell',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  /** Version of `toUtf16` bound to our code, for mapping source range values. */
  const boundToUtf16 = (n: number) => toUtf16(n, code)

  // 1. Map the unlabeled and faces arguments to solid2d selections
  const faces = retrieveFaceSelectionsForEdit(
    operation.unlabeledArg,
    operation.labeledArgs.faces,
    artifactGraph
  )

  // 2. Convert the thickness argument from a string to a KCL expression
  if (
    !('thickness' in operation.labeledArgs && operation.labeledArgs.thickness)
  ) {
    return { reason: 'thickness is required' }
  }

  const thickness = await stringToKclExpression(
    code.slice(
      ...operation.labeledArgs.thickness.sourceRange.map(boundToUtf16)
    ),
    rustContext
  )
  if (err(thickness) || 'errors' in thickness) {
    return { reason: "Couldn't retrieve thickness argument" }
  }

  // 3. Assemble the default argument values for the command,
  // with `nodeToEdit` set, which will let the actor know
  // to edit the node that corresponds to the StdLibCall.
  const argDefaultValues: ModelingCommandSchema['Shell'] = {
    faces,
    thickness,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }
  return {
    ...baseCommand,
    argDefaultValues,
  }
}

/**
 * Gather up the argument values for the Hole command
 * to be used in the command bar edit flow.
 */
const prepareToEditHole: PrepareToEditCallback = async ({
  operation,
  rustContext,
  artifactGraph,
  code,
}) => {
  const baseCommand = {
    name: 'Hole',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  // 1. Map the unlabeled face arguments to solid2d selections
  const face = retrieveFaceSelectionsForEdit(
    operation.unlabeledArg,
    operation.labeledArgs.face,
    artifactGraph
  )

  // 2.1 Convert the required arg from string to KclExpression
  const isArray = true
  const cutAt = await extractKclArgument(
    code,
    operation,
    'cutAt',
    rustContext,
    isArray
  )
  if ('error' in cutAt) return { reason: cutAt.error }

  // 2.2 Handle the holeBody required 'mode' arg and its related optional args
  const body = await retrieveHoleBodyArgs(
    operation.labeledArgs?.holeBody,
    await rustContext.wasmInstancePromise,
    rustContext
  )
  if (err(body)) return { reason: body.message }
  const { holeBody, blindDepth, blindDiameter } = body

  // 2.3 Handle the holeBottom required 'mode' arg and its related optional args
  const bottom = await retrieveHoleBottomArgs(
    operation.labeledArgs?.holeBottom,
    await rustContext.wasmInstancePromise,
    rustContext
  )
  if (err(bottom)) return { reason: bottom.message }
  const { holeBottom, drillPointAngle } = bottom

  // 2.3 Handle the holeType required 'mode' arg and its related optional args
  const rType = await retrieveHoleTypeArgs(
    operation.labeledArgs?.holeType,
    await rustContext.wasmInstancePromise,
    rustContext
  )
  if (err(rType)) return { reason: rType.message }
  const {
    holeType,
    counterboreDepth,
    counterboreDiameter,
    countersinkAngle,
    countersinkDiameter,
    countersinkHeadClearance,
  } = rType

  // 3. Assemble the default argument values for the command,
  // with `nodeToEdit` set, which will let the actor know
  // to edit the node that corresponds to the StdLibCall.
  const argDefaultValues: ModelingCommandSchema['Hole'] = {
    face,
    cutAt,
    holeType,
    counterboreDepth,
    counterboreDiameter,
    countersinkAngle,
    countersinkDiameter,
    countersinkHeadClearance,
    holeBody,
    blindDiameter,
    blindDepth,
    holeBottom,
    drillPointAngle,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }
  return {
    ...baseCommand,
    argDefaultValues,
  }
}

/**
 * Gather up the argument values for the Helical Gear command
 * to be used in the command bar edit flow.
 */
const prepareToEditHelicalGear: PrepareToEditCallback = async ({
  operation,
  rustContext,
  code,
}) => {
  const baseCommand = {
    name: 'Helical Gear',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  const [nTeeth, module, pressureAngle, helixAngle, gearHeight] =
    await Promise.all([
      extractKclArgument(code, operation, 'nTeeth', rustContext),
      extractKclArgument(code, operation, 'module', rustContext),
      extractKclArgument(code, operation, 'pressureAngle', rustContext),
      extractKclArgument(code, operation, 'helixAngle', rustContext),
      extractKclArgument(code, operation, 'gearHeight', rustContext),
    ])

  if ('error' in nTeeth) return { reason: nTeeth.error }
  if ('error' in module) return { reason: module.error }
  if ('error' in pressureAngle) return { reason: pressureAngle.error }
  if ('error' in helixAngle) return { reason: helixAngle.error }
  if ('error' in gearHeight) return { reason: gearHeight.error }

  const argDefaultValues: ModelingCommandSchema['Helical Gear'] = {
    nTeeth,
    module,
    pressureAngle,
    helixAngle,
    gearHeight,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }
  return {
    ...baseCommand,
    argDefaultValues,
  }
}

/**
 * Gather up the argument values for the Herringbone Gear command
 * to be used in the command bar edit flow.
 */
const prepareToEditHerringboneGear: PrepareToEditCallback = async ({
  operation,
  rustContext,
  code,
}) => {
  const baseCommand = {
    name: 'Herringbone Gear',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  const [nTeeth, module, pressureAngle, gearHeight, helixAngle] =
    await Promise.all([
      extractKclArgument(code, operation, 'nTeeth', rustContext),
      extractKclArgument(code, operation, 'module', rustContext),
      extractKclArgument(code, operation, 'pressureAngle', rustContext),
      extractKclArgument(code, operation, 'gearHeight', rustContext),
      extractKclArgument(code, operation, 'helixAngle', rustContext),
    ])

  if ('error' in nTeeth) return { reason: nTeeth.error }
  if ('error' in module) return { reason: module.error }
  if ('error' in pressureAngle) return { reason: pressureAngle.error }
  if ('error' in gearHeight) return { reason: gearHeight.error }
  if ('error' in helixAngle) return { reason: helixAngle.error }

  const argDefaultValues: ModelingCommandSchema['Herringbone Gear'] = {
    nTeeth,
    module,
    pressureAngle,
    gearHeight,
    helixAngle,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }
  return {
    ...baseCommand,
    argDefaultValues,
  }
}

/**
 * Gather up the argument values for the Spur Gear command
 * to be used in the command bar edit flow.
 */
const prepareToEditSpurGear: PrepareToEditCallback = async ({
  operation,
  rustContext,
  code,
}) => {
  const baseCommand = {
    name: 'Spur Gear',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  const [nTeeth, module, pressureAngle, gearHeight] = await Promise.all([
    extractKclArgument(code, operation, 'nTeeth', rustContext),
    extractKclArgument(code, operation, 'module', rustContext),
    extractKclArgument(code, operation, 'pressureAngle', rustContext),
    extractKclArgument(code, operation, 'gearHeight', rustContext),
  ])

  if ('error' in nTeeth) return { reason: nTeeth.error }
  if ('error' in module) return { reason: module.error }
  if ('error' in pressureAngle) return { reason: pressureAngle.error }
  if ('error' in gearHeight) return { reason: gearHeight.error }

  const argDefaultValues: ModelingCommandSchema['Spur Gear'] = {
    nTeeth,
    module,
    pressureAngle,
    gearHeight,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }
  return {
    ...baseCommand,
    argDefaultValues,
  }
}

/**
 * Gather up the argument values for the Ring Gear command
 * to be used in the command bar edit flow.
 */
const prepareToEditRingGear: PrepareToEditCallback = async ({
  operation,
  rustContext,
  code,
}) => {
  const baseCommand = {
    name: 'Ring Gear',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  const [nTeeth, module, pressureAngle, helixAngle, gearHeight] =
    await Promise.all([
      extractKclArgument(code, operation, 'nTeeth', rustContext),
      extractKclArgument(code, operation, 'module', rustContext),
      extractKclArgument(code, operation, 'pressureAngle', rustContext),
      extractKclArgument(code, operation, 'helixAngle', rustContext),
      extractKclArgument(code, operation, 'gearHeight', rustContext),
    ])

  if ('error' in nTeeth) return { reason: nTeeth.error }
  if ('error' in module) return { reason: module.error }
  if ('error' in pressureAngle) return { reason: pressureAngle.error }
  if ('error' in helixAngle) return { reason: helixAngle.error }
  if ('error' in gearHeight) return { reason: gearHeight.error }

  const argDefaultValues: ModelingCommandSchema['Ring Gear'] = {
    nTeeth,
    module,
    pressureAngle,
    helixAngle,
    gearHeight,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }
  return {
    ...baseCommand,
    argDefaultValues,
  }
}

/**
 * Gather up the argument values for the Clone command
 * to be used in the command bar edit flow.
 */
const prepareToEditClone: PrepareToEditCallback = async ({
  operation,
  artifactGraph,
}) => {
  const baseCommand = {
    name: 'Clone',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall' || operation.name !== 'clone') {
    return { reason: 'Wrong operation type' }
  }

  const objects = retrieveUnlabeledSelectionsForEdit(operation, artifactGraph)
  const argDefaultValues: ModelingCommandSchema['Clone'] = {
    objects,
    variableName: KCL_DEFAULT_CONSTANT_PREFIXES.CLONE,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }
  return {
    ...baseCommand,
    argDefaultValues,
  }
}

const prepareToEditOffsetPlane: PrepareToEditCallback = async ({
  operation,
  rustContext,
  code,
  artifactGraph,
}) => {
  const baseCommand = {
    name: 'Offset plane',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  /** Version of `toUtf16` bound to our code, for mapping source range values. */
  const boundToUtf16 = (n: number) => toUtf16(n, code)

  // 1. Map the plane and faces arguments to plane or face selections
  let plane = emptySelections()
  if (operation.unlabeledArg) {
    const maybeDefaultPlaneName = getStringValue(
      code,
      operation.unlabeledArg.sourceRange
    )
    if (isDefaultPlaneStr(maybeDefaultPlaneName)) {
      const id = rustContext.getDefaultPlaneId(maybeDefaultPlaneName)
      if (!isErr(id)) {
        plane = {
          graphSelections: [],
          otherSelections: [{ id, name: maybeDefaultPlaneName }],
        }
      }
    } else {
      plane = selectionResultOrEmpty(
        retrieveNonDefaultPlaneSelectionFromOpArg(
          operation.unlabeledArg,
          artifactGraph
        )
      )
    }
  }

  // 2. Convert the offset argument from a string to a KCL expression
  if (!operation.labeledArgs?.offset) {
    return { reason: 'Missing or invalid instances argument' }
  }
  const offset = await stringToKclExpression(
    code.slice(...operation.labeledArgs.offset.sourceRange.map(boundToUtf16)),
    rustContext
  )
  if (err(offset) || 'errors' in offset) {
    return { reason: "Couldn't retrieve thickness argument" }
  }

  // Assemble the default argument values for the Offset Plane command,
  // with `nodeToEdit` set, which will let the Offset Plane actor know
  // to edit the node that corresponds to the StdLibCall.
  const argDefaultValues: ModelingCommandSchema['Offset plane'] = {
    plane,
    offset,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }

  return {
    ...baseCommand,
    argDefaultValues,
  }
}

/**
 * Gather up the argument values for the sweep command
 * to be used in the command bar edit flow.
 */
const prepareToEditSweep: PrepareToEditCallback = async ({
  operation,
  code,
  artifactGraph,
  rustContext,
}) => {
  const baseCommand = {
    name: 'Sweep',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  /** Version of `toUtf16` bound to our code, for mapping source range values. */
  const boundToUtf16 = (n: number) => toUtf16(n, code)

  const sketches = retrieveUnlabeledSelectionsForEdit(operation, artifactGraph)

  // 2. Prepare labeled arguments
  const path = operation.labeledArgs.path
    ? selectionResultOrEmpty(
        retrieveSelectionsFromOpArg(operation.labeledArgs.path, artifactGraph)
      )
    : emptySelections()

  // optional arguments
  let sectional: boolean | undefined
  if ('sectional' in operation.labeledArgs && operation.labeledArgs.sectional) {
    sectional =
      code.slice(
        ...operation.labeledArgs.sectional.sourceRange.map(boundToUtf16)
      ) === 'true'
  }

  const toleranceResult = await extractOptionalKclArgument(
    code,
    operation,
    'tolerance',
    rustContext
  )
  if (toleranceResult && 'error' in toleranceResult) {
    return { reason: toleranceResult.error }
  }
  const tolerance = toleranceResult

  let translateProfileToPath: boolean | undefined
  if (
    'translateProfileToPath' in operation.labeledArgs &&
    operation.labeledArgs.translateProfileToPath
  ) {
    translateProfileToPath =
      code.slice(
        ...operation.labeledArgs.translateProfileToPath.sourceRange.map(
          boundToUtf16
        )
      ) === 'true'
  }

  let orientProfilePerpendicular: boolean | undefined
  if (
    'orientProfilePerpendicular' in operation.labeledArgs &&
    operation.labeledArgs.orientProfilePerpendicular
  ) {
    orientProfilePerpendicular =
      code.slice(
        ...operation.labeledArgs.orientProfilePerpendicular.sourceRange.map(
          boundToUtf16
        )
      ) === 'true'
  }

  let relativeTo: SweepRelativeTo | undefined
  if (
    'relativeTo' in operation.labeledArgs &&
    operation.labeledArgs.relativeTo
  ) {
    const result = code.slice(
      ...operation.labeledArgs.relativeTo.sourceRange.map(boundToUtf16)
    )
    if (result === `${SWEEP_MODULE}::${SWEEP_CONSTANTS.SKETCH_PLANE}`) {
      relativeTo = SWEEP_CONSTANTS.SKETCH_PLANE
    } else if (result === `${SWEEP_MODULE}::${SWEEP_CONSTANTS.TRAJECTORY}`) {
      relativeTo = SWEEP_CONSTANTS.TRAJECTORY
    } else {
      return { reason: "Couldn't retrieve relativeTo argument" }
    }
  }

  // tagStart and tagEng arguments
  let tagStart: string | undefined
  let tagEnd: string | undefined
  if ('tagStart' in operation.labeledArgs && operation.labeledArgs.tagStart) {
    tagStart = retrieveTagDeclaratorFromOpArg(
      operation.labeledArgs.tagStart,
      code
    )
  }
  if ('tagEnd' in operation.labeledArgs && operation.labeledArgs.tagEnd) {
    tagEnd = retrieveTagDeclaratorFromOpArg(operation.labeledArgs.tagEnd, code)
  }

  // bodyType argument from a string
  let bodyType: KclPreludeBodyType | undefined
  if ('bodyType' in operation.labeledArgs && operation.labeledArgs.bodyType) {
    const res = retrieveBodyTypeFromOpArg(operation.labeledArgs.bodyType, code)
    if (err(res)) return { reason: res.message }
    bodyType = res
  }

  let version: KclCommandValue | undefined
  if ('version' in operation.labeledArgs && operation.labeledArgs.version) {
    const result = await stringToKclExpression(
      code.slice(
        ...operation.labeledArgs.version.sourceRange.map(boundToUtf16)
      ),
      rustContext
    )
    if (err(result) || 'errors' in result) {
      return { reason: "Couldn't retrieve version argument" }
    }
    version = result
  }

  // 3. Assemble the default argument values for the command,
  // with `nodeToEdit` set, which will let the actor know
  // to edit the node that corresponds to the StdLibCall.
  const argDefaultValues: ModelingCommandSchema['Sweep'] = {
    sketches,
    path,
    sectional,
    tolerance,
    relativeTo,
    translateProfileToPath,
    orientProfilePerpendicular,
    tagStart,
    tagEnd,
    bodyType,
    version,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }
  return {
    ...baseCommand,
    argDefaultValues,
  }
}

const prepareToEditHelix: PrepareToEditCallback = async ({
  operation,
  rustContext,
  code,
  artifactGraph,
}) => {
  const baseCommand = {
    name: 'Helix',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall' || !operation.labeledArgs) {
    const reason = 'Wrong operation type or arguments'
    return { reason }
  }

  /** Version of `toUtf16` bound to our code, for mapping source range values. */
  const boundToUtf16 = (n: number) => toUtf16(n, code)

  // Flow arg
  let mode: HelixModes = 'Axis'
  // Three different arguments depending on mode
  let axis: string | undefined
  let edge: Selections | undefined
  let cylinder: Selections | undefined
  // axis can be legacy (tag/axis) or an edge reference payload (object with sideFaces); edgeRef is legacy refactor name
  const axisArg = operation.labeledArgs?.axis
  const edgeRefArg =
    'edgeRef' in operation.labeledArgs
      ? operation.labeledArgs.edgeRef
      : undefined
  const axisIsEdgeRefPayload =
    axisArg?.value?.type === 'Object' && axisArg.value.value.sideFaces
  const edgeRefPayload = axisIsEdgeRefPayload ? axisArg : edgeRefArg
  if (edgeRefPayload) {
    const { retrieveEdgeSelectionFromOpValue } = await import(
      '@src/lang/modifyAst/edges'
    )
    const edgeSelection = retrieveEdgeSelectionFromOpValue(
      edgeRefPayload.value,
      artifactGraph
    )
    mode = 'Edge'
    edge = isErr(edgeSelection)
      ? emptySelections()
      : { graphSelections: [edgeSelection], otherSelections: [] }
  } else if (axisArg) {
    const axisEdgeSelection = retrieveAxisOrEdgeSelectionsFromOpArg(
      axisArg,
      artifactGraph
    )
    if (isErr(axisEdgeSelection)) {
      if (isExplicitAxisArgument(axisArg)) {
        return { reason: 'Invalid direction-vector axis argument' }
      }
      mode = 'Edge'
      edge = emptySelections()
    } else {
      mode = axisEdgeSelection.axisOrEdge
      axis = axisEdgeSelection.axis
      edge = axisEdgeSelection.edge
    }
  } else if (
    'cylinder' in operation.labeledArgs &&
    operation.labeledArgs.cylinder
  ) {
    // axis cylinder selection arg
    cylinder = selectionResultOrEmpty(
      retrieveSelectionsFromOpArg(operation.labeledArgs.cylinder, artifactGraph)
    )
    mode = 'Cylinder'
  }

  // revolutions kcl arg (required for all)
  const revolutions = await stringToKclExpression(
    code.slice(
      ...(operation.labeledArgs.revolutions?.sourceRange.map(boundToUtf16) ??
        [])
    ),
    rustContext
  )
  if (err(revolutions) || 'errors' in revolutions) {
    const reason = 'Errors found in revolutions argument'
    return { reason }
  }

  // angleStart kcl arg (required for all)
  const angleStart = await stringToKclExpression(
    code.slice(
      ...(operation.labeledArgs.angleStart?.sourceRange.map(boundToUtf16) ?? [])
    ),
    rustContext
  )
  if (err(angleStart) || 'errors' in angleStart) {
    const reason = 'Errors found in angleStart argument'
    return { reason }
  }

  // radius and cylinder and kcl arg (only for axis or edge)
  let radius: KclExpression | undefined // axis or edge modes only
  if ('radius' in operation.labeledArgs && operation.labeledArgs.radius) {
    const r = await stringToKclExpression(
      code.slice(...operation.labeledArgs.radius.sourceRange.map(boundToUtf16)),
      rustContext
    )
    if (err(r) || 'errors' in r) {
      const reason = 'Error in radius argument retrieval'
      return { reason }
    }

    radius = r
  }

  // length kcl arg (axis or edge modes only)
  let length: KclExpression | undefined
  if ('length' in operation.labeledArgs && operation.labeledArgs.length) {
    const r = await stringToKclExpression(
      code.slice(...operation.labeledArgs.length.sourceRange.map(boundToUtf16)),
      rustContext
    )
    if (err(r) || 'errors' in r) {
      return { reason: 'Error in length argument retrieval' }
    }

    length = r
  }

  const ccw = extractBooleanArgument(operation, 'ccw')

  // Direction alone loses an offset or a named reference.
  if (
    axis &&
    axisArg &&
    code.slice(...axisArg.sourceRange.map(boundToUtf16)).trim() !== axis
  ) {
    axis = 'Existing'
  }

  const argDefaultValues: ModelingCommandSchema['Helix'] = {
    mode,
    axis,
    edge,
    cylinder,
    revolutions,
    angleStart,
    radius,
    length,
    ccw,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }

  return {
    ...baseCommand,
    argDefaultValues,
  }
}

/**
 * Gather up the argument values for the Revolve command
 * to be used in the command bar edit flow.
 */
const prepareToEditRevolve: PrepareToEditCallback = async ({
  operation,
  artifact,
  rustContext,
  artifactGraph,
  code,
}) => {
  const baseCommand = {
    name: 'Revolve',
    groupId: 'modeling',
  }
  if (!artifact || operation.type !== 'StdLibCall' || !operation.labeledArgs) {
    const reason = 'Wrong operation type or artifact'
    return { reason }
  }

  /** Version of `toUtf16` bound to our code, for mapping source range values. */
  const boundToUtf16 = (n: number) => toUtf16(n, code)

  const sketches = retrieveUnlabeledSelectionsForEdit(operation, artifactGraph)

  // 2. Prepare labeled arguments: axis or edge reference payload
  let axisOrEdge: 'Axis' | 'Edge' = 'Axis'
  let axis: string | undefined
  let edge: Selections | undefined

  const axisArg = operation.labeledArgs?.axis
  const edgeRefArg =
    'edgeRef' in operation.labeledArgs
      ? operation.labeledArgs.edgeRef
      : undefined
  const axisIsEdgeRefPayload =
    axisArg?.value?.type === 'Object' && axisArg.value.value.sideFaces
  const edgeRefPayload = axisIsEdgeRefPayload ? axisArg : edgeRefArg
  if (edgeRefPayload) {
    const { retrieveEdgeSelectionFromOpValue } = await import(
      '@src/lang/modifyAst/edges'
    )
    const edgeSelection = retrieveEdgeSelectionFromOpValue(
      edgeRefPayload.value,
      artifactGraph
    )
    axisOrEdge = 'Edge'
    edge = isErr(edgeSelection)
      ? emptySelections()
      : { graphSelections: [edgeSelection], otherSelections: [] }
  } else if (axisArg) {
    const axisEdgeSelection = retrieveAxisOrEdgeSelectionsFromOpArg(
      axisArg,
      artifactGraph
    )
    if (isErr(axisEdgeSelection)) {
      if (isExplicitAxisArgument(axisArg)) {
        return { reason: 'Invalid direction-vector axis argument' }
      }
      axisOrEdge = 'Edge'
      edge = emptySelections()
    } else {
      axisOrEdge = axisEdgeSelection.axisOrEdge
      axis = axisEdgeSelection.axis
      edge = axisEdgeSelection.edge
    }
  }

  // angle kcl arg
  // Default to '360' if not present
  const angle = await stringToKclExpression(
    'angle' in operation.labeledArgs && operation.labeledArgs.angle
      ? code.slice(...operation.labeledArgs.angle.sourceRange.map(boundToUtf16))
      : '360deg',
    rustContext
  )
  if (err(angle) || 'errors' in angle) {
    const reason = 'Error in angle argument retrieval'
    return { reason }
  }

  const toleranceResult = await extractOptionalKclArgument(
    code,
    operation,
    'tolerance',
    rustContext
  )
  if (toleranceResult && 'error' in toleranceResult) {
    return { reason: toleranceResult.error }
  }
  const tolerance = toleranceResult

  // symmetric argument from a string to boolean
  let symmetric: boolean | undefined
  if ('symmetric' in operation.labeledArgs && operation.labeledArgs.symmetric) {
    symmetric =
      code.slice(
        ...operation.labeledArgs.symmetric.sourceRange.map(boundToUtf16)
      ) === 'true'
  }

  // bidirectionalLength argument from a string to a KCL expression
  let bidirectionalAngle: KclCommandValue | undefined
  if (
    'bidirectionalAngle' in operation.labeledArgs &&
    operation.labeledArgs.bidirectionalAngle
  ) {
    const result = await stringToKclExpression(
      code.slice(
        ...operation.labeledArgs.bidirectionalAngle.sourceRange.map(
          boundToUtf16
        )
      ),
      rustContext
    )
    if (err(result) || 'errors' in result) {
      const reason = "Couldn't retrieve bidirectionalAngle argument"
      return { reason }
    }

    bidirectionalAngle = result
  }

  // tagStart and tagEng arguments
  let tagStart: string | undefined
  let tagEnd: string | undefined
  if ('tagStart' in operation.labeledArgs && operation.labeledArgs.tagStart) {
    tagStart = retrieveTagDeclaratorFromOpArg(
      operation.labeledArgs.tagStart,
      code
    )
  }
  if ('tagEnd' in operation.labeledArgs && operation.labeledArgs.tagEnd) {
    tagEnd = retrieveTagDeclaratorFromOpArg(operation.labeledArgs.tagEnd, code)
  }

  // bodyType argument from a string
  let bodyType: KclPreludeBodyType | undefined
  if ('bodyType' in operation.labeledArgs && operation.labeledArgs.bodyType) {
    const res = retrieveBodyTypeFromOpArg(operation.labeledArgs.bodyType, code)
    if (err(res)) return { reason: res.message }
    bodyType = res
  }

  // 3. Assemble the default argument values for the command,
  // with `nodeToEdit` set, which will let the actor know
  // to edit the node that corresponds to the StdLibCall.
  const argDefaultValues: ModelingCommandSchema['Revolve'] = {
    sketches,
    axisOrEdge,
    axis,
    edge,
    angle,
    tolerance,
    symmetric,
    bidirectionalAngle,
    tagStart,
    tagEnd,
    bodyType,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }
  return {
    ...baseCommand,
    argDefaultValues,
  }
}

/**
 * Gather up the argument values for the Pattern Circular 3D command
 * to be used in the command bar edit flow.
 */
const prepareToEditPatternCircular3d: PrepareToEditCallback = async ({
  operation,
  rustContext,
  artifactGraph,
  code,
}) => {
  const baseCommand = {
    name: 'Pattern Circular 3D',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  /** Version of `toUtf16` bound to our code, for mapping source range values. */
  const boundToUtf16 = (n: number) => toUtf16(n, code)

  const solids = retrieveUnlabeledSelectionsForEdit(operation, artifactGraph)

  // 2. Convert the instances argument from a string to a KCL expression
  const instancesArg = operation.labeledArgs?.['instances']
  if (!instancesArg || !instancesArg.sourceRange) {
    return { reason: 'Missing or invalid instances argument' }
  }

  const instances = await stringToKclExpression(
    code.slice(...instancesArg.sourceRange.map(boundToUtf16)),
    rustContext
  )
  if (err(instances) || 'errors' in instances) {
    return { reason: "Couldn't retrieve instances argument" }
  }

  // 3. Convert the axis argument from a string to a string value
  // Axis is configured as 'options' inputType, so it should be a string, not a KCL expression
  const axisResult = extractRequiredStringArgument(code, operation, 'axis')
  if (typeof axisResult !== 'string') {
    return { reason: axisResult.error }
  }
  const axisString = axisResult

  // 4. Convert the center argument from a string to a KCL expression
  const centerArg = operation.labeledArgs?.['center']
  if (centerArg && !centerArg.sourceRange) {
    return { reason: 'Missing or invalid center argument' }
  }

  const center = await stringToKclExpression(
    centerArg
      ? code.slice(...centerArg.sourceRange.map(boundToUtf16))
      : KCL_DEFAULT_ORIGIN,
    rustContext,
    { allowArrays: true }
  )
  if (err(center) || 'errors' in center) {
    return { reason: "Couldn't retrieve center argument" }
  }

  // 5. Convert optional arguments
  let arcDegrees: KclCommandValue | undefined
  if (
    'arcDegrees' in operation.labeledArgs &&
    operation.labeledArgs.arcDegrees
  ) {
    const result = await stringToKclExpression(
      code.slice(
        ...operation.labeledArgs.arcDegrees.sourceRange.map(boundToUtf16)
      ),
      rustContext
    )
    if (err(result) || 'errors' in result) {
      return { reason: "Couldn't retrieve arcDegrees argument" }
    }
    arcDegrees = result
  }

  const rotateDuplicates = extractBooleanArgument(operation, 'rotateDuplicates')
  const useOriginal = extractBooleanArgument(operation, 'useOriginal')

  // 6. Assemble the default argument values for the command,
  // with `nodeToEdit` set, which will let the actor know
  // to edit the node that corresponds to the StdLibCall.
  const argDefaultValues: ModelingCommandSchema['Pattern Circular 3D'] = {
    solids,
    instances,
    axis: axisString,
    center,
    arcDegrees,
    rotateDuplicates,
    useOriginal,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }
  return {
    ...baseCommand,
    argDefaultValues,
  }
}

/**
 * Gather up the argument values for the Pattern Linear 3D command
 * to be used in the command bar edit flow.
 */
const prepareToEditPatternLinear3d: PrepareToEditCallback = async ({
  ast,
  operation,
  rustContext,
  code,
  artifactGraph,
}) => {
  if (
    !ast ||
    operation.type !== 'StdLibCall' ||
    !isTopLevelModule(operation.sourceRange)
  ) {
    return { reason: 'Missing linear pattern in the current file' }
  }

  // A cached operation can predate formatting. Its path still identifies the
  // call, but each argument can move independently within it.
  const nodeToEdit = pathToNodeFromRustNodePath(operation.nodePath)
  const call = getNodeFromPath<CallExpressionKw>(
    ast,
    nodeToEdit,
    await rustContext.wasmInstancePromise
  )
  if (
    isErr(call) ||
    call.node.type !== 'CallExpressionKw' ||
    call.node.callee.name.name !== operation.name
  ) {
    return { reason: 'Could not find the linear pattern to edit' }
  }

  const argumentText = (label: string) => {
    const arg = findKwArg(label, call.node)
    if (!arg) {
      return undefined
    }
    return code.slice(toUtf16(arg.start, code), toUtf16(arg.end, code))
  }
  const instancesText = argumentText('instances')
  const distanceText = argumentText('distance')
  const axis = argumentText('axis')
  if (!instancesText || !distanceText || !axis) {
    return { reason: 'Missing required linear pattern argument' }
  }

  const instances = await stringToKclExpression(instancesText, rustContext)
  if (err(instances) || 'errors' in instances) {
    return { reason: "Couldn't retrieve instances argument" }
  }
  const distance = await stringToKclExpression(distanceText, rustContext)
  if (err(distance) || 'errors' in distance) {
    return { reason: "Couldn't retrieve distance argument" }
  }

  const useOriginal = extractBooleanArgument(operation, 'useOriginal')
  const argDefaultValues: ModelingCommandSchema['Pattern Linear 3D'] = {
    solids: retrieveUnlabeledSelectionsForEdit(operation, artifactGraph),
    instances,
    distance,
    axis,
    useOriginal,
    useOriginalOnOpen: useOriginal,
    nodeToEdit,
  }
  return {
    name: 'Pattern Linear 3D',
    groupId: 'modeling',
    argDefaultValues,
  }
}

/**
 * Prepares GDT Flatness annotations for editing.
 *
 * Supports following types of face selections through direct tagging:
 * - Segment faces: Tagged directly on sketch segments (e.g., from line(), arc())
 * - Cap faces: Tagged directly on sweep expressions using tagEnd/tagStart
 * GDT uses explicit tagging for predictable face references.
 */
const prepareToEditGdtFlatness: PrepareToEditCallback = async ({
  operation,
  rustContext,
  artifactGraph,
  code,
}) => {
  const baseCommand = {
    name: 'GDT Flatness',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  const facesArg = operation.labeledArgs?.['faces']
  const faces = retrieveFaceAndEdgeSelectionsForEdit(artifactGraph, facesArg)

  const tolerance = await extractKclArgument(
    code,
    operation,
    'tolerance',
    rustContext
  )
  if ('error' in tolerance) {
    return { reason: tolerance.error }
  }
  const optionalArgs = await Promise.all([
    extractKclArgument(code, operation, 'precision', rustContext),
    extractKclArgument(code, operation, 'framePosition', rustContext, true),
    extractKclArgument(code, operation, 'leaderScale', rustContext),
    extractKclArgument(code, operation, 'fontSize', rustContext),
  ])

  const [precision, framePosition, leaderScale, fontSize] = optionalArgs.map(
    (arg) => ('error' in arg ? undefined : arg)
  )

  const framePlane = extractStringArgument(code, operation, 'framePlane')

  const argDefaultValues: ModelingCommandSchema['GDT Flatness'] = {
    faces,
    tolerance,
    precision,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }

  return {
    ...baseCommand,
    argDefaultValues,
  }
}

const prepareToEditGdtStraightness: PrepareToEditCallback = async ({
  operation,
  rustContext,
  artifactGraph,
  code,
}) => {
  const baseCommand = {
    name: 'GDT Straightness',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  const objects = retrieveFaceAndEdgeSelectionsForEdit(
    artifactGraph,
    operation.labeledArgs?.faces,
    operation.labeledArgs?.edges
  )

  const tolerance = await extractKclArgument(
    code,
    operation,
    'tolerance',
    rustContext
  )
  if ('error' in tolerance) {
    return { reason: tolerance.error }
  }

  const optionalArgs = await Promise.all([
    extractKclArgument(code, operation, 'precision', rustContext),
    extractKclArgument(code, operation, 'framePosition', rustContext, true),
    extractKclArgument(code, operation, 'leaderScale', rustContext),
    extractKclArgument(code, operation, 'fontSize', rustContext),
  ])

  const [precision, framePosition, leaderScale, fontSize] = optionalArgs.map(
    (arg) => ('error' in arg ? undefined : arg)
  )

  const framePlane = extractStringArgument(code, operation, 'framePlane')

  const argDefaultValues: ModelingCommandSchema['GDT Straightness'] = {
    objects,
    tolerance,
    precision,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }

  return {
    ...baseCommand,
    argDefaultValues,
  }
}

const prepareToEditGdtCircularity: PrepareToEditCallback = async ({
  operation,
  rustContext,
  artifactGraph,
  code,
}) => {
  const baseCommand = {
    name: 'GDT Circularity',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  const objects = retrieveFaceAndEdgeSelectionsForEdit(
    artifactGraph,
    operation.labeledArgs?.faces,
    operation.labeledArgs?.edges
  )

  const tolerance = await extractKclArgument(
    code,
    operation,
    'tolerance',
    rustContext
  )
  if ('error' in tolerance) {
    return { reason: tolerance.error }
  }

  const optionalArgs = await Promise.all([
    extractKclArgument(code, operation, 'precision', rustContext),
    extractKclArgument(code, operation, 'framePosition', rustContext, true),
    extractKclArgument(code, operation, 'leaderScale', rustContext),
    extractKclArgument(code, operation, 'fontSize', rustContext),
  ])

  const [precision, framePosition, leaderScale, fontSize] = optionalArgs.map(
    (arg) => ('error' in arg ? undefined : arg)
  )

  const framePlane = extractStringArgument(code, operation, 'framePlane')

  const argDefaultValues: ModelingCommandSchema['GDT Circularity'] = {
    objects,
    tolerance,
    precision,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }

  return {
    ...baseCommand,
    argDefaultValues,
  }
}

const prepareToEditGdtCylindricity: PrepareToEditCallback = async ({
  operation,
  rustContext,
  artifactGraph,
  code,
}) => {
  const baseCommand = {
    name: 'GDT Cylindricity',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  const objects = retrieveFaceAndEdgeSelectionsForEdit(
    artifactGraph,
    operation.labeledArgs?.faces,
    operation.labeledArgs?.edges
  )

  const tolerance = await extractKclArgument(
    code,
    operation,
    'tolerance',
    rustContext
  )
  if ('error' in tolerance) {
    return { reason: tolerance.error }
  }

  const optionalArgs = await Promise.all([
    extractKclArgument(code, operation, 'precision', rustContext),
    extractKclArgument(code, operation, 'framePosition', rustContext, true),
    extractKclArgument(code, operation, 'leaderScale', rustContext),
    extractKclArgument(code, operation, 'fontSize', rustContext),
  ])

  const [precision, framePosition, leaderScale, fontSize] = optionalArgs.map(
    (arg) => ('error' in arg ? undefined : arg)
  )

  const framePlane = extractStringArgument(code, operation, 'framePlane')

  const argDefaultValues: ModelingCommandSchema['GDT Cylindricity'] = {
    objects,
    tolerance,
    precision,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }

  return {
    ...baseCommand,
    argDefaultValues,
  }
}

const gdtTextLiteral = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')$/s
const gdtTextExpressionError = {
  reason: 'This GD&T text is an expression. Edit it in the code editor.',
}

const prepareToEditGdtDatum: PrepareToEditCallback = async ({
  operation,
  rustContext,
  artifactGraph,
  code,
}) => {
  const baseCommand = {
    name: 'GDT Datum',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  const faceArg = operation.labeledArgs?.['face']
  const faces = retrieveFaceAndEdgeSelectionsForEdit(artifactGraph, faceArg)

  const nameRaw = extractStringArgument(code, operation, 'name')
  if (nameRaw && !gdtTextLiteral.test(nameRaw)) return gdtTextExpressionError
  const name = stripQuotes(nameRaw)

  // Extract optional parameters
  const optionalArgs = await Promise.all([
    extractKclArgument(code, operation, 'framePosition', rustContext, true),
    extractKclArgument(code, operation, 'leaderScale', rustContext),
    extractKclArgument(code, operation, 'fontSize', rustContext),
  ])

  const [framePosition, leaderScale, fontSize] = optionalArgs.map((arg) =>
    'error' in arg ? undefined : arg
  )

  const framePlane = extractStringArgument(code, operation, 'framePlane')

  const argDefaultValues: ModelingCommandSchema['GDT Datum'] = {
    faces,
    name,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }

  return {
    ...baseCommand,
    argDefaultValues,
  }
}

const prepareToEditGdtPosition: PrepareToEditCallback = async ({
  operation,
  rustContext,
  artifactGraph,
  code,
}) => {
  const baseCommand = {
    name: 'GDT Position',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  const objects = retrieveFaceAndEdgeSelectionsForEdit(
    artifactGraph,
    operation.labeledArgs?.faces,
    operation.labeledArgs?.edges
  )

  const tolerance = await extractKclArgument(
    code,
    operation,
    'tolerance',
    rustContext
  )
  if ('error' in tolerance) {
    return { reason: tolerance.error }
  }

  const optionalArgs = await Promise.all([
    extractKclArgument(code, operation, 'precision', rustContext),
    extractKclArgument(code, operation, 'framePosition', rustContext, true),
    extractKclArgument(code, operation, 'leaderScale', rustContext),
    extractKclArgument(code, operation, 'fontSize', rustContext),
  ])

  const [precision, framePosition, leaderScale, fontSize] = optionalArgs.map(
    (arg) => ('error' in arg ? undefined : arg)
  )

  const framePlane = extractStringArgument(code, operation, 'framePlane')
  const datums = await extractOptionalKclArrayArgument(
    code,
    operation,
    'datums',
    rustContext
  )
  if (datums && 'error' in datums) {
    return { reason: datums.error }
  }

  const argDefaultValues: ModelingCommandSchema['GDT Position'] = {
    objects,
    datums,
    tolerance,
    precision,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }

  return {
    ...baseCommand,
    argDefaultValues,
  }
}

const prepareToEditGdtProfile: PrepareToEditCallback = async ({
  operation,
  rustContext,
  artifactGraph,
  code,
}) => {
  const baseCommand = {
    name: 'GDT Profile',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  const edgesArg = operation.labeledArgs?.['edges']
  const facesArg = operation.labeledArgs?.['faces']
  const objects = retrieveFaceAndEdgeSelectionsForEdit(
    artifactGraph,
    facesArg,
    edgesArg
  )

  const tolerance = await extractKclArgument(
    code,
    operation,
    'tolerance',
    rustContext
  )
  if ('error' in tolerance) {
    return { reason: tolerance.error }
  }

  const optionalArgs = await Promise.all([
    extractKclArgument(code, operation, 'precision', rustContext),
    extractKclArgument(code, operation, 'framePosition', rustContext, true),
    extractKclArgument(code, operation, 'leaderScale', rustContext),
    extractKclArgument(code, operation, 'fontSize', rustContext),
  ])

  const [precision, framePosition, leaderScale, fontSize] = optionalArgs.map(
    (arg) => ('error' in arg ? undefined : arg)
  )

  const framePlane = extractStringArgument(code, operation, 'framePlane')
  const datums = await extractOptionalKclArrayArgument(
    code,
    operation,
    'datums',
    rustContext
  )
  if (datums && 'error' in datums) {
    return { reason: datums.error }
  }

  const argDefaultValues: ModelingCommandSchema['GDT Profile'] = {
    objects,
    datums,
    tolerance,
    precision,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
    profileFunction:
      operation.name === 'gdt::profileLine'
        ? 'profileLine'
        : operation.name === 'gdt::profileSurface'
          ? 'profileSurface'
          : 'profile',
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }

  return {
    ...baseCommand,
    argDefaultValues,
  }
}

const prepareToEditGdtDistance: PrepareToEditCallback = async ({
  operation,
  rustContext,
  artifactGraph,
  code,
}) => {
  const baseCommand = {
    name: 'GDT Distance',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  const graphSelections: Selections['graphSelections'] = []
  const fromArg = operation.labeledArgs?.['from']
  const toArg = operation.labeledArgs?.['to']
  if (fromArg?.sourceRange) {
    graphSelections.push(
      ...extractDistanceTargetSelections(artifactGraph, fromArg)
    )
  }
  if (toArg?.sourceRange) {
    graphSelections.push(
      ...extractDistanceTargetSelections(artifactGraph, toArg)
    )
  }

  const edgesArg = operation.labeledArgs?.['edges']
  if (edgesArg?.sourceRange) {
    graphSelections.push(
      ...retrieveFaceAndEdgeSelectionsForEdit(
        artifactGraph,
        undefined,
        edgesArg
      ).graphSelections
    )
  }

  const objects = { graphSelections, otherSelections: [] }

  const tolerance = operation.labeledArgs?.tolerance
    ? await extractKclArgument(code, operation, 'tolerance', rustContext)
    : undefined
  if (tolerance && 'error' in tolerance) {
    return { reason: tolerance.error }
  }

  const optionalArgs = await Promise.all([
    extractKclArgument(code, operation, 'precision', rustContext),
    extractKclArgument(code, operation, 'framePosition', rustContext, true),
    extractKclArgument(code, operation, 'leaderScale', rustContext),
    extractKclArgument(code, operation, 'fontSize', rustContext),
  ])

  const [precision, framePosition, leaderScale, fontSize] = optionalArgs.map(
    (arg) => ('error' in arg ? undefined : arg)
  )

  const framePlane = extractStringArgument(code, operation, 'framePlane')

  const argDefaultValues: ModelingCommandSchema['GDT Distance'] = {
    objects,
    tolerance,
    precision,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }

  return {
    ...baseCommand,
    argDefaultValues,
  }
}

const prepareToEditGdtPerpendicularity: PrepareToEditCallback = async ({
  operation,
  rustContext,
  artifactGraph,
  code,
}) => {
  const baseCommand = {
    name: 'GDT Perpendicularity',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  const objects = retrieveFaceAndEdgeSelectionsForEdit(
    artifactGraph,
    operation.labeledArgs?.faces,
    operation.labeledArgs?.edges
  )

  const tolerance = await extractKclArgument(
    code,
    operation,
    'tolerance',
    rustContext
  )
  if ('error' in tolerance) {
    return { reason: tolerance.error }
  }

  const optionalArgs = await Promise.all([
    extractKclArgument(code, operation, 'precision', rustContext),
    extractKclArgument(code, operation, 'framePosition', rustContext, true),
    extractKclArgument(code, operation, 'leaderScale', rustContext),
    extractKclArgument(code, operation, 'fontSize', rustContext),
  ])

  const [precision, framePosition, leaderScale, fontSize] = optionalArgs.map(
    (arg) => ('error' in arg ? undefined : arg)
  )

  const framePlane = extractStringArgument(code, operation, 'framePlane')
  const datums = await extractOptionalKclArrayArgument(
    code,
    operation,
    'datums',
    rustContext
  )
  if (datums && 'error' in datums) {
    return { reason: datums.error }
  }

  const argDefaultValues: ModelingCommandSchema['GDT Perpendicularity'] = {
    objects,
    datums,
    tolerance,
    precision,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }

  return {
    ...baseCommand,
    argDefaultValues,
  }
}

const prepareToEditGdtAngularity: PrepareToEditCallback = async ({
  operation,
  rustContext,
  artifactGraph,
  code,
}) => {
  const baseCommand = {
    name: 'GDT Angularity',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  const objects = retrieveFaceAndEdgeSelectionsForEdit(
    artifactGraph,
    operation.labeledArgs?.faces,
    operation.labeledArgs?.edges
  )

  const tolerance = await extractKclArgument(
    code,
    operation,
    'tolerance',
    rustContext
  )
  if ('error' in tolerance) {
    return { reason: tolerance.error }
  }

  const optionalArgs = await Promise.all([
    extractKclArgument(code, operation, 'precision', rustContext),
    extractKclArgument(code, operation, 'framePosition', rustContext, true),
    extractKclArgument(code, operation, 'leaderScale', rustContext),
    extractKclArgument(code, operation, 'fontSize', rustContext),
  ])

  const [precision, framePosition, leaderScale, fontSize] = optionalArgs.map(
    (arg) => ('error' in arg ? undefined : arg)
  )

  const framePlane = extractStringArgument(code, operation, 'framePlane')
  const datums = await extractOptionalKclArrayArgument(
    code,
    operation,
    'datums',
    rustContext
  )
  if (datums && 'error' in datums) {
    return { reason: datums.error }
  }

  const argDefaultValues: ModelingCommandSchema['GDT Angularity'] = {
    objects,
    datums,
    tolerance,
    precision,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }

  return {
    ...baseCommand,
    argDefaultValues,
  }
}

const prepareToEditGdtConcentricity: PrepareToEditCallback = async ({
  operation,
  rustContext,
  artifactGraph,
  code,
}) => {
  const baseCommand = {
    name: 'GDT Concentricity',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  const objects = retrieveFaceAndEdgeSelectionsForEdit(
    artifactGraph,
    operation.labeledArgs?.faces,
    operation.labeledArgs?.edges
  )

  const datums = await extractKclArgument(
    code,
    operation,
    'datums',
    rustContext,
    true,
    true
  )
  if ('error' in datums) {
    return { reason: datums.error }
  }

  const tolerance = await extractKclArgument(
    code,
    operation,
    'tolerance',
    rustContext
  )
  if ('error' in tolerance) {
    return { reason: tolerance.error }
  }

  const optionalArgs = await Promise.all([
    extractKclArgument(code, operation, 'precision', rustContext),
    extractKclArgument(code, operation, 'framePosition', rustContext, true),
    extractKclArgument(code, operation, 'leaderScale', rustContext),
    extractKclArgument(code, operation, 'fontSize', rustContext),
  ])

  const [precision, framePosition, leaderScale, fontSize] = optionalArgs.map(
    (arg) => ('error' in arg ? undefined : arg)
  )

  const framePlane = extractStringArgument(code, operation, 'framePlane')

  const argDefaultValues: ModelingCommandSchema['GDT Concentricity'] = {
    objects,
    datums,
    tolerance,
    precision,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }

  return {
    ...baseCommand,
    argDefaultValues,
  }
}

const prepareToEditGdtSymmetry: PrepareToEditCallback = async ({
  operation,
  rustContext,
  artifactGraph,
  code,
}) => {
  const baseCommand = {
    name: 'GDT Symmetry',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  const objects = retrieveFaceAndEdgeSelectionsForEdit(
    artifactGraph,
    operation.labeledArgs?.faces,
    operation.labeledArgs?.edges
  )

  const datums = await extractKclArgument(
    code,
    operation,
    'datums',
    rustContext,
    true,
    true
  )
  if ('error' in datums) {
    return { reason: datums.error }
  }

  const tolerance = await extractKclArgument(
    code,
    operation,
    'tolerance',
    rustContext
  )
  if ('error' in tolerance) {
    return { reason: tolerance.error }
  }

  const optionalArgs = await Promise.all([
    extractKclArgument(code, operation, 'precision', rustContext),
    extractKclArgument(code, operation, 'framePosition', rustContext, true),
    extractKclArgument(code, operation, 'leaderScale', rustContext),
    extractKclArgument(code, operation, 'fontSize', rustContext),
  ])

  const [precision, framePosition, leaderScale, fontSize] = optionalArgs.map(
    (arg) => ('error' in arg ? undefined : arg)
  )

  const framePlane = extractStringArgument(code, operation, 'framePlane')

  const argDefaultValues: ModelingCommandSchema['GDT Symmetry'] = {
    objects,
    datums,
    tolerance,
    precision,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }

  return {
    ...baseCommand,
    argDefaultValues,
  }
}

const prepareToEditGdtRunout: PrepareToEditCallback = async ({
  operation,
  rustContext,
  artifactGraph,
  code,
}) => {
  const baseCommand = {
    name: 'GDT Runout',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  const objects = retrieveFaceAndEdgeSelectionsForEdit(
    artifactGraph,
    operation.labeledArgs?.faces,
    operation.labeledArgs?.edges
  )

  const datums = await extractKclArgument(
    code,
    operation,
    'datums',
    rustContext,
    true,
    true
  )
  if ('error' in datums) {
    return { reason: datums.error }
  }

  const tolerance = await extractKclArgument(
    code,
    operation,
    'tolerance',
    rustContext
  )
  if ('error' in tolerance) {
    return { reason: tolerance.error }
  }

  const optionalArgs = await Promise.all([
    extractKclArgument(code, operation, 'precision', rustContext),
    extractKclArgument(code, operation, 'framePosition', rustContext, true),
    extractKclArgument(code, operation, 'leaderScale', rustContext),
    extractKclArgument(code, operation, 'fontSize', rustContext),
  ])

  const [precision, framePosition, leaderScale, fontSize] = optionalArgs.map(
    (arg) => ('error' in arg ? undefined : arg)
  )

  const framePlane = extractStringArgument(code, operation, 'framePlane')

  const argDefaultValues: ModelingCommandSchema['GDT Runout'] = {
    objects,
    datums,
    tolerance,
    precision,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }

  return {
    ...baseCommand,
    argDefaultValues,
  }
}

const prepareToEditGdtParallelism: PrepareToEditCallback = async ({
  operation,
  rustContext,
  artifactGraph,
  code,
}) => {
  const baseCommand = {
    name: 'GDT Parallelism',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  const objects = retrieveFaceAndEdgeSelectionsForEdit(
    artifactGraph,
    operation.labeledArgs?.faces,
    operation.labeledArgs?.edges
  )

  const tolerance = await extractKclArgument(
    code,
    operation,
    'tolerance',
    rustContext
  )
  if ('error' in tolerance) {
    return { reason: tolerance.error }
  }

  const optionalArgs = await Promise.all([
    extractKclArgument(code, operation, 'precision', rustContext),
    extractKclArgument(code, operation, 'framePosition', rustContext, true),
    extractKclArgument(code, operation, 'leaderScale', rustContext),
    extractKclArgument(code, operation, 'fontSize', rustContext),
  ])

  const [precision, framePosition, leaderScale, fontSize] = optionalArgs.map(
    (arg) => ('error' in arg ? undefined : arg)
  )

  const framePlane = extractStringArgument(code, operation, 'framePlane')
  const datums = await extractOptionalKclArrayArgument(
    code,
    operation,
    'datums',
    rustContext
  )
  if (datums && 'error' in datums) {
    return { reason: datums.error }
  }

  const argDefaultValues: ModelingCommandSchema['GDT Parallelism'] = {
    objects,
    datums,
    tolerance,
    precision,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }

  return {
    ...baseCommand,
    argDefaultValues,
  }
}

const prepareToEditGdtAnnotation: PrepareToEditCallback = async ({
  operation,
  rustContext,
  artifactGraph,
  code,
}) => {
  const baseCommand = {
    name: 'GDT Annotation',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  const objects = retrieveFaceAndEdgeSelectionsForEdit(
    artifactGraph,
    operation.labeledArgs?.faces,
    operation.labeledArgs?.edges
  )

  const annotationRaw = extractStringArgument(code, operation, 'annotation')
  if (!annotationRaw) {
    return { reason: 'Missing or invalid annotation argument' }
  }
  if (!gdtTextLiteral.test(annotationRaw)) return gdtTextExpressionError
  const annotation = stripQuotes(annotationRaw)

  const optionalArgs = await Promise.all([
    extractKclArgument(code, operation, 'framePosition', rustContext, true),
    extractKclArgument(code, operation, 'leaderScale', rustContext),
    extractKclArgument(code, operation, 'fontSize', rustContext),
  ])

  const [framePosition, leaderScale, fontSize] = optionalArgs.map((arg) =>
    'error' in arg ? undefined : arg
  )

  const framePlane = extractStringArgument(code, operation, 'framePlane')

  const argDefaultValues: ModelingCommandSchema['GDT Annotation'] = {
    objects,
    annotation,
    framePosition,
    framePlane,
    leaderScale,
    fontSize,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }

  return {
    ...baseCommand,
    argDefaultValues,
  }
}

const prepareToEditGdtNote: PrepareToEditCallback = async ({
  operation,
  rustContext,
  code,
}) => {
  const baseCommand = {
    name: 'GDT Note',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  const noteRaw = extractStringArgument(code, operation, 'note')
  if (!noteRaw) {
    return { reason: 'Missing or invalid note argument' }
  }
  if (!gdtTextLiteral.test(noteRaw)) return gdtTextExpressionError
  const note = stripQuotes(noteRaw)

  const optionalArgs = await Promise.all([
    extractKclArgument(code, operation, 'framePosition', rustContext, true),
    extractKclArgument(code, operation, 'fontSize', rustContext),
  ])
  const [framePosition, fontSize] = optionalArgs.map((arg) =>
    'error' in arg ? undefined : arg
  )

  const framePlane = extractStringArgument(code, operation, 'framePlane')

  const argDefaultValues: ModelingCommandSchema['GDT Note'] = {
    note,
    framePosition,
    framePlane,
    fontSize,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }

  return {
    ...baseCommand,
    argDefaultValues,
  }
}

const prepareToEditSplit: PrepareToEditCallback = async ({
  operation,
  artifactGraph,
  code,
}) => {
  const baseCommand = {
    name: 'Boolean Split',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return { reason: 'Wrong operation type' }
  }

  const targets = retrieveUnlabeledSelectionsForEdit(operation, artifactGraph)

  let tools: Selections | undefined
  const toolsArg = operation.labeledArgs?.tools
  if (toolsArg) {
    tools = selectionResultOrEmpty(
      retrieveSelectionsFromOpArg(toolsArg, artifactGraph)
    )
  }

  let merge: boolean | undefined
  const mergeArg = operation.labeledArgs?.merge
  if (mergeArg) {
    const mergeValue = code.slice(
      ...mergeArg.sourceRange.map((r) => toUtf16(r, code))
    )
    if (mergeValue !== 'true' && mergeValue !== 'false') {
      return { reason: "Couldn't retrieve merge argument" }
    }
    merge = mergeValue === 'true'
  }

  let keepTools: boolean | undefined
  const keepToolsArg = operation.labeledArgs?.keepTools
  if (keepToolsArg) {
    const keepToolsValue = code.slice(
      ...keepToolsArg.sourceRange.map((r) => toUtf16(r, code))
    )
    if (keepToolsValue !== 'true' && keepToolsValue !== 'false') {
      return { reason: "Couldn't retrieve keepTools argument" }
    }
    keepTools = keepToolsValue === 'true'
  }

  const argDefaultValues: ModelingCommandSchema['Boolean Split'] = {
    targets,
    tools,
    merge,
    keepTools,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }
  return {
    ...baseCommand,
    argDefaultValues,
  }
}

/**
 * A map of standard library calls to their corresponding information
 * for use in the feature tree UI.
 */
export const stdLibMap: Record<string, StdLibCallInfo> = {
  appearance: {
    label: 'Appearance',
    icon: 'text',
    prepareToEdit: prepareToEditAppearance,
  },
  blend: {
    label: 'Blend',
    icon: 'blend',
  },
  chamfer: {
    label: 'Chamfer',
    icon: 'chamfer3d',
    prepareToEdit: prepareToEditChamfer,
  },
  conic: {
    label: 'Conic',
    icon: 'conic',
  },
  ellipse: {
    label: 'Ellipse',
    icon: 'ellipse',
  },
  elliptic: {
    label: 'Elliptic',
    icon: 'elliptic',
  },
  extrude: {
    label: 'Extrude',
    icon: 'extrude',
    prepareToEdit: prepareToEditExtrude,
    supportsAppearance: true,
    supportsTransform: true,
  },
  fillet: {
    label: 'Fillet',
    icon: 'fillet3d',
    prepareToEdit: prepareToEditFillet,
  },
  flipSurface: {
    label: 'Flip Surface',
    icon: 'flipSurface',
    supportsAppearance: true,
    supportsTransform: true,
  },
  'gdt::datum': {
    label: 'Datum',
    icon: 'gdtDatum',
    prepareToEdit: prepareToEditGdtDatum,
  },
  'gdt::flatness': {
    label: 'Flatness',
    icon: 'gdtFlatness',
    prepareToEdit: prepareToEditGdtFlatness,
  },
  'gdt::straightness': {
    label: 'Straightness',
    icon: 'gdtStraightness',
    prepareToEdit: prepareToEditGdtStraightness,
  },
  'gdt::circularity': {
    label: 'Circularity',
    icon: 'gdtCircularity',
    prepareToEdit: prepareToEditGdtCircularity,
  },
  'gdt::cylindricity': {
    label: 'Cylindricity',
    icon: 'gdtCylindricity',
    prepareToEdit: prepareToEditGdtCylindricity,
  },
  'gdt::position': {
    label: 'Position',
    icon: 'gdtPosition',
    prepareToEdit: prepareToEditGdtPosition,
  },
  'gdt::perpendicularity': {
    label: 'Perpendicularity',
    icon: 'perpendicular',
    prepareToEdit: prepareToEditGdtPerpendicularity,
  },
  'gdt::parallelism': {
    label: 'Parallelism',
    icon: 'parallel',
    prepareToEdit: prepareToEditGdtParallelism,
  },
  'gdt::annotation': {
    label: 'Annotation',
    icon: 'text',
    prepareToEdit: prepareToEditGdtAnnotation,
  },
  'gdt::note': {
    label: 'Note',
    icon: 'note',
    prepareToEdit: prepareToEditGdtNote,
  },
  'gdt::distance': {
    label: 'Distance',
    icon: 'dimension',
    prepareToEdit: prepareToEditGdtDistance,
  },
  'gdt::profile': {
    label: 'Profile',
    icon: 'gdtProfile',
    prepareToEdit: prepareToEditGdtProfile,
  },
  'gdt::profileLine': {
    label: 'Profile Line',
    icon: 'gdtProfile',
    prepareToEdit: prepareToEditGdtProfile,
  },
  'gdt::profileSurface': {
    label: 'Profile Surface',
    icon: 'gdtProfile',
    prepareToEdit: prepareToEditGdtProfile,
  },
  'gdt::angularity': {
    label: 'Angularity',
    icon: 'angle',
    prepareToEdit: prepareToEditGdtAngularity,
  },
  'gdt::concentricity': {
    label: 'Concentricity',
    icon: 'gdtConcentricity',
    prepareToEdit: prepareToEditGdtConcentricity,
  },
  'gdt::symmetry': {
    label: 'Symmetry',
    icon: 'gdtSymmetry',
    prepareToEdit: prepareToEditGdtSymmetry,
  },
  'gdt::runout': {
    label: 'Runout',
    icon: 'gdtRunout',
    prepareToEdit: prepareToEditGdtRunout,
  },
  'gear::helical': {
    label: 'Helical Gear',
    icon: 'gear',
    prepareToEdit: prepareToEditHelicalGear,
    supportsAppearance: true,
    supportsTransform: true,
  },
  'gear::herringbone': {
    label: 'Herringbone Gear',
    icon: 'gear',
    prepareToEdit: prepareToEditHerringboneGear,
    supportsAppearance: true,
    supportsTransform: true,
  },
  'gear::spur': {
    label: 'Spur Gear',
    icon: 'gear',
    prepareToEdit: prepareToEditSpurGear,
    supportsAppearance: true,
    supportsTransform: true,
  },
  'gear::ring': {
    label: 'Ring Gear',
    icon: 'gear',
    prepareToEdit: prepareToEditRingGear,
    supportsAppearance: true,
    supportsTransform: true,
  },
  helix: {
    label: 'Helix',
    icon: 'helix',
    prepareToEdit: prepareToEditHelix,
    supportsTranslate: true,
    supportsRotate: true,
    supportsScale: true,
  },
  subtract2d: {
    label: 'Subtract 2D',
    icon: 'hole',
  },
  hyperbolic: {
    label: 'Hyperbolic',
    icon: 'conic',
  },
  hollow: {
    label: 'Hollow',
    icon: 'hollow',
    supportsAppearance: true,
    supportsTransform: true,
  },
  import: {
    label: 'Import',
    icon: 'import',
    supportsAppearance: true,
    supportsTransform: true,
  },
  intersect: {
    label: 'Intersect',
    icon: 'booleanIntersect',
    supportsAppearance: true,
    supportsTransform: true,
  },
  loft: {
    label: 'Loft',
    icon: 'loft',
    prepareToEdit: prepareToEditLoft,
    supportsAppearance: true,
    supportsTransform: true,
  },
  offsetPlane: {
    label: 'Offset Plane',
    icon: 'plane',
    prepareToEdit: prepareToEditOffsetPlane,
  },
  parabolic: {
    label: 'Parabolic',
    icon: 'conic',
  },
  patternCircular2d: {
    label: 'Circular Pattern',
    icon: 'patternCircular2d',
  },
  patternCircular3d: {
    label: 'Circular Pattern',
    icon: 'patternCircular3d',
    prepareToEdit: prepareToEditPatternCircular3d,
    supportsAppearance: true,
    supportsTransform: true,
  },
  patternLinear2d: {
    label: 'Linear Pattern',
    icon: 'patternLinear2d',
  },
  patternLinear3d: {
    label: 'Linear Pattern',
    icon: 'patternLinear3d',
    prepareToEdit: prepareToEditPatternLinear3d,
    supportsAppearance: true,
    supportsTransform: true,
  },
  mirror2d: {
    label: 'Mirror 2D',
    icon: 'mirror',
  },
  mirror3d: {
    label: 'Mirror',
    icon: 'mirror3d',
  },
  region: {
    label: 'Region',
    // TODO: add a region icon
    icon: 'oneDot',
    // TODO: add a prepareToEdit function
    // prepareToEdit: prepareToEditRegion,
  },
  revolve: {
    label: 'Revolve',
    icon: 'revolve',
    prepareToEdit: prepareToEditRevolve,
    supportsAppearance: true,
    supportsTransform: true,
  },
  rotate: {
    label: 'Rotate',
    icon: 'rotate',
    prepareToEdit: prepareToEditRotate,
    supportsTransform: true,
  },
  scale: {
    label: 'Scale',
    icon: 'scale',
    prepareToEdit: prepareToEditScale,
    supportsTransform: true,
  },
  shell: {
    label: 'Shell',
    icon: 'shell',
    prepareToEdit: prepareToEditShell,
    supportsAppearance: true,
    supportsTransform: true,
  },
  deleteFace: {
    label: 'Delete Face',
    icon: 'deleteFace',
    supportsAppearance: true,
    supportsTransform: true,
  },
  delete: {
    label: 'Delete',
    icon: 'trash',
  },
  angle: {
    label: 'Angle Constraint',
    icon: 'angle',
  },
  arc: {
    label: 'Arc',
    icon: 'arc',
  },
  circle: {
    label: 'Circle',
    icon: 'circle',
  },
  coincident: {
    label: 'Coincident Constraint',
    icon: 'coincident',
  },
  concentric: {
    label: 'Concentric Constraint',
    icon: 'concentric',
  },
  diameter: {
    label: 'Diameter Constraint',
    icon: 'dimension', // TODO: see if we need a different icon here?
  },
  distance: {
    label: 'Distance Constraint',
    icon: 'dimension', // TODO: see if we need a different icon here?
  },
  equalLength: {
    label: 'Equal Length Constraint',
    icon: 'equal',
  },
  fixed: {
    label: 'Fixed Constraint',
    icon: 'fix',
  },
  horizontal: {
    label: 'Horizontal Constraint',
    icon: 'horizontal',
  },
  horizontalDistance: {
    label: 'Horizontal Distance Constraint',
    icon: 'horizontalDimension',
  },
  verticalDistance: {
    label: 'Vertical Distance Constraint',
    icon: 'verticalDimension',
  },
  line: {
    label: 'Line',
    icon: 'line',
  },
  midpoint: {
    label: 'Midpoint Constraint',
    icon: 'midpoint',
  },
  normal: {
    label: 'Normal Constraint',
    icon: 'normal',
  },
  parallel: {
    label: 'Parallel Constraint',
    icon: 'parallel',
  },
  perpendicular: {
    label: 'Perpendicular Constraint',
    icon: 'perpendicular',
  },
  point: {
    label: 'Point',
    icon: 'oneDot',
  },
  radius: {
    label: 'Radius Constraint',
    icon: 'dimension', // TODO: see if we need a different icon here?
  },
  symmetric: {
    label: 'Symmetric Constraint',
    icon: 'symmetric',
  },
  tangent: {
    label: 'Tangent Constraint',
    icon: 'tangent',
  },
  vertical: {
    label: 'Vertical Constraint',
    icon: 'vertical',
  },
  'hole::hole': {
    label: 'Hole',
    icon: 'hole',
    prepareToEdit: prepareToEditHole,
    supportsAppearance: false,
    supportsTransform: true,
  },
  'hole::holes': {
    label: 'Holes',
    icon: 'hole',
  },
  joinSurfaces: {
    label: 'Join Surfaces',
    icon: 'joinSurfaces',
    supportsAppearance: true,
    supportsTransform: true,
  },
  split: {
    label: 'Split',
    icon: 'split',
    supportsAppearance: true,
    supportsTransform: true,
    prepareToEdit: prepareToEditSplit,
  },
  startSketchOn: {
    label: 'Sketch',
    icon: 'sketch',
    async prepareToEdit() {
      return { reason: LEGACY_SKETCH_MODE_REMOVED_MESSAGE }
    },
  },
  subtract: {
    label: 'Subtract',
    icon: 'booleanSubtract',
  },
  sweep: {
    label: 'Sweep',
    icon: 'sweep',
    prepareToEdit: prepareToEditSweep,
    supportsAppearance: true,
  },
  translate: {
    label: 'Translate',
    icon: 'move',
    prepareToEdit: prepareToEditTranslate,
    supportsTransform: true,
  },
  union: {
    label: 'Union',
    icon: 'booleanUnion',
  },
  clone: {
    label: 'Clone',
    icon: 'clone',
    prepareToEdit: prepareToEditClone,
    supportsAppearance: true,
    supportsTransform: true,
  },
  'view::named': {
    label: 'Named View',
    icon: 'namedView',
  },
}

/**
 * Returns the label of the operation
 */
export function getOperationLabel(op: Operation): string {
  switch (op.type) {
    case 'StdLibCall':
      return stdLibMap[op.name]?.label ?? op.name
    case 'VariableDeclaration':
      return 'Parameter'
    case 'GroupBegin':
      switch (op.group.type) {
        case 'FunctionCall':
          return op.group.name ?? 'anonymous'
        case 'SketchBlock':
          return 'Sketch'
      }
    case 'ModuleInstance':
      return op.name
    case 'GroupEnd':
      return 'Group end'
    default:
      return '' // unreachable
  }
}

export {
  filterOperations,
  groupNestedOperations,
  groupOperationTypeStreaks,
} from '@src/lib/operationGrouping'

/**
 * Return a more human-readable operation type label
 */
export function getOpTypeLabel(opType: Operation['type']): string {
  switch (opType) {
    case 'StdLibCall':
      return 'Operation'
    case 'VariableDeclaration':
      return 'Parameter'
    case 'ModuleInstance':
      return 'Module'
    case 'GroupBegin':
    case 'GroupEnd':
    default:
      return 'Function'
  }
}

/**
 * Returns the icon of the operation
 */
export function getOperationIcon(op: Operation): CustomIconName {
  switch (op.type) {
    case 'StdLibCall':
      return stdLibMap[op.name]?.icon ?? 'questionMark'
    case 'VariableDeclaration':
      return 'make-variable'
    case 'GroupBegin':
      if (op.group.type === 'FunctionCall') {
        return 'functionCall'
      }
      return 'sketch'
    case 'ModuleInstance':
      return 'import' // TODO: Use insert icon.
    case 'GroupEnd':
      return 'questionMark'
    default:
      return 'questionMark' // unreachable
  }
}

/**
 * Return a display-ready version of the calculate operation value
 */
export function getOperationCalculatedDisplay(op: OpKclValue): string {
  switch (op.type) {
    case 'Array':
      return op.value.map(getOperationCalculatedDisplay).join(', ')
    case 'Object':
      return JSON.stringify(op.value)
    case 'TagIdentifier':
      return op.value
    case 'TagDeclarator':
      return op.name
    case 'SketchVar':
      return isNonNullable(op.value) ? op.value.toPrecision(5) : ''
    case 'String':
      return op.value
    case 'Enum':
      // Shown by nominal identity, the way the user writes it and the way the
      // variables pane shows it. A variant's representation never appears here.
      return `${op.enum_name}::${op.variant}`
    case 'Bool':
      return String(op.value)
    case 'Number': {
      if (!isNonNullable(op.value)) return ''
      const value = op.value.toPrecision(5)
      const unit = op.ty?.type === 'Known' ? op.ty.value : undefined
      if (unit?.type === 'Length') return value + unit.value
      if (unit?.type === 'Angle') {
        return value + (unit.value === 'degrees' ? 'deg' : 'rad')
      }
      return value
    }
    case 'Helix':
    case 'Sketch':
    case 'Part':
    case 'PartInstance':
    case 'Solid':
    case 'Face':
    case 'Plane':
    case 'GdtAnnotation':
    case 'BoundedEdge':
    case 'Segment':
    case 'CameraView':
    case 'KclNone':
    case 'Uuid':
    case 'ImportedGeometry':
    case 'Block':
    case 'Function':
    case 'Module':
    case 'Type':
    default:
      return op.type
  }
}

/**
 * If the result of the operation is assigned to a variable, returns the
 * variable name.
 */
export function getOperationVariableName(
  op: Operation,
  program: Program,
  wasmInstance: ModuleType
): string | undefined {
  if (op.type === 'VariableDeclaration') {
    return op.name
  }

  if (
    op.type !== 'StdLibCall' &&
    !(op.type === 'GroupBegin' && op.group.type === 'SketchBlock') &&
    !(op.type === 'GroupBegin' && op.group.type === 'FunctionCall') &&
    op.type !== 'ModuleInstance'
  ) {
    return undefined
  }
  if (program.body.length === 0) {
    // No program body, no variable name
    return undefined
  }

  // Find the AST node.
  const pathToNode = pathToNodeFromRustNodePath(op.nodePath)

  // If this is a module instance, the variable name is the import alias.
  if (op.type === 'ModuleInstance') {
    const statement = getNodeFromPath<ImportStatement>(
      program,
      pathToNode,
      wasmInstance,
      'ImportStatement'
    )
    if (
      err(statement) ||
      statement.node.type !== 'ImportStatement' ||
      statement.node.selector.type !== 'None' ||
      !statement.node.selector.alias
    ) {
      return undefined
    }

    return statement.node.selector.alias.name
  }

  if (op.type === 'GroupBegin' && op.group.type === 'SketchBlock') {
    return getSketchVariableNameFromNodePath(pathToNode, program, wasmInstance)
  }
  return getVariableNameFromNodePath(pathToNode, program, wasmInstance)
}

/**
 * Filter Operations list to just hide() calls
 */
export function getHideOperations(ops: Operation[]): Operation[] {
  return ops.filter((op) => op.type === 'StdLibCall' && op.name === 'hide')
}

export interface EnterEditFlowProps {
  ast?: Node<Program>
  operation: Operation
  code: string
  artifactGraph: ArtifactGraph
  artifact?: Artifact
  rustContext: RustContext
}

export async function enterEditFlow({
  ast,
  operation,
  code,
  artifact,
  rustContext,
  artifactGraph,
}: EnterEditFlowProps): Promise<Error | CommandBarMachineEvent> {
  // Operate on VariableDeclarations differently from StdLibCall's
  if (operation.type === 'VariableDeclaration') {
    const eventPayload = await prepareToEditParameter({
      operation,
      rustContext,
      code,
      artifactGraph,
    })

    if ('reason' in eventPayload) {
      return new Error(eventPayload.reason)
    }

    return {
      type: 'Find and select command',
      data: eventPayload,
    }
  }

  // Begin StdLibCall processing
  if (operation.type !== 'StdLibCall') {
    return new Error(
      'Feature tree editing not yet supported for user-defined functions or modules. Please edit in the code editor.'
    )
  }
  const stdLibInfo = stdLibMap[operation.name]

  if (stdLibInfo && stdLibInfo.prepareToEdit) {
    if (typeof stdLibInfo.prepareToEdit === 'function') {
      const eventPayload = await stdLibInfo.prepareToEdit({
        ast,
        operation,
        code,
        artifact,
        rustContext,
        artifactGraph,
      })
      if ('reason' in eventPayload) {
        return new Error(eventPayload.reason)
      }
      return {
        type: 'Find and select command',
        data: eventPayload,
      }
    } else {
      return 'reason' in stdLibInfo.prepareToEdit
        ? new Error(stdLibInfo.prepareToEdit.reason)
        : {
            type: 'Find and select command',
            data: stdLibInfo.prepareToEdit,
          }
    }
  }

  return new Error(
    'Feature tree editing not yet supported for this operation. Please edit in the code editor.'
  )
}

async function prepareToEditTranslate({
  operation,
  rustContext,
  code,
  artifactGraph,
}: EnterEditFlowProps) {
  const baseCommand = {
    name: 'Translate',
    groupId: 'modeling',
  }
  const isSupportedStdLibCall =
    operation.type === 'StdLibCall' &&
    stdLibMap[operation.name]?.supportsTransform
  if (!isSupportedStdLibCall) {
    return {
      reason: 'Unsupported operation type. Please edit in the code editor.',
    }
  }

  /** Version of `toUtf16` bound to our code, for mapping source range values. */
  const boundToUtf16 = (n: number) => toUtf16(n, code)

  const objects = retrieveUnlabeledSelectionsForEdit(operation, artifactGraph)

  // 2. Convert the x y z arguments from a string to a KCL expression
  let x: KclCommandValue | undefined = undefined
  let y: KclCommandValue | undefined = undefined
  let z: KclCommandValue | undefined = undefined
  let global: boolean | undefined
  if (operation.labeledArgs.x) {
    const result = await stringToKclExpression(
      code.slice(...operation.labeledArgs.x.sourceRange.map(boundToUtf16)),
      rustContext
    )
    if (err(result) || 'errors' in result) {
      return { reason: "Couldn't retrieve x argument" }
    }
    x = result
  }

  if (operation.labeledArgs.y) {
    const result = await stringToKclExpression(
      code.slice(...operation.labeledArgs.y.sourceRange.map(boundToUtf16)),
      rustContext
    )
    if (err(result) || 'errors' in result) {
      return { reason: "Couldn't retrieve y argument" }
    }
    y = result
  }

  if (operation.labeledArgs.z) {
    const result = await stringToKclExpression(
      code.slice(...operation.labeledArgs.z.sourceRange.map(boundToUtf16)),
      rustContext
    )
    if (err(result) || 'errors' in result) {
      return { reason: "Couldn't retrieve z argument" }
    }
    z = result
  }

  const xyzResult = await extractOptionalKclArgument(
    code,
    operation,
    'xyz',
    rustContext,
    true
  )
  if (xyzResult && 'error' in xyzResult) {
    return { reason: xyzResult.error }
  }
  const xyz = xyzResult

  if (operation.labeledArgs.global) {
    global =
      code.slice(
        ...operation.labeledArgs.global.sourceRange.map(boundToUtf16)
      ) === 'true'
  }

  // 3. Assemble the default argument values for the command,
  // with `nodeToEdit` set, which will let the actor know
  // to edit the node that corresponds to the StdLibCall.
  const argDefaultValues: ModelingCommandSchema['Translate'] = {
    objects,
    x,
    y,
    z,
    global,
    xyz,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }
  return {
    ...baseCommand,
    argDefaultValues,
  }
}

async function prepareToEditScale({
  operation,
  rustContext,
  code,
  artifactGraph,
}: EnterEditFlowProps) {
  const baseCommand = {
    name: 'Scale',
    groupId: 'modeling',
  }
  const isSupportedStdLibCall =
    operation.type === 'StdLibCall' &&
    stdLibMap[operation.name]?.supportsTransform
  if (!isSupportedStdLibCall) {
    return {
      reason: 'Unsupported operation type. Please edit in the code editor.',
    }
  }

  /** Version of `toUtf16` bound to our code, for mapping source range values. */
  const boundToUtf16 = (n: number) => toUtf16(n, code)

  const objects = retrieveUnlabeledSelectionsForEdit(operation, artifactGraph)

  // 2. Convert the x y z arguments from a string to a KCL expression
  let x: KclCommandValue | undefined = undefined
  let y: KclCommandValue | undefined = undefined
  let z: KclCommandValue | undefined = undefined
  let factor: KclCommandValue | undefined = undefined
  let global: boolean | undefined
  if (operation.labeledArgs.x) {
    const res = await extractKclArgument(code, operation, 'x', rustContext)
    if ('error' in res) return { reason: res.error }
    x = res
  }
  if (operation.labeledArgs.y) {
    const res = await extractKclArgument(code, operation, 'y', rustContext)
    if ('error' in res) return { reason: res.error }
    y = res
  }
  if (operation.labeledArgs.z) {
    const res = await extractKclArgument(code, operation, 'z', rustContext)
    if ('error' in res) return { reason: res.error }
    z = res
  }
  if (operation.labeledArgs.factor) {
    const res = await extractKclArgument(code, operation, 'factor', rustContext)
    if ('error' in res) return { reason: res.error }
    factor = res
  }
  if (operation.labeledArgs.global) {
    global =
      code.slice(
        ...operation.labeledArgs.global.sourceRange.map(boundToUtf16)
      ) === 'true'
  }

  // 3. Assemble the default argument values for the command,
  // with `nodeToEdit` set, which will let the actor know
  // to edit the node that corresponds to the StdLibCall.
  const argDefaultValues: ModelingCommandSchema['Scale'] = {
    objects,
    x,
    y,
    z,
    factor,
    global,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }
  return {
    ...baseCommand,
    argDefaultValues,
  }
}

async function prepareToEditRotate({
  operation,
  rustContext,
  code,
  artifactGraph,
}: EnterEditFlowProps) {
  const baseCommand = {
    name: 'Rotate',
    groupId: 'modeling',
  }
  const isSupportedStdLibCall =
    operation.type === 'StdLibCall' &&
    stdLibMap[operation.name]?.supportsTransform
  if (!isSupportedStdLibCall) {
    return {
      reason: 'Unsupported operation type. Please edit in the code editor.',
    }
  }

  /** Version of `toUtf16` bound to our code, for mapping source range values. */
  const boundToUtf16 = (n: number) => toUtf16(n, code)

  const objects = retrieveUnlabeledSelectionsForEdit(operation, artifactGraph)

  // 2. Convert the x y z arguments from a string to a KCL expression
  let roll: KclCommandValue | undefined = undefined
  let pitch: KclCommandValue | undefined = undefined
  let yaw: KclCommandValue | undefined = undefined
  let global: boolean | undefined
  if (operation.labeledArgs.roll) {
    const result = await stringToKclExpression(
      code.slice(...operation.labeledArgs.roll.sourceRange.map(boundToUtf16)),
      rustContext
    )
    if (err(result) || 'errors' in result) {
      return { reason: "Couldn't retrieve roll argument" }
    }
    roll = result
  }

  if (operation.labeledArgs.pitch) {
    const result = await stringToKclExpression(
      code.slice(...operation.labeledArgs.pitch.sourceRange.map(boundToUtf16)),
      rustContext
    )
    if (err(result) || 'errors' in result) {
      return { reason: "Couldn't retrieve pitch argument" }
    }
    pitch = result
  }

  if (operation.labeledArgs.yaw) {
    const result = await stringToKclExpression(
      code.slice(...operation.labeledArgs.yaw.sourceRange.map(boundToUtf16)),
      rustContext
    )
    if (err(result) || 'errors' in result) {
      return { reason: "Couldn't retrieve yaw argument" }
    }
    yaw = result
  }

  const axis = extractStringArgument(code, operation, 'axis')

  const angleResult = await extractOptionalKclArgument(
    code,
    operation,
    'angle',
    rustContext
  )
  if (angleResult && 'error' in angleResult) {
    return { reason: angleResult.error }
  }
  const angle = angleResult

  if (operation.labeledArgs.global) {
    global =
      code.slice(
        ...operation.labeledArgs.global.sourceRange.map(boundToUtf16)
      ) === 'true'
  }

  // 3. Assemble the default argument values for the command,
  // with `nodeToEdit` set, which will let the actor know
  // to edit the node that corresponds to the StdLibCall.
  const argDefaultValues: ModelingCommandSchema['Rotate'] = {
    objects,
    roll,
    pitch,
    yaw,
    axis,
    angle,
    global,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }
  return {
    ...baseCommand,
    argDefaultValues,
  }
}

async function prepareToEditAppearance({
  operation,
  rustContext,
  code,
  artifactGraph,
}: EnterEditFlowProps) {
  const baseCommand = {
    name: 'Appearance',
    groupId: 'modeling',
  }
  if (operation.type !== 'StdLibCall') {
    return {
      reason: 'Unsupported operation type. Please edit in the code editor.',
    }
  }

  /** Version of `toUtf16` bound to our code, for mapping source range values. */
  const boundToUtf16 = (n: number) => toUtf16(n, code)

  const objects = retrieveUnlabeledSelectionsForEdit(operation, artifactGraph)

  // 2. Convert the color argument from a string to a KCL expression
  if (!operation.labeledArgs.color) {
    return { reason: "Couldn't find color argument" }
  }

  const color = getStringValue(code, operation.labeledArgs.color.sourceRange)
  let backfaceColor: string | undefined
  if (operation.labeledArgs.backfaceColor) {
    backfaceColor = getStringValue(
      code,
      operation.labeledArgs.backfaceColor.sourceRange
    )
  }

  let metalness: KclCommandValue | undefined
  if (operation.labeledArgs.metalness) {
    const result = await stringToKclExpression(
      code.slice(
        ...operation.labeledArgs.metalness.sourceRange.map(boundToUtf16)
      ),
      rustContext
    )
    if (err(result) || 'errors' in result) {
      return { reason: "Couldn't retrieve metalness argument" }
    }
    metalness = result
  }

  let roughness: KclCommandValue | undefined
  if (operation.labeledArgs.roughness) {
    const result = await stringToKclExpression(
      code.slice(
        ...operation.labeledArgs.roughness.sourceRange.map(boundToUtf16)
      ),
      rustContext
    )
    if (err(result) || 'errors' in result) {
      return { reason: "Couldn't retrieve roughness argument" }
    }
    roughness = result
  }

  let opacity: KclCommandValue | undefined
  if (operation.labeledArgs.opacity) {
    const result = await stringToKclExpression(
      code.slice(
        ...operation.labeledArgs.opacity.sourceRange.map(boundToUtf16)
      ),
      rustContext
    )
    if (err(result) || 'errors' in result) {
      return { reason: "Couldn't retrieve opacity argument" }
    }
    opacity = result
  }

  // 3. Assemble the default argument values for the command,
  // with `nodeToEdit` set, which will let the actor know
  // to edit the node that corresponds to the StdLibCall.
  const argDefaultValues: ModelingCommandSchema['Appearance'] = {
    objects,
    color,
    backfaceColor,
    metalness,
    roughness,
    opacity,
    nodeToEdit: pathToNodeFromRustNodePath(operation.nodePath),
  }
  return {
    ...baseCommand,
    argDefaultValues,
  }
}

export type HideOperation = Operation & { type: 'StdLibCall'; name: 'hide' }

/**
 * Collects the artifact ids an operation value refers to.
 *
 * `OpKclValue` serializes an artifact id in two different shapes, because the
 * Rust enum tags its variants without renaming their fields: variants whose
 * payload is a struct carry the id one level down as `value.artifactId`, while
 * variants that hold the id directly carry it as `artifact_id` on the variant
 * itself. Reading only the nested shape made hidden planes, GD&T annotations and
 * imported geometry invisible to every caller below.
 *
 * Every variant is listed so that adding one to `OpKclValue` fails lint
 * here rather than silently dropping its id.
 */
function artifactIdsInOpValue(value: OpKclValue): string[] {
  switch (value.type) {
    // The id is a field of the variant, spelled as Rust spells it. `hide()`
    // accepts only Plane, GdtAnnotation and ImportedGeometry of these; Face and
    // Segment are read too, because what this function depends on is the
    // serialized shape rather than any one caller's accepted types.
    case 'Plane':
    case 'Face':
    case 'Segment':
    case 'GdtAnnotation':
    case 'ImportedGeometry':
      return [value.artifact_id]

    // The id belongs to a struct payload, which serializes camelCase.
    case 'Sketch':
    case 'Solid':
    case 'Helix':
      return [value.value.artifactId]

    // `hide([body001, body002])` arrives as an array of the variants above.
    case 'Array':
      return value.value.flatMap(artifactIdsInOpValue)

    // A tag identifier's artifact id is optional and a tag is not a hideable
    // value, so it is not collected. Object fields are not descended into for
    // the same reason: no hideable value is passed inside an object.
    case 'TagIdentifier':
    case 'TagDeclarator':
    case 'Part':
    case 'PartInstance':
    case 'Object':
    case 'Uuid':
    case 'Bool':
    case 'Number':
    case 'String':
    case 'Enum':
    case 'SketchVar':
    case 'CameraView':
    case 'Block':
    case 'Function':
    case 'Module':
    case 'Type':
    case 'KclNone':
    case 'BoundedEdge':
      return []
  }
}

function isHideOperation(op: Operation): op is HideOperation {
  return op.type === 'StdLibCall' && op.name === 'hide'
}

function getHideOperationArtifactIds(op: Operation): string[] {
  if (!isHideOperation(op)) {
    return []
  }

  const value = op.unlabeledArg?.value
  if (!value) {
    return []
  }

  return artifactIdsInOpValue(value)
}

export function getHideOpByArtifactId(
  ops: Operation[],
  searchId: string
): HideOperation | undefined {
  const found = ops.find((op) =>
    getHideOperationArtifactIds(op).includes(searchId)
  )

  return found as HideOperation | undefined
}

export function indexHideOperations(operations: OperationsByModule) {
  const byArtifactId = new Map<string, HideOperation>()
  for (const rows of Object.values(operations.map)) {
    for (const op of rows) {
      if (!isHideOperation(op) || !op.unlabeledArg) continue
      for (const id of artifactIdsInOpValue(op.unlabeledArg.value)) {
        if (!byArtifactId.has(id)) byArtifactId.set(id, op)
      }
    }
  }
  return byArtifactId
}

type ArtifactCodeRef = Extract<Artifact, { codeRef: unknown }>['codeRef']

function codeRefsMatch(left: ArtifactCodeRef, right: ArtifactCodeRef) {
  return (
    left.range.length === right.range.length &&
    left.range.every((value, index) => value === right.range[index]) &&
    JSON.stringify(left.nodePath) === JSON.stringify(right.nodePath)
  )
}

export function getHideOpForArtifact(input: {
  operations: Operation[]
  artifact: Artifact
  artifactGraph: ArtifactGraph
}): HideOperation | undefined {
  const { operations, artifact, artifactGraph } = input
  const directHideOperation = getHideOpByArtifactId(operations, artifact.id)
  if (directHideOperation) {
    return directHideOperation
  }

  if (!('codeRef' in artifact)) {
    return undefined
  }

  const equivalentArtifactIds = new Set(
    [...artifactGraph.values()].flatMap((candidate) => {
      if (
        !('codeRef' in candidate) ||
        !candidate.codeRef ||
        !artifact.codeRef ||
        !codeRefsMatch(candidate.codeRef, artifact.codeRef)
      ) {
        return []
      }

      return [candidate.id]
    })
  )

  return operations.find((op) =>
    getHideOperationArtifactIds(op).some((id) => equivalentArtifactIds.has(id))
  ) as HideOperation | undefined
}

export function onHide(props: {
  ast: Node<Program>
  artifactGraph: ArtifactGraph
  modelingActor: ActorRefFrom<typeof modelingMachine>
  objects?: Selections
}) {
  const selection =
    props.objects ?? props.modelingActor.getSnapshot().context.selectionRanges

  props.modelingActor.send({
    type: 'Hide',
    data: {
      objects: selection,
    },
  })
}

export function onDelete(props: {
  modelingActor: ActorRefFrom<typeof modelingMachine>
  objects: Selections
}) {
  props.modelingActor.send({
    type: 'Delete',
    data: {
      objects: props.objects,
    },
  })
}

export async function onUnhide(props: {
  hideOperation: HideOperation
  targetArtifact: Artifact
  kclManager: KclManager
}) {
  if (props.hideOperation.unlabeledArg === null) {
    return new Error('Missing unlabeled arg for hide operation')
  }
  let modifiedAst = structuredClone(props.kclManager.ast)
  const pathToNode = pathToNodeFromRustNodePath(props.hideOperation.nodePath)
  const wasmInstance = await props.kclManager.rustContext.wasmInstancePromise
  const hideCall = getNodeFromPath<Node<CallExpressionKw>>(
    modifiedAst,
    pathToNode,
    wasmInstance,
    'CallExpressionKw'
  )
  const hideArgIsSyntacticArray =
    !err(hideCall) && hideCall.node.unlabeled?.type === 'ArrayExpression'

  if (
    props.hideOperation.unlabeledArg.value.type === 'Array' &&
    hideArgIsSyntacticArray &&
    'codeRef' in props.targetArtifact &&
    props.targetArtifact.codeRef
  ) {
    // Multi-item case: remove that target artifact's name
    const termToDelete = getVariableNameFromNodePath(
      pathToNodeFromRustNodePath(props.targetArtifact.codeRef.nodePath),
      modifiedAst,
      wasmInstance
    )
    if (!termToDelete) {
      return new Error(
        'Variable name to delete not found while trying to unhide'
      )
    }

    const deleteResult = deleteTermFromUnlabeledArgumentArray(
      props.kclManager.ast,
      pathToNode,
      wasmInstance,
      termToDelete
    )
    if (err(deleteResult)) {
      return deleteResult
    }
    modifiedAst = deleteResult
  } else {
    // Single item case: Delete the node
    const result = deleteTopLevelStatement(modifiedAst, pathToNode)
    if (err(result)) {
      return result
    }
  }

  return updateModelingState(
    modifiedAst,
    EXECUTION_TYPE_REAL,
    props.kclManager,
    {
      focusPath: [],
    }
  )
}
