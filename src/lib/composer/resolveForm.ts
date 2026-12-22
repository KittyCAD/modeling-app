import { checkInput, checkReview } from '@src/lib/commands/arguments'
import { evaluateCommandArgumentFlags } from '@src/components/CommandBar/utils'
import type { Command, CommandArgumentOption } from '@src/lib/commandTypes'
import { Effect } from 'effect'
import type { CommandBarContext } from '@src/machines/commandBarMachine'

/** Keep edits separate from defaults. Export's storage options and default
 * both depend on the format, so resolve them against the same draft. */
export function commandForm(
  context: CommandBarContext,
  edits: Record<string, unknown>
) {
  const values = { ...context.argumentsToSubmit, ...edits }
  const current = { ...context, argumentsToSubmit: values }
  const fields = Object.entries(context.selectedCommand?.args ?? {}).flatMap(
    ([name, arg]) => {
      const { isHidden, isRequired } = evaluateCommandArgumentFlags(
        arg,
        current
      )
      const machine = arg.machineActor?.getSnapshot().context
      function resolve(value: unknown) {
        return typeof value === 'function' ? value(current, machine) : value
      }
      if (isHidden) {
        // Static hidden fields carry invocation metadata. Conditional fields
        // (like STEP schema when exporting STL) must drop stale user edits.
        values[name] =
          arg.hidden === true || arg.prepopulate
            ? resolve(context.argumentsToSubmit[name])
            : undefined
        return []
      }
      const options: readonly CommandArgumentOption<unknown>[] | undefined =
        arg.inputType === 'options'
          ? typeof arg.options === 'function'
            ? arg.options(current, machine)
            : arg.options
          : arg.inputType === 'boolean'
            ? [
                { name: 'Yes', value: true },
                { name: 'No', value: false },
              ]
            : undefined
      const matches = (value: unknown) =>
        options?.findIndex(
          (option) =>
            !option.disabled &&
            (option.value === value ||
              (typeof value === 'object' &&
                JSON.stringify(option.value) === JSON.stringify(value)))
        ) ?? -1
      let value = resolve(values[name])
      if (
        (!Object.hasOwn(edits, name) && value === undefined) ||
        (value !== undefined && options && matches(value) < 0)
      ) {
        value = 'defaultValue' in arg ? resolve(arg.defaultValue) : undefined
        if (options && matches(value) < 0)
          value = options.find((o) => o.isCurrent && !o.disabled)?.value
      }
      if (arg.inputType === 'text' && arg.allowEmpty && value === undefined)
        value = ''
      if (arg.inputType === 'color' && isRequired && value === undefined)
        value = '#000000'
      values[name] = value
      return [
        {
          name,
          arg,
          options,
          selected: matches(value),
          value,
          required: isRequired && !(arg.inputType === 'text' && arg.allowEmpty),
        },
      ]
    }
  )
  return { fields, values }
}

export function formContext(
  context: CommandBarContext,
  selectedCommand: Command,
  defaults?: Record<string, unknown>
): CommandBarContext {
  const argumentsToSubmit: Record<string, unknown> = {}
  for (const [name, arg] of Object.entries(selectedCommand.args ?? {})) {
    if ((arg.skip || arg.prepopulate) && 'defaultValue' in arg)
      argumentsToSubmit[name] = arg.defaultValue
  }
  return {
    ...context,
    selectedCommand,
    argumentsToSubmit: { ...argumentsToSubmit, ...defaults },
  }
}

/** Adapt legacy validators here so operations never depend on a palette actor. */
export function prepareSubmission(
  context: CommandBarContext,
  fields: ReturnType<typeof commandForm>['fields']
) {
  return Effect.gen(function* () {
    const command = context.selectedCommand
    if (!command) return yield* Effect.fail(new Error('Command unavailable'))
    const values = context.argumentsToSubmit
    for (const { name, arg, value, required, options, selected } of fields) {
      if (
        (required && (value == null || value === '')) ||
        (options && value !== undefined && selected < 0)
      )
        return yield* Effect.fail(new Error('Choose a valid value for ' + name))
      if (value !== undefined)
        yield* checkInput(context, name, arg, { [name]: value })
    }
    yield* checkReview(context)
    if (command.operation) return yield* command.operation.prepare(values)
    return Effect.tryPromise({
      try: async () => command.onSubmit(values),
      catch: asError,
    }).pipe(
      Effect.flatMap((result) =>
        result instanceof Error ? Effect.fail(result) : Effect.succeed(result)
      )
    )
  })
}
function asError(cause: unknown) {
  return cause instanceof Error ? cause : new Error(String(cause))
}
