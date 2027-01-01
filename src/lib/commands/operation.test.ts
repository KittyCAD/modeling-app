import { Effect, Schema } from 'effect'
import { expect, it, vi } from 'vitest'
import { defineOperation } from '@src/lib/commands/operation'

it('parses before review and passes the result to the next operation only on completion', async () => {
  const execute = vi.fn((n: number) => Effect.succeed(n + 1))
  const increment = defineOperation(Schema.NumberFromString, execute)
  const double = defineOperation(Schema.Number, (n) => Effect.succeed(n * 2))
  const invalid = await Effect.runPromise(
    Effect.either(increment.prepare('oops'))
  )
  expect(invalid._tag).toBe('Left')
  const pending = await Effect.runPromise(increment.prepare('2'))
  expect(execute).not.toHaveBeenCalled()
  expect(await Effect.runPromise(Effect.flatMap(pending, double.invoke))).toBe(
    6
  )
  expect(execute).toHaveBeenCalledOnce()
})

it('interrupts an operation and skips subsequent steps', async () => {
  const ready = Promise.withResolvers<boolean>()
  const cleanup = vi.fn()
  const next = vi.fn()
  const wait = defineOperation(Schema.Void, () =>
    Effect.async<boolean>(() => {
      ready.resolve(true)
      return Effect.sync(cleanup)
    })
  )
  const controller = new AbortController()
  const result = Effect.runPromiseExit(
    wait.invoke(undefined).pipe(Effect.tap(() => Effect.sync(next))),
    controller
  )
  await ready.promise
  controller.abort()
  expect((await result)._tag).toBe('Failure')
  expect(cleanup).toHaveBeenCalledOnce()
  expect(next).not.toHaveBeenCalled()
})
