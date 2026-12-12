import {
  filterDialogSelection,
  hasValue,
  initializeArguments,
  resolveArguments,
} from '@src/components/ModelingDialog/arguments'
import { app } from '@src/lib/boot'
import type { Command } from '@src/lib/commandTypes'
import { isModelingDialogCommand } from '@src/lib/commandUtils'
import type { LocalModelingSuggestion } from '@src/lib/localModelingCommand'
import { isErr } from '@src/lib/trap'
import { getActorNextEvents } from '@src/lib/utils'
import type { Selections } from '@src/machines/modelingSharedTypes'

const selectionArguments = {
  Fillet: { name: 'selection', label: 'edges' },
  Shell: { name: 'faces', label: 'faces' },
  Extrude: { name: 'sketches', label: 'profiles' },
} as const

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
): LocalModelingApplication | undefined {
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

  const selectionArgument = selectionArguments[suggestion.command]
  const arg = command.args?.[selectionArgument.name]
  if (arg?.inputType !== 'selection') {
    return {
      status: 'unavailable',
      reason: 'The command cannot accept the current selection.',
    }
  }
  if (count(selectionRanges) === 0) {
    return {
      status: 'needs-selection',
      reason: `Select the ${selectionArgument.label} to use, then retry or open the command.`,
    }
  }

  const kclManager = app.singletons.kclManager
  const selection = filterDialogSelection(
    selectionRanges,
    arg,
    kclManager.ast,
    kclManager.artifactGraph
  )
  if (!hasValue(selection) || count(selection) !== count(selectionRanges)) {
    return {
      status: 'needs-selection',
      reason: `Select only compatible ${selectionArgument.label}, then retry or open the command.`,
    }
  }

  const context = {
    ...snapshot.context,
    selectedCommand: command,
    argumentsToSubmit: {
      [selectionArgument.name]: selection,
      [suggestion.argument]: suggestion.expression,
    },
  }
  const initialized = await initializeArguments(context)
  const resolved = await resolveArguments(
    context,
    initialized,
    app.rustContext,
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

  app.commands.send({ type: 'Open' })
  app.commands.send({
    type: 'Select command',
    data: {
      command,
      argDefaultValues: { [suggestion.argument]: suggestion.expression },
    },
  })
  app.commands.send({
    type: 'Submit command from dialog',
    data: { argumentsToSubmit: resolved },
  })
  return { status: 'submitted' }
}
