import { deferOperation, runCommand } from '@src/lib/commands/operation'
import { isResourceName } from '@src/lib/resources/directory'
import { planSequence } from '@src/lib/macros/run'
import { Effect, Schema } from 'effect'
import { defineOperation } from '@src/lib/commands/operation'
import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { macroLibrary, type Macro } from '@src/lib/macros/library'
import { macroBehavior } from '@src/lib/macros/behavior'
import { Composer } from '@src/lib/composer/Composer'
import type { ComposerInput } from '@src/lib/composer/registry/contract'
import type { Command } from '@src/lib/commandTypes'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'

function storage() {
  const files = new Map<string, string>()
  const directory = {
    list: async () => Array.from(files.keys()).filter(isResourceName),
    read: async (name: string) => files.get(name),
    create: async (name: string, text: string) => {
      if (files.has(name)) return false
      files.set(name, text)
      return true
    },
    write: vi.fn(),
    remove: vi.fn(),
  }
  return { files, directory }
}

function input() {
  const command: Command = {
    groupId: 'modeling',
    name: 'Extrude',
    args: { length: { inputType: 'string', required: true } },
    previewArgument: { key: 'length', kind: 'length' },
    scopes: GLOBAL_COMMAND_SCOPES,
    operation: deferOperation(vi.fn()),
    needsReview: true,
  }
  const other: Command = {
    ...command,
    name: 'Fillet',
    args: { radius: { inputType: 'string', required: true } },
    previewArgument: { key: 'radius', kind: 'length' },
  }
  const choose = vi.fn<NonNullable<ComposerInput['commands']>['choose']>()
  return {
    text: 'private prompt',
    surface: 'palette',
    insert: vi.fn(),
    commands: {
      options: [command, other],
      steps: [
        { command, argument: { key: 'length', value: '5mm' } },
        { command: other, argument: { key: 'radius', value: '2mm' } },
      ],
      disabled: (c: Command) => !!c.disabled,
      choose,
    },
  } satisfies ComposerInput
}

it('saves only command references and typed hints, then resolves the current command', async () => {
  const { directory, files } = storage()
  const original = input()
  const library = macroLibrary(directory)
  const action = macroBehavior(library).actions!(original)[0]
  expect(action.explicit).toBe(true)
  await action.run(original.text)
  const [save] = original.commands.choose.mock.calls[0]
  await runCommand(save, { name: 'Rounded part' })
  const raw = files.get('rounded-part.json')
  expect(raw).not.toContain('private prompt')
  expect(JSON.parse(raw!)).toEqual({
    version: 1,
    name: 'Rounded part',
    steps: [
      { id: 'modeling:Extrude', argument: { key: 'length', value: '5mm' } },
      { id: 'modeling:Fillet', argument: { key: 'radius', value: '2mm' } },
    ],
  })
  expect(await runCommand(save, { name: 'Rounded Part' })).toBeInstanceOf(Error)
  expect(files.get('rounded-part.json')).toBe(raw)
  const next = macroLibrary(directory)
  await next.refresh()
  const current = input()
  current.text = '/macro Rounded part'
  const steps = macroBehavior(next).menu!(current)!
  expect(steps).toHaveLength(2)
  await steps[0].run('')
  expect(current.commands.choose.mock.calls[0][0]).toBe(
    current.commands.options[0]
  )
  expect(current.commands.choose.mock.calls[0][1]).toEqual({ length: '5mm' })
  current.commands.options[1].disabled = true
  await steps[1].run('')
  expect(current.commands.choose).toHaveBeenCalledTimes(1)
  current.commands.options.shift()
  expect(macroBehavior(next).menu!(current)![0].disabled).toBe(true)
})

it('ignores unknown versions and rejects stale writes after an account change', async () => {
  const { directory, files } = storage()
  const macro: Macro = {
    name: 'Demo',
    version: 1,
    steps: [{ id: 'one' }, { id: 'two' }],
  }
  files.set('demo.json', JSON.stringify({ ...macro, version: 2 }))
  files.set('invalid.json', '{')
  files.set(
    'broken.json',
    JSON.stringify({
      ...macro,
      name: 'Broken',
      steps: [
        { id: 'one', argument: { key: 'length', value: 'eval()' } },
        { id: 'two' },
      ],
    })
  )
  const library = macroLibrary(directory)
  await library.refresh()
  expect(library.items.value).toEqual([])
  expect(await library.save(macro)).toBeInstanceOf(Error)
  library.dispose()
  expect(await library.save({ ...macro, name: 'Other' })).toBeInstanceOf(Error)
  expect(files.size).toBe(3)
})

