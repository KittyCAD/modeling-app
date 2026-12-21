import type { Command } from '@src/lib/commandTypes'
import { Effect, Schema } from 'effect'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createCommandBar } from '@src/lib/commands/commandBar'
import { defineOperation, type Operation } from '@src/lib/commands/operation'
import { MachineManager } from '@src/lib/MachineManager'

function open(operation: Operation) {
  const command: Command = {
    name: 'Resize',
    groupId: 'test',
    scopes: ['base'],
    needsReview: true,
    args: { width: { inputType: 'string', required: true } },
    operation,
  }
  const bar = createCommandBar({
    commands: [command],
    machineManager: new MachineManager(),
    wasmInstancePromise: new Promise(() => {}),
  })
  onTestFinished(() => bar.dispose())
  bar.send({ type: 'Open' })
  bar.send({ type: 'Select command', data: { command } })
  return bar
}

it('prepares once per draft and commits only the reviewed, decoded value', async () => {
  const execute = vi.fn(() => Effect.void)
  const operation = defineOperation(
    Schema.Struct({ width: Schema.NumberFromString }),
    execute
  )
  const prepare = vi.spyOn(operation, 'prepare')
  const bar = open(operation)
  const arg = bar.context.peek().currentArgument
  if (!arg) throw new Error('Expected width input')
  bar.send({ type: 'Submit argument', data: { width: '8' } })
  await vi.waitFor(() => expect(bar.phase.peek()).toBe('Review'))
  expect(execute).not.toHaveBeenCalled()
  bar.send({ type: 'Edit argument', data: { arg } })
  bar.send({ type: 'Submit argument', data: { width: '12' } })
  await vi.waitFor(() => expect(bar.phase.peek()).toBe('Review'))
  expect(execute).not.toHaveBeenCalled()
  bar.send({
    type: 'Submit command',
    output: { argumentsToSubmit: { width: '999' } },
  })
  expect(prepare).toHaveBeenCalledTimes(2)
  expect(execute).toHaveBeenCalledExactlyOnceWith({ width: 12 })
  expect(bar.phase.peek()).toBe('Closed')
})

it('keeps an invalid schema input editable and never executes it', async () => {
  const execute = vi.fn(() => Effect.void)
  const bar = open(
    defineOperation(Schema.Struct({ width: Schema.NumberFromString }), execute)
  )
  bar.send({ type: 'Submit argument', data: { width: 'oops' } })
  await vi.waitFor(() => expect(bar.phase.peek()).toBe('Gathering arguments'))
  expect(bar.context.peek().currentArgument?.name).toBe('width')
  expect(execute).not.toHaveBeenCalled()
  bar.send({ type: 'Submit argument', data: { width: '4' } })
  await vi.waitFor(() => expect(bar.phase.peek()).toBe('Review'))
  bar.send({ type: 'Close' })
  expect(execute).not.toHaveBeenCalled()
})

it.each(['close', 'dispose'] as const)(
  'interrupts preparation on %s',
  async (action) => {
    const ready = Promise.withResolvers<undefined>()
    const cleanup = vi.fn()
    const bar = open({
      prepare: () =>
        Effect.async<never>(() => {
          ready.resolve(undefined)
          return Effect.sync(cleanup)
        }),
    })
    bar.send({ type: 'Submit argument', data: { width: '7' } })
    await ready.promise
    if (action === 'close') bar.send({ type: 'Close' })
    else bar.dispose()
    await vi.waitFor(() => expect(cleanup).toHaveBeenCalledOnce())
    expect(bar.phase.peek()).toBe('Closed')
  }
)
