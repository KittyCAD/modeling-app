import type { CommandArgument } from '@src/lib/commandTypes'
import { isKclCommandValue } from '@src/lib/commandUtils'

export function booleanOptions(original: unknown) {
  const expression = isKclCommandValue(original) ? original : undefined
  return [
    {
      name: 'On',
      value: expression?.valueCalculated === 'true' ? expression : true,
    },
    {
      name: 'Off',
      value: expression?.valueCalculated === 'false' ? expression : false,
    },
  ]
}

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

  return {
    value:
      arg.inputType === 'boolean' && isKclCommandValue(value)
        ? value.valueCalculated === 'true'
        : value,
    ...evaluateCommandArgumentFlags(arg, context),
  }
}

export function evaluateCommandArgumentFlags(
  arg: CommandArgument<unknown>,
  context: { argumentsToSubmit: Record<string, unknown> }
) {
  const machineContext = arg.machineActor?.getSnapshot().context
  const isHidden =
    typeof arg.hidden === 'function'
      ? arg.hidden(context, machineContext)
      : arg.hidden
  const isRequired =
    typeof arg.required === 'function'
      ? arg.required(context, machineContext)
      : arg.required

  return { isHidden, isRequired }
}