it('does not save unresolved steps or forward a macro menu to chat on Enter', async () => {
  const { directory } = storage()
  const library = macroLibrary(directory)
  const behavior = macroBehavior(library)
  const launch = input()
  expect(
    behavior.actions!({
      ...launch,
      commands: { ...launch.commands, steps: [{}, {}] },
    })
  ).toEqual([])
  await library.save({
    version: 1,
    name: 'Demo',
    steps: [{ id: 'modeling:Extrude' }, { id: 'missing' }],
  })
  const submit = vi.fn()
  render(
    <Composer
      label="Composer"
      surface="conversation"
      initialText="/macro Demo"
      commands={launch.commands}
      behaviors={[behavior]}
      onSubmit={submit}
    />
  )
  const editor = screen.getByRole('textbox')
  fireEvent.keyDown(editor, { key: 'Enter' })
  expect(submit).not.toHaveBeenCalled()
  expect(launch.commands.choose).not.toHaveBeenCalled()
  fireEvent.keyDown(editor, { key: 'ArrowDown' })
  fireEvent.keyDown(editor, { key: 'Enter' })
  expect(launch.commands.choose).toHaveBeenCalledOnce()
  expect(submit).not.toHaveBeenCalled()
})

it('interrupts a superseded library read without losing the saved macro', async () => {
  const { directory } = storage()
  const pending = Promise.withResolvers<string[]>()
  directory.list = vi
    .fn()
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(['demo.json'])
  const library = macroLibrary(directory)
  const old = library.refresh()
  const macro: Macro = {
    version: 1,
    name: 'Demo',
    steps: [{ id: 'first' }, { id: 'second' }],
  }
  expect(await library.save(macro)).toBeUndefined()
  await old
  expect(library.items.value).toEqual([macro])
  pending.resolve([])
  library.dispose()
})

it('reports a failed write without creating a local entry', async () => {
  const { directory } = storage()
  directory.create = vi.fn().mockRejectedValue(new Error('No space'))
  const library = macroLibrary(directory)
  const result = await library.save({
    version: 1,
    name: 'Demo',
    steps: [{ id: 'one' }, { id: 'two' }],
  })
  expect(result?.message).toMatch(/write/)
  expect(library.items.value).toEqual([])
})

function sequenced() {
  const target = {}
  const calls: string[] = []
  const steps = [{ id: 'a' }, { id: 'b' }]
  const options = steps.map<Command>(({ id }) => ({
    name: id,
    id,
    groupId: 'demo',
    scopes: GLOBAL_COMMAND_SCOPES,
    needsReview: false,
    operation: {
      ...defineOperation(Schema.Struct({}), () =>
        Effect.sync(() => calls.push(id))
      ),
      sequenceTarget: () => target,
    },
  }))
  return { options, calls, steps, target }
}

it('offers explicit batch review without executing on search or selection', async () => {
  const { options, calls, steps } = sequenced()
  const library = macroLibrary(storage().directory)
  await library.save({ name: 'Demo', steps, version: 1 })
  const current = input()
  current.commands.options = options
  current.text = '/macro Demo'
  const actions = macroBehavior(library).menu!(current)!
  const run = actions.find((a) => a.id === 'macro:run')!
  expect(run.explicit).toBe(true)
  await run.run('')
  const [review] = current.commands.choose.mock.calls[0]
  expect(calls).toEqual([])
  expect(review.description).toBe('a → b')
  await runCommand(review, {})
  expect(calls).toEqual(['a', 'b'])
})

it('parses all saved inputs before starting the first operation', async () => {
  const { options, calls, steps, target } = sequenced()
  options[1].operation = {
    ...defineOperation(
      Schema.Struct({ required: Schema.String }),
      () => Effect.void
    ),
    sequenceTarget: () => target,
  }
  const plan = planSequence(steps, () => options)!
  await expect(Effect.runPromise(plan.execute)).rejects.toThrow('Step 2')
  expect(calls).toEqual([])
})

it('stops on failure, withdrawal or interruption without running later steps', async () => {
  const { options, calls, steps, target } = sequenced()
  options[0].operation = {
    ...defineOperation(Schema.Struct({}), () =>
      Effect.fail(new Error('Failed'))
    ),
    sequenceTarget: () => target,
  }
  await expect(
    Effect.runPromise(planSequence(steps, () => options)!.execute)
  ).rejects.toThrow('Step 1')
  const controller = new AbortController()
  const start = Promise.withResolvers<boolean>()
  options[0].operation = {
    ...defineOperation(Schema.Struct({}), () =>
      Effect.gen(function* () {
        start.resolve(true)
        yield* Effect.never
      })
    ),
    sequenceTarget: () => target,
  }
  const plan = planSequence(steps, () => options)!
  const run = Effect.runPromiseExit(plan.execute, controller)
  await start.promise
  controller.abort()
  expect((await run)._tag).toBe('Failure')
  options.shift()
  await expect(Effect.runPromise(plan.execute)).rejects.toThrow(
    'no longer available'
  )
  expect(calls).toEqual([])
})

it('offers a reviewed sequence before saving and rejects a stale second step before starting', async () => {
  const { options, calls } = sequenced()
  const current = input()
  const [action] = macroBehavior().actions!({
    ...current,
    commands: {
      ...current.commands,
      options,
      steps: options.map((command) => ({ command })),
    },
  })
  expect(action.explicit).toBe(true)
  await action.run('')
  const [review] = current.commands.choose.mock.calls[0]
  options.pop()
  expect(await runCommand(review, {})).toBeInstanceOf(Error)
  expect(calls).toEqual([])
})
