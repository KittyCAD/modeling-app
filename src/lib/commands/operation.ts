import { Effect, Schema } from 'effect'
import type { Command } from '@src/lib/commandTypes'

/** A caller can inspect validated inputs before committing the operation.
 * Keeping execution lazy also lets a macro compose operations in one fiber. */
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

export interface Operation {
  /** Opt in only when completion is observable and the input schema is
   * sufficient to run without a dialog. Return the live target identity. */
  sequenceTarget?: () => object | undefined
  prepare: (raw: unknown) => Effect.Effect<Effect.Effect<unknown, Error>, Error>
}

/** Older callers expect a returned Error on failure. */
export function operationCommand(
  metadata: Omit<Command, 'onSubmit' | 'operation'>,
  operation: Operation
): Command {
  // Keep live getters such as camera availability lazy during registration.
  return Object.assign(
    Object.defineProperties(
      {},
      Object.getOwnPropertyDescriptors(metadata)
    ) as typeof metadata,
    {
      operation,
      async onSubmit(data?: Parameters<Command['onSubmit']>[0]) {
        const result = await Effect.runPromise(
          Effect.either(Effect.flatten(operation.prepare(data ?? {})))
        )
        return result._tag === 'Left' ? result.left : result.right
      },
    }
  )
}
