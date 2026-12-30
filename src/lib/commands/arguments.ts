import { Effect } from 'effect'
import type {
  Command,
  CommandArgument,
  CommandReviewValidationError,
  KclCommandValue,
} from '@src/lib/commandTypes'
import type { CommandBarContext } from '@src/lib/commands/commandBar'
import { disabled } from '@src/lib/commands/disabled'
import { asError } from '@src/lib/commands/operation'
import {
  isModelingDialogCommand,
  getCommandArgumentKclValuesOnly,
} from '@src/lib/commandUtils'

export function checkInput(
  context: CommandBarContext,
  name: string,
  arg: CommandArgument<unknown>,
  data: unknown
) {
  const validate = 'validation' in arg ? arg.validation : undefined
  if (!validate) return Effect.void
  return Effect.tryPromise({
    try: () =>
      validate({
        context,
        data,
        machineContext: (arg.target ?? context.selectedCommand?.target)?.peek(),
      }),
    catch: (cause) =>
      cause instanceof Error
        ? cause
        : new Error('Unable to validate ' + name + '.', { cause }),
  }).pipe(
    Effect.flatMap((result) =>
      result === true
        ? Effect.void
        : Effect.fail(new Error(result || 'Unable to validate "' + name + '".'))
    )
  )
}

/** Preserve the codemod diff on a rejected review so the dialog can
 * explain the proposed edit and the user can keep editing their inputs. */
export function checkReview(
  context: CommandBarContext
): Effect.Effect<void, CommandReviewValidationError> {
  const command = context.selectedCommand
  const validate = command?.reviewValidation
  if (!command?.needsReview || !validate) return Effect.void
  return Effect.tryPromise({
    try: () => validate(context),
    catch: (cause) =>
      new Error(
        'Unable to validate ' +
          command.name +
          '. Check your selection and inputs, then try again.',
        { cause }
      ),
  }).pipe(Effect.flatMap((error) => (error ? Effect.fail(error) : Effect.void)))
}

export function initialArguments(
  command: Command,
  defaults: Record<string, unknown> = {}
) {
  const args = { ...defaults }
  for (const [name, arg] of Object.entries(command.args ?? {})) {
    if (!Object.hasOwn(args, name))
      args[name] =
        (arg.skip || arg.prepopulate) && 'defaultValue' in arg
          ? arg.defaultValue
          : undefined
  }
  return args
}

/** The caller binds the invocation and supplies the edited draft. Step controls
 * may have just validated one field. Forms submit the whole draft at once.
 * Direct operations must enforce their own input and target invariants. */
export function prepareSubmission(
  context: CommandBarContext,
  validated?: string
) {
  return Effect.gen(function* () {
    const command = context.selectedCommand
    if (!command || disabled(command))
      return yield* Effect.fail(new Error('Command unavailable.'))
    const values = { ...context.argumentsToSubmit }
    const draft = { ...context, argumentsToSubmit: values }
    for (const [name, raw] of Object.entries(values)) {
      if (typeof raw === 'function') {
        const target = command.args?.[name]?.target ?? command.target
        values[name] = yield* Effect.try({
          try: () => raw(draft, target?.peek()),
          catch: asError,
        })
      }
    }
    const result = yield* checkArguments(draft, validated)
    if (result.reviewValidationError !== undefined)
      return { result, execution: undefined }
    const task = yield* command.operation.prepare(
      getCommandArgumentKclValuesOnly(values)
    )
    const execution = Effect.suspend(() =>
      disabled(command) ? Effect.fail(new Error('Command unavailable.')) : task
    )
    return { result, execution }
  })
}

function checkArguments(context: CommandBarContext, validated?: string) {
  return Effect.gen(function* () {
    const dialog = isModelingDialogCommand(context.selectedCommand)
    for (const [name, arg] of Object.entries(
      context.selectedCommand?.args ?? {}
    )) {
      const value = context.argumentsToSubmit[name]
      const machine = (arg.target ?? context.selectedCommand?.target)?.peek()
      const failure = (message: string, notify = false) =>
        Object.assign(new Error(message), { arg: { ...arg, name }, notify })
      if (
        !dialog &&
        name !== validated &&
        value !== undefined &&
        'validation' in arg
      ) {
        yield* checkInput(context, name, arg, { [name]: value }).pipe(
          Effect.mapError((e) => failure(e.message, true))
        )
      }
      const required =
        typeof arg.required === 'function'
          ? arg.required(context, machine)
          : arg.required
      if (arg.inputType === 'options' && value !== undefined) {
        const options =
          typeof arg.options === 'function'
            ? arg.options(context, machine)
            : arg.options
        const invalidOption = !options.some(
          (o) =>
            !o.disabled &&
            (o.value === value ||
              (typeof o.value === 'object' &&
                typeof value === 'object' &&
                JSON.stringify(o.value) === JSON.stringify(value)))
        )
        if (invalidOption)
          return yield* Effect.fail(
            failure('Argument payload is of the wrong type')
          )
      }
      if (required) {
        const fallback = 'defaultValue' in arg ? arg.defaultValue : undefined
        const expected = arg.skip
          ? undefined
          : typeof fallback === 'function'
            ? fallback(
                context,
                machine,
                yield* Effect.tryPromise({
                  try: () => context.wasmInstancePromise,
                  catch: asError,
                })
              )
            : fallback
        const wrongType =
          expected !== undefined &&
          typeof value !== typeof expected &&
          !['kcl', 'vector2d', 'vector3d'].includes(arg.inputType)
        const invalidKcl =
          arg.inputType === 'kcl' &&
          !(value as Partial<KclCommandValue> | undefined)?.valueAst
        if (wrongType || invalidKcl)
          return yield* Effect.fail(
            failure('Argument payload is of the wrong type')
          )
        if (
          value === undefined ||
          value === null ||
          (value === '' &&
            arg.inputType !== 'options' &&
            !(arg.inputType === 'text' && arg.allowEmpty))
        )
          return yield* Effect.fail(
            failure('Argument payload is falsy but is required')
          )
      }
      if (dialog && name !== validated && value !== undefined)
        yield* checkInput(context, name, arg, value).pipe(
          Effect.mapError((error) => failure(error.message))
        )
    }
    const review = yield* Effect.either(checkReview(context))
    const error = review._tag === 'Left' ? review.left : undefined
    return {
      argumentsToSubmit: context.argumentsToSubmit,
      reviewValidationError: error?.message,
      reviewValidationDetails: error?.reviewDetails,
    }
  })
}
