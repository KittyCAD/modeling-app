import type { OpKclValue, Operation } from '@rust/kcl-lib/bindings/Operation'
import {
  filterDialogSelection,
  hasValue,
  initializeArguments,
  resolveArguments,
} from '@src/components/ModelingDialog/arguments'
import type { KclManager } from '@src/lang/KclManager'
import { sourceRangeFromRust } from '@src/lang/sourceRange'
import { getOperationsForCurrentFile } from '@src/lang/wasm'
import {
  getBodiesFromArtifactGraph,
  getCodeRefsByArtifactId,
} from '@src/lang/std/artifactGraph'
import { pathToNodeFromRustNodePath } from '@src/lang/wasm'
import { app } from '@src/lib/boot'
import { isCodeTheSame } from '@src/lib/codeEditor'
import type { Command } from '@src/lib/commandTypes'
import { isModelingDialogCommand } from '@src/lib/commandUtils'
import { commandDefinition } from '@src/lib/localModeling/catalog'
import type { LocalModelingSuggestion } from '@src/lib/localModeling/command'
import { enterEditFlow, indexHideOperations } from '@src/lib/operations'
import { isErr } from '@src/lib/trap'
import { getActorNextEvents } from '@src/lib/utils'
import type { Selections } from '@src/machines/modelingSharedTypes'
import { waitFor } from 'xstate'

export type LocalModelingApplication =
  | { status: 'submitted' }
  | { status: 'needs-selection'; reason: string }
  | { status: 'unavailable'; reason: string }

export type LocalModelingContextChange =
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
      change === 'file'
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

function appearanceToEdit(operations: Operation[], selection: Selections) {
  if (selection.otherSelections.length) return null
  const targetIds = new Set<string>()
  for (const item of selection.graphSelections) {
    const id = item.artifact?.id
    if (!id || targetIds.has(id)) return null
    targetIds.add(id)
  }
  if (!targetIds.size) return undefined

  for (let index = operations.length - 1; index >= 0; index--) {
    const operation = operations[index]
    if (operation.type !== 'StdLibCall' || operation.name !== 'appearance')
      continue
    if (!operation.unlabeledArg) return null
    const ids = appearanceSolidIds(operation.unlabeledArg.value)
    if (!ids) return null
    if (!ids.some((id) => targetIds.has(id))) continue
    if (
      operation.isError ||
      ids.length !== targetIds.size ||
      !ids.every((id) => targetIds.has(id)) ||
      !operation.labeledArgs.color ||
      !operation.nodePath.steps.length
    )
      return null
    return operation
  }
  return undefined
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

export async function applyLocalModelingSuggestion(
  suggestion: LocalModelingSuggestion,
  selectionRanges: Selections,
  signal: AbortSignal | undefined,
  getContextChange: () => LocalModelingContextChange
): Promise<LocalModelingApplication> {
  signal?.throwIfAborted()
  const initialChange = contextChanged(getContextChange)
  if (initialChange) return initialChange
  const snapshot = app.commands.actor.getSnapshot()
  if (!snapshot.matches('Closed')) {
    return {
      status: 'unavailable',
      reason: 'Finish the current command before sending this request.',
    }
  }
  const command = snapshot.context.commands.find(
    (candidate) =>
      candidate.groupId === 'modeling' &&
      candidate.name === suggestion.command &&
      isAvailable(candidate)
  )
  if (!command) {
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
  let targetSelection: Selections | undefined = selectionRanges
  if (suggestion.command === 'Appearance') {
    if (suggestion.scope === 'model') {
      targetSelection = getWholeModelSelection(kclManager)
    } else if (count(selectionRanges) === 0) {
      const modelSelection = getWholeModelSelection(kclManager)
      targetSelection =
        modelSelection?.graphSelections.length === 1
          ? modelSelection
          : undefined
    }
  }
  if (!targetSelection || count(targetSelection) === 0) {
    return {
      status: 'needs-selection',
      reason: `Select the ${selectionArgument.label} to use, then retry.`,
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

  const appearanceCodeIsCurrent = isCodeTheSame(
    kclManager.code,
    kclManager.lastSuccessfulCode
  )
  let appearanceMatch =
    suggestion.command === 'Appearance' && appearanceCodeIsCurrent
      ? appearanceToEdit(kclManager.operations, selection)
      : null
  if (appearanceMatch === undefined && suggestion.command === 'Appearance') {
    appearanceMatch = appearanceToEdit(
      getOperationsForCurrentFile({
        operationsByModule: kclManager.lastSuccessfulOperations,
        filenames: kclManager.fileNames,
        currentPath: kclManager.path,
      }),
      selection
    )
  }
  const appearanceOperation = appearanceMatch || undefined
  let appearanceArgs: Record<string, unknown> = {}
  if (
    appearanceOperation &&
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
  signal?.throwIfAborted()
  const finalChange = contextChanged(getContextChange)
  if (finalChange) return finalChange
  if (!app.commands.actor.getSnapshot().matches('Closed')) {
    return {
      status: 'unavailable',
      reason: 'Finish the current command before sending this request.',
    }
  }

  const codeBefore = kclManager.code
  try {
    app.commands.send({ type: 'Open' })
    app.commands.send({
      type: 'Select command',
      data: {
        command,
        argDefaultValues: { [suggestion.argument]: suggestion.expression },
      },
    })
    app.commands.send({
      type: 'Submit command programmatically',
      data: { argumentsToSubmit: resolved },
    })

    const commandResult = await waitFor(
      app.commands.actor,
      (state) =>
        state.matches('Closed') ||
        (state.matches('Gathering arguments') &&
          !state.context.programmaticSubmission),
      { signal, timeout: 120_000 }
    )
    if (!commandResult.matches('Closed')) {
      return {
        status: 'unavailable',
        reason:
          commandResult.context.reviewValidationError ??
          'The command could not be applied. Review the open command.',
      }
    }

    const applyingState = definition.applyingState
    if (
      applyingState &&
      command.machineActor.getSnapshot().matches(applyingState)
    ) {
      await waitFor(command.machineActor, (state) => state.matches('idle'), {
        signal,
        timeout: 120_000,
      })
    }
    if (isCodeTheSame(kclManager.code, codeBefore)) {
      return {
        status: 'unavailable',
        reason:
          'The command did not change the model. Review the model and retry.',
      }
    }
    if (!isCodeTheSame(kclManager.code, kclManager.lastSuccessfulCode)) {
      return {
        status: 'unavailable',
        reason:
          'The code changed, but the model did not finish executing. Review the result before retrying.',
      }
    }
    return { status: 'submitted' }
  } catch (error) {
    signal?.throwIfAborted()
    console.error('Local modeling command did not finish:', error)
    return {
      status: 'unavailable',
      reason: 'The command did not finish. Review the model before retrying.',
    }
  } finally {
    const current = app.commands.actor.getSnapshot()
    if (
      current.context.selectedCommand === command &&
      current.context.programmaticSubmission
    ) {
      app.commands.send({ type: 'Close' })
    }
  }
}
