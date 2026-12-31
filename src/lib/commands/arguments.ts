import { Effect } from 'effect'
import type {
  CommandArgument,
  CommandReviewValidationError,
  KclCommandValue,
} from '@src/lib/commandTypes'
import type { CommandBarContext } from '@src/machines/commandBarMachine'
import { isModelingDialogCommand } from '@src/lib/commandUtils'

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
        machineContext: (
          arg.machineActor ?? context.selectedCommand?.machineActor
        )?.getSnapshot().context,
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
    try: () => validate(context, command.machineActor),
    catch: (cause) =>
      new Error(
        'Unable to validate ' +
          command.name +
          '. Check your selection and inputs, then try again.',
        { cause }
      ),
  }).pipe(Effect.flatMap((error) => (error ? Effect.fail(error) : Effect.void)))
}

/** Adapter for step controls and dialogs. A missing required value directs
 * the step UI to the right field, while a dialog displays the error inline. */
export function checkArguments(
  context: CommandBarContext,
  checks: { selection?: boolean; review?: boolean } = {}
) {
  return Effect.gen(function* () {
    const dialog = isModelingDialogCommand(context.selectedCommand)
    for (const [name, arg] of Object.entries(
      context.selectedCommand?.args ?? {}
    )) {
      const raw = context.argumentsToSubmit[name]
      const machine = arg.machineActor?.getSnapshot().context
      const failure = (message: string, notify = false) =>
        Object.assign(new Error(message), { arg: { ...arg, name }, notify })
      const value = typeof raw === 'function' ? raw(context) : raw
      if (
        !dialog &&
        value !== undefined &&
        ['text', 'string', 'options', 'number', 'color'].includes(arg.inputType)
      ) {
        yield* checkInput(context, name, arg, { [name]: value }).pipe(
          Effect.mapError((e) => failure(e.message, true))
        )
      }
      const required =
        typeof arg.required === 'function'
          ? arg.required(context, machine)
          : arg.required
      if (required) {
        const fallback = 'defaultValue' in arg ? arg.defaultValue : undefined
        const expected =
          typeof fallback === 'function'
            ? fallback(
                context,
                machine,
                yield* Effect.promise(() => context.wasmInstancePromise)
              )
            : fallback
        const wrongType =
          expected !== undefined &&
          typeof value !== typeof expected &&
          !arg.skip &&
          !['kcl', 'vector2d', 'vector3d'].includes(arg.inputType)
        const invalidKcl =
          arg.inputType === 'kcl' &&
          !(value as Partial<KclCommandValue> | undefined)?.valueAst
        const options =
          arg.inputType === 'options'
            ? typeof arg.options === 'function'
              ? arg.options(context, machine)
              : arg.options
            : undefined
        const invalidOption =
          options &&
          !options.some(
            (o) =>
              !o.disabled &&
              (o.value === value ||
                (typeof o.value === 'object' &&
                  typeof value === 'object' &&
                  JSON.stringify(o.value) === JSON.stringify(value)))
          )
        if (wrongType || invalidKcl || invalidOption)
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
      if (
        dialog &&
        value !== undefined &&
        (arg.inputType !== 'selection' || checks.selection !== false)
      )
        yield* checkInput(context, name, arg, value).pipe(
          Effect.mapError((error) => failure(error.message))
        )
    }
    const review =
      checks.review === false
        ? undefined
        : yield* Effect.either(checkReview(context))
    const error = review?._tag === 'Left' ? review.left : undefined
    return {
      command: context.selectedCommand,
      argumentsToSubmit: context.argumentsToSubmit,
      reviewValidationError: error?.message,
      reviewValidationDetails: error?.reviewDetails,
    }
  })
}
