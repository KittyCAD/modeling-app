import { Effect, Schema } from 'effect'

/**
 * A command can check its input and plan a change before the user confirms.
 * Running the outer Effect produces the action to review. Keep that action
 * so confirmation runs the same plan, even if focus has moved to another Area.
 */
export interface Operation<Input = unknown, Output = unknown> {
  prepare: (
    raw: Input,
    options?: OperationOptions
  ) => Effect.Effect<PreparedOperation<Output>, Error>
}

export interface OperationOptions {
  signal?: AbortSignal
}

/**
 * Running this Effect performs the action. If its target can change during
 * review, the action must check that target again before writing.
 */
export type PreparedOperation<A = unknown> = Effect.Effect<A, Error>

/**
 * Decode external input with the schema. For example, a field can supply
 * "2" while the action receives the number 2. Call invoke when the caller
 * can prepare and run the action together.
 */
export function defineOperation<I, Encoded, A, E extends Error>(
  schema: Schema.Schema<I, Encoded>,
  execute: (input: I) => Effect.Effect<A, E>
) {
  const prepare = (raw: unknown) =>
    Schema.decodeUnknown(schema)(raw).pipe(
      // Even calling execute can start work, so defer the call until confirmation.
      Effect.map((input) => Effect.suspend(() => execute(input)))
    )
  return { prepare, invoke: (input: Encoded) => Effect.flatten(prepare(input)) }
}

export function asError(cause: unknown) {
  return cause instanceof Error ? cause : new Error(String(cause))
}

/**
 * Use this for a callback whose caller already supplies typed input.
 * Preparation captures the input. When the callback runs, a returned Error,
 * a thrown exception and a rejected promise all fail the Effect.
 */
export function deferOperation<Input, A = unknown>(
  execute: (input: Input, options?: OperationOptions) => A
): Operation<Input, Awaited<A>> {
  return {
    prepare: (input, options) =>
      Effect.succeed(
        Effect.tryPromise<Awaited<A>, Error>({
          try: () =>
            Promise.resolve(options ? execute(input, options) : execute(input)),
          catch: asError,
        }).pipe(
          Effect.flatMap((value) =>
            value instanceof Error ? Effect.fail(value) : Effect.succeed(value)
          )
        )
      ),
  }
}

/** Return an expected failure as an Error so the UI can display it beside the input. */
export async function runOperation<A>(task: PreparedOperation<A>) {
  const result = await Effect.runPromise(Effect.either(task))
  return result._tag === 'Left' ? result.left : result.right
}

export function runCommand(
  command: { operation: Operation<Record<string, unknown>> },
  input: Record<string, unknown> = {},
  options?: OperationOptions
) {
  return runOperation(Effect.flatten(command.operation.prepare(input, options)))
}
