import { Effect } from 'effect'
import type { Command } from '@src/lib/commandTypes'
import { checkArguments } from '@src/lib/commands/arguments'
import type { CommandBarContext } from '@src/machines/commandBarMachine'

/** Keep modeling argument checks with the operation, including direct callers. */
export function validatedModelingCommand(
  command: Command,
  getContext: () => CommandBarContext
): Command {
  const operation = command.operation
  return {
    ...command,
    operation: {
      prepare: (raw, options) =>
        Effect.gen(function* () {
          const checked = yield* checkArguments(
            {
              ...getContext(),
              selectedCommand: command,
              currentArgument: undefined,
              argumentsToSubmit: (raw ?? {}) as Record<string, unknown>,
              argumentDrafts: {},
              reviewValidationError: undefined,
              reviewValidationDetails: undefined,
            },
            { selection: false, review: false }
          )
          if (checked.reviewValidationError)
            return yield* Effect.fail(new Error(checked.reviewValidationError))
          return yield* operation.prepare(raw, options)
        }),
    },
  }
}
