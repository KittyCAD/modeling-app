import type { Command } from '@src/lib/commandTypes'

/** Keep open arguments bound to the controller that supplied the command. */
export function commandModel(command: Command | null | undefined) {
  return command?.groupId === 'modeling'
    ? command.target?.peek().fields
    : undefined
}
