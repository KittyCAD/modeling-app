import type { OpKclValue, Operation } from '@rust/kcl-lib/bindings/Operation'
import { Effect } from 'effect'
import {
  filterDialogSelection,
  hasValue,
  initializeArguments,
  resolveArguments,
} from '@src/components/ModelingDialog/arguments'
import type { KclManager } from '@src/lang/KclManager'
import { toUtf16 } from '@src/lang/errors'
import {
  getVariableExprsFromSelection,
  getVariableNameFromNodePath,
} from '@src/lang/queryAst'
import { sourceRangeFromRust } from '@src/lang/sourceRange'
import { getOperationsForCurrentFile } from '@src/lang/wasm'
import {
  getBodiesFromArtifactGraph,
  getCodeRefsByArtifactId,
} from '@src/lang/std/artifactGraph'
import { pathToNodeFromRustNodePath } from '@src/lang/wasm'
import { app } from '@src/lib/boot'
import { isCodeTheSame } from '@src/lib/codeEditor'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import type { Command } from '@src/lib/commandTypes'
import { isModelingDialogCommand } from '@src/lib/commandUtils'
import { runCommand } from '@src/lib/commands/operation'
import { checkArguments } from '@src/lib/commands/arguments'
import type { ModelingDocument } from '@src/lib/kcl/modeling/document'
import { editNumericParameter } from '@src/lib/kcl/modeling/editNumericParameter'
import {
  isModelingEditReceipt,
  type ModelingEditReceipt,
} from '@src/lib/kcl/modeling/receipt'
import { commandDefinition } from '@src/lib/localModeling/catalog'
import type { LocalModelingSuggestion } from '@src/lib/localModeling/command'
import { enterEditFlow, indexHideOperations } from '@src/lib/operations'
import { isErr } from '@src/lib/trap'
import { getActorNextEvents } from '@src/lib/utils'
import type { Selections } from '@src/machines/modelingSharedTypes'

const plainSolidColor = '#E6E6E6'

export type LocalModelingApplication =
  | { status: 'applied'; receipt: ModelingEditReceipt }
  | { status: 'needs-selection'; reason: string }
  | { status: 'unavailable'; reason: string }

export type LocalModelingContextChange =
  | 'account'
  | 'file'
  | 'code'
  | 'selection'
  | undefined

function contextChanged(
  getContextChange: () => LocalModelingContextChange
): Extract<LocalModelingApplication, { status: 'unavailable' }> | undefined {
  const change = getContextChange()
  if (!change) return undefined
  return {
    status: 'unavailable',
    reason:
      change === 'account'
        ? 'The signed-in account changed while this request was running. Send it again.'
        : change === 'file'
          ? 'The active file changed while this request was running. Send it again.'
          : change === 'code'
            ? 'The model changed while this request was running. Send it again.'
            : 'The selection changed while this request was running. Send it again.',
  }
}

function isAvailable(command: Command): boolean {
  if (command.disabled || !isModelingDialogCommand(command)) return false
  if ('machineActor' in command && command.machineActor !== undefined) {
    const snapshot = command.machineActor.getSnapshot()
    return (
      getActorNextEvents(snapshot).includes(command.name) &&
      snapshot.can({ type: command.name })
    )
  }
  return true
}

const count = (selection: Selections) =>
  selection.graphSelections.length + selection.otherSelections.length

function appearanceSolidIds(value: OpKclValue): string[] | undefined {
  const values = value.type === 'Array' ? value.value : [value]
  const ids: string[] = []
  for (const item of values) {
    if (item.type !== 'Solid') return undefined
    ids.push(item.value.artifactId)
  }
  return ids
}

function hasCompleteAppearanceMetadata(operations: Operation[], code: string) {
  const source = code.replace(/"(?:\\.|[^"\\])*"|\/\/[^\r\n]*/g, '')
  const sourceCount = [...source.matchAll(/\bappearance\s*\(/g)].length
  const appearances = operations.filter(
    (operation): operation is Extract<Operation, { type: 'StdLibCall' }> =>
      operation.type === 'StdLibCall' && operation.name === 'appearance'
  )
  return (
    sourceCount > 0 &&
    appearances.length === sourceCount &&
    appearances.every(
      (operation) =>
        !operation.isError &&
        operation.unlabeledArg &&
        appearanceSolidIds(operation.unlabeledArg.value) !== undefined &&
        operation.labeledArgs.color
    )
  )
}

