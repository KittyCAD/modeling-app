import { ModelingDialogSnapshot } from '@src/lib/kcl/modeling/dialogContext'
import { computed } from '@preact/signals-core'
import type { CommandTarget } from '@src/lib/commandTypes'
import type {
  ModelingCommands,
  ModelingDialogContext,
} from '@src/lib/kcl/modeling/dialogContext'
import type { ModelingSession } from '@src/lib/kcl/modeling/sessionController'

/** Only the shared command bar needs an external store. Keep its identity
 * stable for the lifetime of the view and refresh arguments on selection. */
export function modelingDialogTarget(
  session: Pick<ModelingSession, 'selection' | 'runCommand' | 'canRun'>,
  inputs: Omit<ModelingDialogContext, 'selectionRanges'>
): CommandTarget<ModelingCommands> {
  const argumentsStore = computed(
    () =>
      new ModelingDialogSnapshot(
        { ...inputs, selectionRanges: session.selection.value },
        ({ type }) => session.canRun(type)
      )
  )
  return {
    getSnapshot: () => argumentsStore.peek(),
    send: (command) => void session.runCommand(command),
    subscribe(observer) {
      const unsubscribe = argumentsStore.subscribe((value) => {
        if (typeof observer === 'function') observer(value)
        else observer.next?.(value)
      })
      return { unsubscribe }
    },
  }
}
