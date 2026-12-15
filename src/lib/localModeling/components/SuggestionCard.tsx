import { useApp } from '@src/lib/boot'
import { recordCommandPaletteUsage } from '@src/lib/commandPaletteUsage'
import type { Command } from '@src/lib/commandTypes'
import { isModelingDialogCommand } from '@src/lib/commandUtils'
import { getActorNextEvents } from '@src/lib/utils'
import type { LocalModelingPanelState } from '@src/lib/localModeling/route'
import { useEffect, useState } from 'react'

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

export function LocalModelingSuggestionCard({
  state,
  onCancel,
}: {
  state: LocalModelingPanelState
  onCancel: () => void
}) {
  const { commands } = useApp()
  const [openError, setOpenError] = useState<string>()

  useEffect(() => setOpenError(undefined), [state])

  function openCommand() {
    if (
      state.status !== 'complete' ||
      state.result.status !== 'suggested' ||
      state.application?.status === 'submitted'
    )
      return
    const { command: name, argument, expression } = state.result.suggestion
    const snapshot = commands.actor.getSnapshot()
    const command = snapshot.context.commands.find(
      (candidate) =>
        candidate.groupId === 'modeling' &&
        candidate.name === name &&
        isAvailable(candidate)
    )
    if (!command) {
      setOpenError('That command is unavailable in the current context.')
      return
    }
    if (!snapshot.matches('Closed')) {
      setOpenError('Close the current command before opening this suggestion.')
      return
    }
    recordCommandPaletteUsage(command)
    commands.send({ type: 'Open' })
    commands.send({
      type: 'Select command',
      data: { command, argDefaultValues: { [argument]: expression } },
    })
  }

  return (
    <div
      data-testid="local-modeling-suggestion"
      className="border-t b-4 bg-2 px-4 py-2 text-sm"
    >
      <p className="text-xs text-3">Local modeling suggestion</p>
      <p className="truncate">{state.request}</p>
      {state.status === 'loading' ? (
        <div className="flex items-center justify-between gap-2">
          <p role="status">
            {state.progress === undefined
              ? 'Finding a command...'
              : `Loading model ${state.progress}%`}
          </p>
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      ) : state.result.status === 'suggested' ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <p role="status">
              {state.result.suggestion.command}:{' '}
              {state.result.suggestion.argument}{' '}
              {state.result.suggestion.expression}
            </p>
            {state.application?.status !== 'submitted' &&
              state.application?.status !== 'unavailable' && (
                <button type="button" onClick={openCommand}>
                  Open command
                </button>
              )}
          </div>
          {state.application?.status === 'submitted' ? (
            <p>
              {state.result.suggestion.scope === 'model'
                ? 'Command applied to the model. Undo is available.'
                : 'Command applied to the selected geometry. Undo is available.'}
            </p>
          ) : state.application ? (
            <p role="alert">{state.application.reason}</p>
          ) : null}
        </>
      ) : (
        <p role="status">{state.result.reason}</p>
      )}
      {openError && <p role="alert">{openError}</p>}
    </div>
  )
}