function appearanceToEdit(
  operations: Operation[],
  selection: Selections,
  code?: string,
  targetName?: string
) {
  if (selection.otherSelections.length) return null
  const targetIds = new Set<string>()
  for (const item of selection.graphSelections) {
    const id = item.artifact?.id
    if (!id) {
      if (selection.graphSelections.length !== 1 || !targetName) return null
      continue
    }
    if (targetIds.has(id)) return null
    targetIds.add(id)
  }
  if (!targetIds.size && !targetName) return undefined

  for (let index = operations.length - 1; index >= 0; index--) {
    const operation = operations[index]
    if (operation.type !== 'StdLibCall' || operation.name !== 'appearance')
      continue
    if (!operation.unlabeledArg) return null
    const ids = appearanceSolidIds(operation.unlabeledArg.value)
    if (!ids) return null
    const [start, end] = operation.unlabeledArg.sourceRange
    const matchesSource =
      code &&
      targetName &&
      ids.length === 1 &&
      code.slice(toUtf16(start, code), toUtf16(end, code)) === targetName
    if (!ids.some((id) => targetIds.has(id)) && !matchesSource) continue
    if (
      operation.isError ||
      (!matchesSource &&
        (ids.length !== targetIds.size ||
          !ids.every((id) => targetIds.has(id)))) ||
      !operation.labeledArgs.color ||
      !operation.nodePath.steps.length
    )
      return null
    return operation
  }
  return undefined
}

async function recoverAppearanceToEdit(
  kclManager: KclManager,
  selection: Selections,
  targetName?: string
) {
  try {
    const state = await kclManager.rustContext.executeMock(
      kclManager.ast,
      jsAppSettings(kclManager.rustContext.settingsActor),
      kclManager.path,
      false
    )
    const operations = getOperationsForCurrentFile({
      operationsByModule: state.operations,
      filenames: state.filenames,
      currentPath: kclManager.path,
    })
    return appearanceToEdit(operations, selection, kclManager.code, targetName)
  } catch {
    return null
  }
}

async function appearanceTargetName(
  kclManager: KclManager,
  selection: Selections
): Promise<string | undefined> {
  if (
    selection.graphSelections.length !== 1 ||
    selection.otherSelections.length
  )
    return undefined
  const wasm = await kclManager.rustContext.wasmInstancePromise
  const resolved = getVariableExprsFromSelection(
    selection,
    kclManager.artifactGraph,
    kclManager.ast,
    wasm
  )
  if (!(resolved instanceof Error) && resolved.exprs.length === 1) {
    const expr = resolved.exprs[0]
    if (expr.type === 'Name' && !expr.abs_path && !expr.path.length)
      return expr.name.name
  }
  const path = selection.graphSelections[0].codeRef?.pathToNode
  return path?.length
    ? getVariableNameFromNodePath(path, kclManager.ast, wasm)
    : undefined
}

function getWholeModelSelection(
  kclManager: KclManager
): Selections | undefined {
  const artifactGraph = kclManager.artifactGraph
  const hidden = indexHideOperations(
    kclManager.execStateSignal.value.operations
  )
  const bodies = [...getBodiesFromArtifactGraph(artifactGraph)].filter(
    ([id]) => !hidden.has(id)
  )
  if (
    !bodies.length ||
    bodies.some(([, artifact]) => artifact.type === 'pattern')
  )
    return undefined
  return {
    graphSelections: bodies.map(([, artifact]) => ({
      artifact,
      codeRef: getCodeRefsByArtifactId(artifact.id, artifactGraph)?.[0] ?? {
        range: sourceRangeFromRust(artifact.codeRef.range),
        pathToNode: [],
      },
    })),
    otherSelections: [],
  }
}

async function applyNamedParameterEdit(
  suggestion: LocalModelingSuggestion,
  signal: AbortSignal | undefined,
  getContextChange: () => LocalModelingContextChange,
  getCurrentModelingDocument?: () => ModelingDocument | undefined
): Promise<LocalModelingApplication> {
  const targetName = suggestion.targetName
  if (!targetName) {
    return {
      status: 'unavailable',
      reason: 'Choose a named parameter to edit.',
    }
  }
  const beforeApply = () => {
    const change = contextChanged(getContextChange)
    return change ? new Error(change.reason) : undefined
  }
  const request = {
    name: targetName,
    expression: suggestion.expression,
    signal,
    beforeApply,
  }
  const document = getCurrentModelingDocument?.()
  const documentEdit = document?.editNumericParameter
  if (documentEdit) {
    const result = await documentEdit(request)
    if (result instanceof Error)
      return { status: 'unavailable', reason: result.message }
    return isModelingEditReceipt(result) &&
      result.command === suggestion.command &&
      result.commit === 'changed' &&
      result.scene === 'succeeded'
      ? { status: 'applied', receipt: result }
      : {
          status: 'unavailable',
          reason:
            'The parameter edit did not confirm a completed model update.',
        }
  }

  const kclManager = app.project?.executingEditor.peek()
  const commandSnapshot = app.commands.actor.getSnapshot()
  const command = commandSnapshot.context.commands.find(
    (candidate) =>
      candidate.groupId === 'code' &&
      candidate.name === 'parameter.edit' &&
      !candidate.disabled
  )
  if (!kclManager || !command || !commandSnapshot.matches('Closed'))
    return {
      status: 'unavailable',
      reason: 'Open an editable model and finish the current command first.',
    }

  const result = await editNumericParameter(kclManager, command, request)
  return result instanceof Error
    ? { status: 'unavailable', reason: result.message }
    : { status: 'applied', receipt: result }
}

