import { evaluateCommandArgumentFlags } from '@src/lib/commandUtils'
import type { CommandArgument } from '@src/lib/commandTypes'

export function evaluateCommandBarArg(
  name: string,
  arg: CommandArgument<unknown>,
  context: { argumentsToSubmit: Record<string, unknown> }
) {
  const argumentsToSubmit = context.argumentsToSubmit
  const value =
    typeof argumentsToSubmit[name] === 'function'
      ? argumentsToSubmit[name](context)
      : argumentsToSubmit[name]

  return { value, ...evaluateCommandArgumentFlags(arg, context) }
}
