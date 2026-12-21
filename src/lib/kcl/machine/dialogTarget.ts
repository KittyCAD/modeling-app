import { computed } from '@preact/signals-core'
import type { CommandTarget } from '@src/lib/commandTypes'
import type {
  ModelingCommands,
  ModelingDialogContext,
} from '@src/lib/kcl/modeling/controller'
import type { ModelingSession } from '@src/lib/kcl/modeling/sessionController'

export function modelingDialogTarget(
  session: Pick<ModelingSession, 'selection'>,
  inputs: Omit<ModelingDialogContext, 'selectionRanges'>
): CommandTarget<ModelingCommands> {
  return computed(() => ({
    ...inputs,
    selectionRanges: session.selection.value,
  }))
}
