import { deferOperation } from '@src/lib/commands/operation'
import { signal } from '@preact/signals-core'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useSelector } from '@xstate/react'
import { useRef } from 'react'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import ModelingDialog from '@src/components/ModelingDialog/ModelingDialog'
import * as dialogArguments from '@src/components/ModelingDialog/arguments'
import { useDialogReset } from '@src/components/ModelingDialog/useDialogReset'
import type { Command } from '@src/lib/commandTypes'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'
import { getOnlySettingsFromContext } from '@src/machines/settingsMachine'
import { buildTheWorldAndNoEngineConnection } from '@src/unitTestUtils'

let world: Awaited<ReturnType<typeof buildTheWorldAndNoEngineConnection>>

beforeAll(async () => {
  world = await buildTheWorldAndNoEngineConnection()
})

afterEach(() => vi.restoreAllMocks())

afterAll(() => {
  world.commandBarActor.stop()
  world.settingsActor.stop()
  world.engineCommandManager.tearDown({
    route: 'user-requested',
    initiatedBy: 'client',
  })
})

function Harness() {
  const actor = world.commandBarActor
  const state = useSelector(actor, (snapshot) => snapshot)
  const resetting = useDialogReset(actor)
  const containerRef = useRef<HTMLDivElement>(null)
  const settings = getOnlySettingsFromContext(
    world.settingsActor.getSnapshot().context
  )
  return (
    <div ref={containerRef}>
      {!resetting && !state.matches('Closed') && (
        <ModelingDialog
          containerRef={containerRef}
          kclManager={world.kclManager}
          commands={{
            actor,
            send: (event) => actor.send(event),
            useState: () => useSelector(actor, (snapshot) => snapshot),
          }}
          settings={{
            actor: world.settingsActor,
            current: signal(settings),
            send: (event) => world.settingsActor.send(event),
            get: () => settings,
            useSettings: () => settings,
          }}
          wasmPromise={Promise.resolve(world.instance)}
          selectionRanges={{ graphSelections: [], otherSelections: [] }}
          modelingSend={() => {}}
        />
      )}
    </div>
  )
}

async function openTransform(
  name: 'Translate' | 'Scale' | 'Rotate',
  argDefaultValues: Record<string, string>
) {
  const input = { inputType: 'string', required: false } as const
  const command: Command = {
    name,
    groupId: 'modeling',
    scopes: GLOBAL_COMMAND_SCOPES,
    useModelingDialog: true,
    needsReview: true,
    operation: deferOperation(vi.fn()),
    args:
      name === 'Rotate'
        ? { axis: input, angle: input, roll: input, pitch: input, yaw: input }
        : { x: input, [name === 'Scale' ? 'factor' : 'xyz']: input },
  }
  const actor = world.commandBarActor
  actor.send({ type: 'Open' })
  actor.send({
    type: 'Select command',
    data: { command, argDefaultValues },
  })
  render(<Harness />)
  await screen.findAllByRole('textbox')
  const submit = screen.getByRole<HTMLButtonElement>('button', {
    name: 'Submit',
  })
  const resolve = vi.spyOn(dialogArguments, 'resolveArguments')
  function expectBlocked(field: string) {
    expect(submit).toBeDisabled()
    expect(screen.getByRole('alert')).toHaveTextContent(field)
    fireEvent.submit(submit.form!)
    expect(resolve).not.toHaveBeenCalled()
  }
  return { submit, expectBlocked }
}

it('requires either axis offsets or Xyz for Translate', async () => {
  const { submit, expectBlocked } = await openTransform('Translate', {
    x: '5',
  })
  const x = screen.getByRole('textbox', { name: 'X' })
  const xyz = screen.getByRole('textbox', { name: 'Xyz' })
  expect(submit).toBeEnabled()

  fireEvent.change(xyz, { target: { value: '[4, 5, 6]' } })
  expectBlocked('Xyz')

  fireEvent.change(x, { target: { value: '' } })
  expect(submit).toBeEnabled()
  fireEvent.change(xyz, { target: { value: '  ' } })
  expectBlocked('Xyz')
  fireEvent.change(x, { target: { value: '0' } })
  expect(submit).toBeEnabled()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
})

it('requires either Factor alone or axis values for Scale', async () => {
  const { submit, expectBlocked } = await openTransform('Scale', {
    factor: '2',
  })
  const x = screen.getByRole('textbox', { name: 'X' })
  const factor = screen.getByRole('textbox', { name: 'Factor' })
  expect(submit).toBeEnabled()

  fireEvent.change(x, { target: { value: '3' } })
  expectBlocked('Factor')

  fireEvent.change(factor, { target: { value: '' } })
  expect(submit).toBeEnabled()
  fireEvent.change(x, { target: { value: '' } })
  expectBlocked('Factor')
  fireEvent.change(factor, { target: { value: '-0.5' } })
  expect(submit).toBeEnabled()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
})

