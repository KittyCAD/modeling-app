import { deferOperation } from '@src/lib/commands/operation'
import { pathInput } from '@src/lib/homeProjects/PathControl'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { inputs } from '@src/lib/composer/Inputs'
import { formContext } from '@src/lib/composer/resolveForm'
import { createActor } from 'xstate'
import { expect, it, vi } from 'vitest'
import { CommandForm } from '@src/lib/composer/CommandForm'
import { commandBarMachine } from '@src/machines/commandBarMachine'
import type { Command } from '@src/lib/commandTypes'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'
import { modelingMachineCommandConfig } from '@src/lib/commandBarConfigs/modelingCommandConfig'
import { isArray } from '@src/lib/utils'

async function openForm(args: Command['args'], review = true) {
  const onSubmit = vi.fn()
  const command: Command = {
    name: 'Example',
    groupId: 'test',
    needsReview: review,
    operation: deferOperation(onSubmit),
    scopes: GLOBAL_COMMAND_SCOPES,
    args,
  }
  const actor = createActor(commandBarMachine, {
    input: {
      commands: [command],
      wasmInstancePromise: Promise.resolve({} as ModuleType),
    },
  }).start()
  actor.send({ type: 'Open' })
  await act(async () => {
    render(
      <CommandForm
        initial={formContext(actor.getSnapshot().context, command)}
        renderers={[...inputs, pathInput]}
        onClose={() => actor.send({ type: 'Close' })}
      />
    )
  })
  return { actor, onSubmit }
}

it('changes dependent Export fields in place and confirms only the final draft', async () => {
  const config = modelingMachineCommandConfig.Export
  if (!config || isArray(config))
    throw new Error('Expected Export configuration')
  const { actor, onSubmit } = await openForm(config.args)
  const type = await screen.findByRole('combobox', { name: 'Type' })
  expect(screen.getByRole('combobox', { name: 'Storage' })).toHaveDisplayValue(
    'binary'
  )
  fireEvent.change(screen.getByRole('combobox', { name: 'Storage' }), {
    target: { value: '1' },
  })
  fireEvent.change(type, { target: { value: '2' } })
  expect(screen.getByRole('combobox', { name: 'Storage' })).toHaveDisplayValue(
    'binary'
  )
  fireEvent.click(screen.getByRole('button', { name: 'Review' }))
  await screen.findByRole('button', { name: 'Confirm' })
  expect(onSubmit).not.toHaveBeenCalled()
  fireEvent.change(type, { target: { value: '3' } })
  expect(screen.queryByRole('combobox', { name: 'Storage' })).toBeNull()
  expect(screen.getByRole('combobox', { name: /Schema/ })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Review' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }))
  await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce())
  expect(onSubmit.mock.calls[0][0].type).toBe('step')
  expect(onSubmit.mock.calls[0][0].storage).toBeUndefined()
  actor.stop()
})

it('keeps other values when the validator rejects an entry', async () => {
  const { actor, onSubmit } = await openForm(
    {
      name: {
        inputType: 'string',
        required: true,
        validation: async ({ data }) =>
          data.name === 'taken' ? 'Already used' : true,
      },
      copies: { inputType: 'number', required: true },
      enabled: { inputType: 'boolean', required: true, defaultValue: false },
      source: {
        inputType: 'string',
        hidden: true,
        skip: true,
        required: true,
        defaultValue: 'local',
      },
    },
    false
  )
  const name = await screen.findByLabelText('Name')
  fireEvent.change(name, { target: { value: 'taken' } })
  fireEvent.change(screen.getByLabelText('Copies'), { target: { value: '0' } })
  fireEvent.click(screen.getByText('Run'))
  expect(await screen.findByRole('alert')).toHaveTextContent('Already used')
  expect(onSubmit).not.toHaveBeenCalled()
  fireEvent.change(name, { target: { value: 'usable' } })
  fireEvent.click(screen.getByText('Run'))
  await waitFor(() =>
    expect(onSubmit).toHaveBeenCalledWith({
      name: 'usable',
      copies: 0,
      enabled: false,
      source: 'local',
    })
  )
  actor.stop()
})

it('cancels an in-flight submission even if validation eventually succeeds', async () => {
  const validation = Promise.withResolvers<boolean>()
  const { actor, onSubmit } = await openForm(
    {
      name: {
        inputType: 'string',
        required: true,
        defaultValue: 'Part',
        validation: () => validation.promise,
      },
    },
    false
  )
  fireEvent.click(screen.getByRole('button', { name: 'Run' }))
  expect(screen.getByRole('form')).toHaveAttribute('aria-busy', 'true')
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  await act(async () => validation.resolve(true))
  expect(actor.getSnapshot().matches('Closed')).toBe(true)
  expect(onSubmit).not.toHaveBeenCalled()
  actor.stop()
})

it('keeps the selected ZIP and single hidden library through import review', async () => {
  const { actor, onSubmit } = await openForm({
    source: {
      inputType: 'path',
      picker: 'project',
      filters: [],
      required: true,
    },
    libraryId: {
      inputType: 'options',
      prepopulate: true,
      hidden: () => true,
      required: false,
      defaultValue: 'local',
      options: [{ name: 'Local', value: 'local' }],
    },
  })
  const file = new File(['zip'], 'Parts.zip')
  fireEvent.change(screen.getByLabelText('Choose project ZIP'), {
    target: { files: [file] },
  })
  fireEvent.click(screen.getByText('Review'))
  fireEvent.click(await screen.findByText('Confirm'))
  await waitFor(() =>
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        libraryId: 'local',
        source: expect.objectContaining({ kind: 'zip' }),
      })
    )
  )
  actor.stop()
})

it('uses the current option and submits a fixed level without a redundant picker', async () => {
  const { actor, onSubmit } = await openForm(
    {
      level: {
        inputType: 'options',
        required: true,
        skip: true,
        defaultValue: 'user',
        options: [{ name: 'User', value: 'user' }],
      },
      value: {
        inputType: 'options',
        required: true,
        defaultValue: 'system',
        options: ({ argumentsToSubmit }) => [
          { name: 'System', value: 'system' },
          {
            name: 'Dark',
            value: 'dark',
            isCurrent: argumentsToSubmit.level === 'user',
          },
        ],
      },
    },
    false
  )
  const picker = screen.getByRole('combobox')
  expect(picker).toHaveDisplayValue('Dark')
  fireEvent.change(picker, { target: { value: '0' } })
  fireEvent.click(screen.getByRole('button', { name: 'Run' }))
  await waitFor(() =>
    expect(onSubmit).toHaveBeenCalledWith({ level: 'user', value: 'system' })
  )
  actor.stop()
})