export async function applyLocalModelingSuggestion(
  suggestion: LocalModelingSuggestion,
  selectionRanges: Selections,
  signal: AbortSignal | undefined,
  getContextChange: () => LocalModelingContextChange,
  getCurrentModelingDocument?: () => ModelingDocument | undefined
): Promise<LocalModelingApplication> {
  signal?.throwIfAborted()
  const initialChange = contextChanged(getContextChange)
  if (initialChange) return initialChange
  if (suggestion.command === 'parameter.edit') {
    return applyNamedParameterEdit(
      suggestion,
      signal,
      getContextChange,
      getCurrentModelingDocument
    )
  }
  const snapshot = app.commands.actor.getSnapshot()
  if (!snapshot.matches('Closed')) {
    return {
      status: 'unavailable',
      reason: 'Finish the current command before sending this request.',
    }
  }
  const document = getCurrentModelingDocument?.()
  const command = document?.getModelingCommand
    ? document.getModelingCommand(suggestion.command)
    : snapshot.context.commands.find(
        (candidate) =>
          candidate.groupId === 'modeling' &&
          candidate.name === suggestion.command
      )
  if (!command || !isAvailable(command)) {
    return {
      status: 'unavailable',
      reason: 'That command is unavailable in the current context.',
    }
  }
  if (!command.machineActor) {
    return {
      status: 'unavailable',
      reason: 'That command cannot run in the current modeling view.',
    }
  }

  const definition = commandDefinition(suggestion.command)
  const selectionArgument = definition.selection
  if (!selectionArgument) {
    return {
      status: 'unavailable',
      reason: 'That command has no selectable modeling target.',
    }
  }
  const arg = command.args?.[selectionArgument.name]
  if (arg?.inputType !== 'selection') {
    return {
      status: 'unavailable',
      reason: 'The command cannot accept the current selection.',
    }
  }
  const kclManager = command.machineActor.getSnapshot().context.kclManager
  if (
    (document &&
      (document.signal.aborted ||
        document.editor.path !== kclManager.path ||
        !isCodeTheSame(document.editor.code, kclManager.code))) ||
    (!document && app.project?.executingEditor.peek() !== kclManager)
  ) {
    return {
      status: 'unavailable',
      reason:
        'The active model changed while this request was running. Send it again.',
    }
  }
  let targetSelection: Selections | undefined = selectionRanges
  if (suggestion.command === 'Appearance' && suggestion.scope === 'model') {
    targetSelection = getWholeModelSelection(kclManager)
  } else if (
    selectionArgument.name === 'objects' &&
    count(selectionRanges) === 0
  ) {
    const modelSelection = getWholeModelSelection(kclManager)
    targetSelection =
      modelSelection?.graphSelections.length === 1 ? modelSelection : undefined
  }
  if (!targetSelection || count(targetSelection) === 0) {
    return {
      status: 'needs-selection',
      reason:
        selectionArgument.name === 'objects'
          ? 'Select a face or edge on the body to use, then retry.'
          : `Select the ${selectionArgument.label} to use, then retry.`,
    }
  }

  const selection = filterDialogSelection(
    targetSelection,
    arg,
    kclManager.ast,
    kclManager.artifactGraph
  )
  if (!hasValue(selection) || count(selection) !== count(targetSelection)) {
    return {
      status: 'needs-selection',
      reason: `Select only compatible ${selectionArgument.label}, then retry.`,
    }
  }

  const sourceHasAppearance = /\bappearance\s*\(/.test(
    kclManager.code.replace(/"(?:\\.|[^"\\])*"|\/\/[^\r\n]*/g, '')
  )
  if (
    (suggestion.command === 'Appearance' ||
      (selectionArgument.name === 'objects' && count(selectionRanges) === 0)) &&
    !isCodeTheSame(kclManager.code, kclManager.lastSuccessfulCode)
  ) {
    return {
      status: 'unavailable',
      reason: 'Wait for the model to finish updating, then retry.',
    }
  }
  const appearanceTarget =
    suggestion.command === 'Appearance' && sourceHasAppearance
      ? await appearanceTargetName(kclManager, selection)
      : undefined
  signal?.throwIfAborted()
  const targetChange = contextChanged(getContextChange)
  if (targetChange) return targetChange
  let appearanceMatch =
    suggestion.command === 'Appearance' && sourceHasAppearance
      ? appearanceToEdit(
          kclManager.operations,
          selection,
          kclManager.code,
          appearanceTarget
        )
      : undefined
  if (
    !appearanceMatch &&
    suggestion.command === 'Appearance' &&
    sourceHasAppearance
  ) {
    appearanceMatch = appearanceToEdit(
      getOperationsForCurrentFile({
        operationsByModule: kclManager.lastSuccessfulOperations,
        filenames: kclManager.fileNames,
        currentPath: kclManager.path,
      }),
      selection,
      kclManager.code,
      appearanceTarget
    )
  }
  if (
    !appearanceMatch &&
    suggestion.command === 'Appearance' &&
    sourceHasAppearance
  ) {
    appearanceMatch = await recoverAppearanceToEdit(
      kclManager,
      selection,
      appearanceTarget
    )
    signal?.throwIfAborted()
    const change = contextChanged(getContextChange)
    if (change) return change
  }
  const appearanceOperation = appearanceMatch || undefined
  const unrelatedAppearancesAreKnown = hasCompleteAppearanceMetadata(
    kclManager.operations,
    kclManager.code
  )
  if (
    suggestion.command === 'Appearance' &&
    (appearanceMatch === null ||
      (appearanceMatch === undefined &&
        sourceHasAppearance &&
        !unrelatedAppearancesAreKnown))
  ) {
    return {
      status: 'unavailable',
      reason:
        'Mini could not safely match the current appearance. Wait for the model to finish updating, then retry.',
    }
  }
  let appearanceArgs: Record<string, unknown> =
    suggestion.command === 'Appearance' && appearanceMatch === undefined
      ? { color: plainSolidColor }
      : {}
  if (
    appearanceOperation &&
    suggestion.argument === 'color' &&
    Object.keys(appearanceOperation.labeledArgs).every(
      (name) => name === 'color'
    )
  ) {
    appearanceArgs = {
      nodeToEdit: pathToNodeFromRustNodePath(appearanceOperation.nodePath),
    }
  } else if (appearanceOperation) {
    const edit = await enterEditFlow({
      operation: appearanceOperation,
      code: kclManager.code,
      rustContext: kclManager.rustContext,
      artifactGraph: kclManager.artifactGraph,
    })
    if (edit instanceof Error || edit.type !== 'Find and select command') {
      return {
        status: 'unavailable',
        reason: 'The existing appearance could not be read safely.',
      }
    }
    appearanceArgs = edit.data.argDefaultValues ?? {}
  }

  const context = {
    ...snapshot.context,
    selectedCommand: command,
    argumentsToSubmit: {
      ...appearanceArgs,
      [selectionArgument.name]: selection,
      [suggestion.argument]: suggestion.expression,
      ...(suggestion.command === 'Rotate' && suggestion.axis
        ? { axis: suggestion.axis }
        : {}),
    },
  }
  const initialized = await initializeArguments(context)
  const resolved = await resolveArguments(
    context,
    initialized,
    kclManager.rustContext,
    kclManager.ast,
    kclManager.artifactGraph
  )
  if (isErr(resolved)) {
    return { status: 'unavailable', reason: resolved.message }
  }
  try {
    const checked = await Effect.runPromise(
      Effect.either(
        checkArguments({ ...context, argumentsToSubmit: resolved })
      ),
      { signal }
    )
    if (checked._tag === 'Left')
      return { status: 'unavailable', reason: checked.left.message }
    if (checked.right.reviewValidationError)
      return {
        status: 'unavailable',
        reason: checked.right.reviewValidationError,
      }
  } catch (error) {
    signal?.throwIfAborted()
    console.error('Local modeling command validation failed:', error)
    return {
      status: 'unavailable',
      reason: 'The command could not be validated. Review the model and retry.',
    }
  }
  signal?.throwIfAborted()
  const finalChange = contextChanged(getContextChange)
  if (finalChange) return finalChange
  if (
    !app.commands.actor.getSnapshot().matches('Closed') ||
    !isAvailable(command)
  ) {
    return {
      status: 'unavailable',
      reason: 'Finish the current command before sending this request.',
    }
  }

  try {
    const result = await runCommand(
      command,
      resolved,
      signal ? { signal } : undefined
    )
    if (result instanceof Error)
      return { status: 'unavailable', reason: result.message }
    if (
      !isModelingEditReceipt(result) ||
      result.command !== suggestion.command ||
      result.file !== kclManager.path ||
      result.commit !== 'changed' ||
      result.scene !== 'succeeded'
    )
      return {
        status: 'unavailable',
        reason: 'The command did not confirm a completed model update.',
      }
    return { status: 'applied', receipt: result }
  } catch (error) {
    console.error('Local modeling command did not finish:', error)
    return {
      status: 'unavailable',
      reason: 'The command did not finish. Review the model before retrying.',
    }
  }
}
