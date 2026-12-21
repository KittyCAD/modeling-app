import type { Operation } from '@src/lib/commands/operation'
import type {
  Command,
  CommandSource,
  CommandEvent,
  CommandTarget,
  CommandSetConfig,
  CommandSetSchema,
} from '@src/lib/commandTypes'
import { defineCommand } from '@src/lib/commands/defineCommand'

export function defineCommandSet<
  T extends CommandSource,
  S extends CommandSetSchema<T>,
>(input: {
  reviewInputs: T['review']
  groupId: T['id']
  can?: (name: string) => boolean
  operation: Operation<CommandEvent<T>>
  target: CommandTarget<T>
  commandBarConfig?: CommandSetConfig<T, S>
  getDefaultDescription?: (type: CommandEvent<T>['type']) => string | undefined
  scopes: Command['scopes']
  onCancel?: () => void
  forceDisable: boolean
  showExperimentalCommands: boolean
}) {
  return Object.keys(input.commandBarConfig ?? {})
    .flatMap((type) =>
      defineCommand<T, S>({
        groupId: input.groupId,
        reviewInputs: input.reviewInputs,
        type,
        can: input.can,
        operation: input.operation,
        target: input.target,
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
