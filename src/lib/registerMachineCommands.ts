import type {
  Command,
  CommandSource,
  CommandEvent,
  CommandTarget,
  StateMachineCommandSetConfig,
  StateMachineCommandSetSchema,
} from '@src/lib/commandTypes'
import { createMachineCommand } from '@src/lib/createMachineCommand'

/** Register the existing machine command definitions against a supplied command actor, with readiness supplied by its owner. */
export function registerMachineCommands<
  T extends CommandSource,
  S extends StateMachineCommandSetSchema<T>,
>(
  commands: {
    send(event: {
      type: 'Add commands' | 'Remove commands'
      data: { commands: Command[] }
    }): void
  },
  input: {
    machineId: T['id']
    state: ReturnType<T['transition']>
    send: (event: CommandEvent<T>) => void
    actor: CommandTarget<T>
    commandBarConfig?: StateMachineCommandSetConfig<T, S>
    getDefaultDescription?: (
      type: CommandEvent<T>['type']
    ) => string | undefined
    scopes: Command['scopes']
    onCancel?: () => void
    forceDisable: boolean
    showExperimentalCommands: boolean
  }
) {
  const registered = createMachineCommands<T, S>(input)
  commands.send({ type: 'Add commands', data: { commands: registered } })
  return () =>
    commands.send({ type: 'Remove commands', data: { commands: registered } })
}

export function createMachineCommands<
  T extends CommandSource,
  S extends StateMachineCommandSetSchema<T>,
>(input: {
  machineId: T['id']
  state: ReturnType<T['transition']>
  send: (event: CommandEvent<T>) => unknown
  actor: CommandTarget<T>
  commandBarConfig?: StateMachineCommandSetConfig<T, S>
  getDefaultDescription?: (type: CommandEvent<T>['type']) => string | undefined
  scopes: Command['scopes']
  onCancel?: () => void
  forceDisable: boolean
  showExperimentalCommands: boolean
}) {
  return Object.keys(input.commandBarConfig ?? {})
    .flatMap((type) =>
      createMachineCommand<T, S>({
        groupId: input.machineId,
        type,
        state: input.state,
        send: input.send,
        actor: input.actor,
        commandBarConfig: input.commandBarConfig,
        getDefaultDescription: input.getDefaultDescription,
        defaultScopes: input.scopes,
        onCancel: input.onCancel,
        forceDisable: input.forceDisable,
        showExperimentalCommands: input.showExperimentalCommands,
      })
    )
    .map((command) =>
      command
        ? {
            ...command,
            useModelingDialog:
              command.groupId === 'modeling' && !command.forceCommandBar,
          }
        : command
    )
    .filter((command) => command !== null) as Command[]
}
