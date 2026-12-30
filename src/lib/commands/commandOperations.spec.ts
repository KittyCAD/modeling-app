import { signal } from '@preact/signals-core'
import {
  initialArguments,
  prepareSubmission,
} from '@src/lib/commands/arguments'
import type {
  Command,
  CommandReviewValidationError,
} from '@src/lib/commandTypes'
import { Effect, Schema } from 'effect'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createCommandBar } from '@src/lib/commands/commandBar'
import {
  defineOperation,
  deferOperation,
  runCommand,
  runOperation,
  type Operation,
} from '@src/lib/commands/operation'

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

it('decodes the same resize through the bar, a form draft and direct execution', async () => {
  const execute = vi.fn((input: { width: number }) =>
    Effect.succeed(input.width)
  )
  const operation = defineOperation(
    Schema.Struct({ width: Schema.NumberFromString }),
    execute
  )
  const bar = open(operation)
  const command = bar.context.peek().selectedCommand
  if (!command) throw new Error('Missing resize')
  const form = (width: string) =>
    prepareSubmission({
      selectedCommand: command,
      argumentsToSubmit: initialArguments(command, { width }),
      argumentDrafts: {},
      wasmInstancePromise: new Promise<never>(() => {}),
    })
  expect((await Effect.runPromiseExit(form('invalid')))._tag).toBe('Failure')
  expect(await runCommand(command, { width: 'invalid' })).toBeInstanceOf(Error)
  const submission = await Effect.runPromise(form('12'))
  if (!submission.execution) throw new Error('Expected prepared resize')
  bar.send({ type: 'Submit argument', data: { width: '12' } })
  await vi.waitFor(() => expect(bar.phase.peek()).toBe('Review'))
  expect(execute).not.toHaveBeenCalled()
  for (let i = 0; i < 2; i++)
    bar.send({ type: 'Submit command', output: { argumentsToSubmit: {} } })
  expect(execute).toHaveBeenCalledOnce()
  expect(await Effect.runPromise(submission.execution)).toBe(12)
  expect(await runCommand(command, { width: '12' })).toBe(12)
  expect(execute.mock.calls).toEqual([
    [{ width: 12 }],
    [{ width: 12 }],
    [{ width: 12 }],
  ])
})

it('resolves hidden inputs and checks current options and review details without mounting a bar', async () => {
  const target = signal({ mode: 'draft', required: false })
  const execute = vi.fn()
  const validation = vi.fn(async () => true as const)
  const details = {
    type: 'codemod',
    currentCode: 'old',
    proposedCode: 'new',
  } as const
  const reviewValidation = vi.fn(
    async (): Promise<CommandReviewValidationError | undefined> => undefined
  )
  const command: Command = {
    name: 'Export',
    groupId: 'test',
    scopes: ['base'],
    needsReview: true,
    target,
    operation: deferOperation(execute),
    reviewValidation,
    args: {
      mode: {
        inputType: 'string',
        hidden: true,
        skip: true,
        required: false,
        defaultValue: (_: unknown, owner: typeof target.value) => owner.mode,
      },
      name: {
        inputType: 'string',
        prepopulate: true,
        required: true,
        defaultValue: 'Part',
        validation,
      },
      quality: {
        inputType: 'options',
        required: (_, owner) => {
          expect(owner).toBe(target.peek())
          return target.peek().required
        },
        options: (_, owner) => {
          expect(owner).toBe(target.peek())
          return [
            {
              name: 'Final',
              value: 'final',
              disabled: target.peek().mode === 'draft',
              isCurrent: false,
            },
          ]
        },
      },
    },
  }
  const form = (edits: Record<string, unknown>) =>
    prepareSubmission({
      selectedCommand: command,
      argumentsToSubmit: initialArguments(command, edits),
      argumentDrafts: {},
      wasmInstancePromise: new Promise<never>(() => {}),
    })
  expect((await Effect.runPromiseExit(form({ quality: 'final' })))._tag).toBe(
    'Failure'
  )
  target.value = { mode: 'publish', required: true }
  expect((await Effect.runPromiseExit(form({})))._tag).toBe('Failure')
  expect(reviewValidation).not.toHaveBeenCalled()
  reviewValidation.mockResolvedValueOnce(
    Object.assign(new Error('Review blocked'), { reviewDetails: details })
  )
  const rejected = await Effect.runPromise(form({ quality: 'final' }))
  expect(rejected.execution).toBeUndefined()
  expect(rejected.result.reviewValidationDetails).toEqual(details)
  validation.mockClear()
  const accepted = await Effect.runPromise(form({ quality: 'final' }))
  expect(validation).toHaveBeenCalledOnce()
  expect(execute).not.toHaveBeenCalled()
  if (!accepted.execution) throw new Error('Missing export')
  await Effect.runPromise(accepted.execution)
  expect(execute).toHaveBeenCalledExactlyOnceWith({
    name: 'Part',
    mode: 'publish',
    quality: 'final',
  })
})

