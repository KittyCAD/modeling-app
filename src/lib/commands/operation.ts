import { Effect, Schema } from 'effect'

/** Preparation may decode or validate, but only running its result commits work. */
export interface Operation<Input = unknown, Output = unknown> {
  prepare: (raw: Input) => Effect.Effect<PreparedOperation<Output>, Error>
  /** Only operations with observable completion opt into sequencing. */
  sequenceTarget?: () => object | undefined
}
export type PreparedOperation<A = unknown> = Effect.Effect<A, Error>

export function defineOperation<I, Encoded, A, E extends Error>(
  schema: Schema.Schema<I, Encoded>,
  execute: (input: I) => Effect.Effect<A, E>
) {
  const prepare = (raw: unknown) =>
    Schema.decodeUnknown(schema)(raw).pipe(
      Effect.map((input) => Effect.suspend(() => execute(input)))
    )
  return { prepare, invoke: (input: Encoded) => Effect.flatten(prepare(input)) }
}

export function asError(cause: unknown) {
  return cause instanceof Error ? cause : new Error(String(cause))
}

/** Commands with already typed inputs can defer a local action until commit.
 * A returned Error, a throw and a rejected promise share the same failure channel. */
export function deferOperation<Input, A = unknown>(
  execute: (input: Input) => A
): Operation<Input, Awaited<A>> {
  return {
    prepare: (input) =>
      Effect.succeed(
        Effect.tryPromise<Awaited<A>, Error>({
          try: () => Promise.resolve(execute(input)),
          catch: asError,
        }).pipe(
          Effect.flatMap((value) =>
            value instanceof Error ? Effect.fail(value) : Effect.succeed(value)
          )
        )
      ),
  }
}

/** The application presents command failures as values at the UI boundary. */
export async function runOperation<A>(task: PreparedOperation<A>) {
  const result = await Effect.runPromise(Effect.either(task))
  return result._tag === 'Left' ? result.left : result.right
}

/** Direct callers bypass field validation, palette availability and review.
 * The operation owns any input or target checks needed for safe execution. */
export function runCommand(
  command: { operation: Operation<Record<string, unknown>> },
  input: Record<string, unknown> = {}
) {
  return runOperation(Effect.flatten(command.operation.prepare(input)))
}
