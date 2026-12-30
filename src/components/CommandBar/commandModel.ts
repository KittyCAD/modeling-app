import { modelingContext } from '@src/lib/kcl/modeling/dialogContext'
import type { Command } from '@src/lib/commandTypes'

/** Keep open arguments bound to the controller that supplied the command. */
export function commandModel(command: Command | null | undefined) {
  return command?.groupId === 'modeling'
    ? modelingContext(command.machineActor?.getSnapshot())?.fields
    : undefined
}
