import type {
  CommandBarActorType,
  CommandBarMachineEvent,
} from '@src/machines/commandBarMachine'
// Some command argument payloads are objects with a value field that is a KCL expression.
// That object also contains some metadata about what to do with the KCL expression,
// such as whether we need to create a new variable for it.
// This function extracts the value field from those arg payloads and returns
import type { Command, KclCommandValue } from '@src/lib/commandTypes'

// The arg object with all its field as natural values that the command to be executed will expect.
export function getCommandArgumentKclValuesOnly(args: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(args).map(([key, value]) => {
      if (value !== null && typeof value === 'object' && 'value' in value) {
        return [key, value.value]
      }
      return [key, value]
    })
  )
}

export function isCommandSubmitPromise(
  result: unknown
): result is PromiseLike<unknown> {
  return (
    typeof result === 'object' &&
    result !== null &&
    'then' in result &&
    typeof result.then === 'function'
  )
}

export interface CommandWithDisabledState {
  command: Command
  disabled: boolean
  lastUsedAt?: number
}

export function isModelingDialogCommand(command: Command | undefined): boolean {
  return command?.groupId === 'modeling' && command.useModelingDialog === true
}

/**
 * Hiding a body can re-run the model while a creation dialog stays open.
 * Validate and run the command from that same view's current execution.
 * Keep the original dialog mounted so its draft and active field survive.
 * Edit dialogs still refer to the original AST node.
 */
export function dialogSubmissionCommand(
  selected: Command | undefined,
  commands: readonly Command[]
) {
  if (!selected?.machineActor) return selected
  return (
    commands.find(
      (candidate) =>
        candidate.machineActor === selected.machineActor &&
        commandKey(candidate) === commandKey(selected)
    ) ?? selected
  )
}

export const commandKey = (command: Pick<Command, 'id' | 'groupId' | 'name'>) =>
  command.id ?? `${command.groupId}:${String(command.name)}`

/**
 * Sorting logic for commands in the command combo box.
 */
export function sortCommands(
  a: CommandWithDisabledState,
  b: CommandWithDisabledState
) {
  // Disabled commands should be at the bottom
  if (a.disabled && !b.disabled) {
    return 1
  }
  if (b.disabled && !a.disabled) {
    return -1
  }
  if (a.lastUsedAt !== b.lastUsedAt) {
    return (b.lastUsedAt ?? -1) - (a.lastUsedAt ?? -1)
  }
  // Settings commands should be next-to-last
  if (a.command.groupId === 'settings' && b.command.groupId !== 'settings') {
    return 1
  }
  if (b.command.groupId === 'settings' && a.command.groupId !== 'settings') {
    return -1
  }
  // Modeling commands should be first
  if (a.command.groupId === 'modeling' && b.command.groupId !== 'modeling') {
    return -1
  }
  if (b.command.groupId === 'modeling' && a.command.groupId !== 'modeling') {
    return 1
  }
  // Sort alphabetically
  return (a.command.displayName || a.command.name).localeCompare(
    b.command.displayName || b.command.name
  )
}

/**
 * Type guard to safely check if a value is a KclCommandValue.
 *
 * @param value - The value to check.
 * @returns True if the value is a KclCommandValue, false otherwise.
 */
export function isKclCommandValue(value: unknown): value is KclCommandValue {
  return (
    value !== null &&
    typeof value === 'object' &&
    'valueText' in value &&
    'valueAst' in value &&
    'valueCalculated' in value
  )
}

/** Select a command with optional initial arguments. */
export function selectCommand(
  actor: Pick<CommandBarActorType, 'send'>,
  data: Extract<
    CommandBarMachineEvent,
    { type: 'Find and select command' }
  >['data']
): void {
  actor.send({ type: 'Find and select command', data })
}
