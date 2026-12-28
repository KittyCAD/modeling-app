import type { Command } from '@src/lib/commandTypes'

export function disabled(command: Pick<Command, 'disabled' | 'enabled'>) {
  return !!command.disabled || command.enabled?.() === false
}