it('blocks disabled launches and rechecks availability after review', async () => {
  const execute = vi.fn()
  let enabled = true
  const command: Command = {
    name: 'Save',
    scopes: ['base'],
    groupId: 'test',
    needsReview: true,
    enabled: () => enabled,
    operation: deferOperation(execute),
  }
  const context = {
    selectedCommand: command,
    argumentsToSubmit: {},
    argumentDrafts: {},
    wasmInstancePromise: new Promise<never>(() => {}),
  }
  const prepared = await Effect.runPromise(prepareSubmission(context))
  if (!prepared.execution) throw new Error('Missing save')
  enabled = false
  expect(await runOperation(prepared.execution)).toBeInstanceOf(Error)
  expect((await Effect.runPromiseExit(prepareSubmission(context)))._tag).toBe(
    'Failure'
  )
  const bar = createCommandBar({
    commands: [command],
    wasmInstancePromise: context.wasmInstancePromise,
  })
  onTestFinished(() => bar.dispose())
  bar.send({
    type: 'Find and select command',
    data: { groupId: 'test', name: 'Save' },
  })
  expect(bar.selectedCommand.peek()).toBeUndefined()
  expect(execute).not.toHaveBeenCalled()
})

it('retires an asynchronous review on edit and validates each submitted field once', async () => {
  const stale = Promise.withResolvers<Error>()
  const validation = vi.fn(async () => true as const)
  const execute = vi.fn()
  const command: Command = {
    name: 'Name',
    groupId: 'test',
    scopes: ['base'],
    needsReview: true,
    args: { name: { inputType: 'string', required: true, validation } },
    reviewValidation: async (context) =>
      context.argumentsToSubmit.name === 'old' ? stale.promise : undefined,
    operation: deferOperation(execute),
  }
  const bar = createCommandBar({
    commands: [command],
    wasmInstancePromise: new Promise(() => {}),
  })
  onTestFinished(() => bar.dispose())
  bar.send({ type: 'Open' })
  bar.send({ type: 'Select command', data: { command } })
  bar.send({ type: 'Submit argument', data: { name: 'old' } })
  await vi.waitFor(() => expect(bar.phase.peek()).toBe('Checking Arguments'))
  bar.send({
    type: 'Update argument draft',
    data: { name: 'name', value: 'new' },
  })
  bar.send({ type: 'Submit argument', data: { name: 'new' } })
  await vi.waitFor(() => expect(bar.phase.peek()).toBe('Review'))
  stale.resolve(new Error('Late failure'))
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(bar.context.peek().reviewValidationError).toBeUndefined()
  expect(validation).toHaveBeenCalledTimes(2)
  bar.send({ type: 'Submit command', output: { argumentsToSubmit: {} } })
  expect(execute).toHaveBeenCalledExactlyOnceWith({ name: 'new' })
})