it('requires a complete axis-angle or Euler rotation in Rotate', async () => {
  const { submit, expectBlocked } = await openTransform('Rotate', {
    axis: 'Z',
    angle: '45deg',
  })
  function change(name: string, value: string) {
    fireEvent.change(screen.getByRole('textbox', { name }), {
      target: { value },
    })
  }
  expect(submit).toBeEnabled()
  change('Roll', '10deg')
  expectBlocked('Roll')
  change('Angle', '')
  expectBlocked('Axis')
  change('Roll', '')
  expectBlocked('Angle')
  change('Axis', '')
  expectBlocked('Axis')

  change('Pitch', '0deg')
  expect(submit).toBeEnabled()
  change('Yaw', '5deg')
  expect(submit).toBeEnabled()
  change('Angle', '0deg')
  expectBlocked('Angle')
  change('Pitch', '')
  change('Yaw', '')
  expectBlocked('Axis')
  change('Axis', 'Z')
  expect(submit).toBeEnabled()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
})

it('keeps a failed draft, resets for another edit, and discards its pending submission', async () => {
  const onSubmit = vi.fn()
  let failReview = true
  const command = {
    name: 'Dialog test',
    groupId: 'modeling',
    scopes: GLOBAL_COMMAND_SCOPES,
    useModelingDialog: true,
    needsReview: true,
    reviewValidation: async () =>
      failReview ? new Error('The codemod could not execute.') : undefined,
    operation: deferOperation(onSubmit),
    args: {
      name: { inputType: 'text', required: true },
      tag: { inputType: 'tagDeclarator', required: false },
      color: { inputType: 'color', required: true },
      detail: {
        inputType: 'string',
        required: false,
        dialog: { advanced: true },
      },
    },
  } satisfies Command
  const actor = world.commandBarActor
  actor.send({ type: 'Add commands', data: { commands: [command] } })
  const edit = (name: string) =>
    actor.send({
      type: 'Find and select command',
      data: {
        name: command.name,
        groupId: command.groupId,
        argDefaultValues: { name, nodeToEdit: name },
      },
    })
  edit('first')
  render(<Harness />)
  const name = await screen.findByRole('textbox', { name: 'Name *' })
  fireEvent.change(name, { target: { value: 'failed\ndraft' } })
  fireEvent.click(screen.getByText('Advanced'))
  fireEvent.change(screen.getByRole('textbox', { name: 'Detail' }), {
    target: { value: 'keep this' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
  await screen.findByRole('alert')
  expect(name).toHaveValue('failed\ndraft')
  expect(screen.getByText('Advanced').parentElement).toHaveAttribute('open')
  expect(screen.getByRole('textbox', { name: 'Detail' })).toHaveValue(
    'keep this'
  )

  let finish!: () => void
  const pending = new Promise<void>((resolve) => {
    finish = resolve
  })
  const resolveArguments = dialogArguments.resolveArguments
  const resolving = vi
    .spyOn(dialogArguments, 'resolveArguments')
    .mockImplementationOnce(async (...args) => {
      await pending
      return resolveArguments(...args)
    })
  fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
  expect(resolving).toHaveBeenCalledOnce()
  // Complete the previous submission while switching to the next edit.
  await act(async () => {
    edit('second')
    finish()
    await resolving.mock.results[0]?.value
    await Promise.resolve()
  })
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: 'Name *' })).toHaveValue(
      'second'
    )
  )
  expect(screen.getByText('Advanced').parentElement).not.toHaveAttribute('open')

  expect(onSubmit).not.toHaveBeenCalled()
  expect(actor.getSnapshot().context.argumentsToSubmit.nodeToEdit).toBe(
    'second'
  )
  failReview = false
  fireEvent.change(screen.getByRole('textbox', { name: 'Name *' }), {
    target: { value: 'second\nline' },
  })
  fireEvent.change(screen.getByRole('textbox', { name: 'Tag' }), {
    target: { value: '$cap001' },
  })
  expect(screen.getByRole('textbox', { name: 'Tag' })).toHaveValue('cap001')
  expect(screen.getByLabelText('Color *')).toHaveValue('#000000')
  fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
  await waitFor(() =>
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({
      name: 'second\nline',
      tag: 'cap001',
      color: '#000000',
      nodeToEdit: 'second',
      detail: undefined,
    })
  )
})
