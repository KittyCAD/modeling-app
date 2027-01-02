import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ context: { argumentsToSubmit: {} } }))

vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    commands: {
      useState: () => ({ context: mocks.context }),
    },
  }),
}))

import CommandArgOptionInput from '@src/components/CommandBar/CommandArgOptionInput'
import { evaluateCommandBarArg } from '@src/components/CommandBar/utils'

it('filters identically named projects by library and submits the selected project ID', async () => {
  const onSubmit = vi.fn()
  await act(async () => {
    render(
      <CommandArgOptionInput
        arg={{
          inputType: 'options',
          required: true,
          options: [
            {
              name: 'Another project',
              description: 'Personal Cloud',
              value: 'other',
            },
            { name: 'Bracket', description: 'Local Projects', value: 'local' },
            {
              name: 'Bracket',
              description: 'Client Projects',
              value: 'client',
            },
            { name: 'Bracket', description: 'Personal Cloud', value: 'cloud' },
          ],
        }}
        argName="Project"
        stepBack={vi.fn()}
        onSubmit={onSubmit}
      />
    )
  })
  expect(screen.getAllByRole('option')).toHaveLength(4)
  fireEvent.change(screen.getByRole('combobox'), {
    target: { value: 'Client Projects' },
  })
  expect(screen.getAllByRole('option')).toHaveLength(1)
  const option = screen.getByRole('option', { name: 'Bracket Client Projects' })
  fireEvent.mouseDown(option)
  fireEvent.click(option)
  expect(onSubmit).toHaveBeenCalledWith('client')
})

it('keeps boolean choices distinct when their options are recalculated', async () => {
  const onSubmit = vi.fn()
  const arg = {
    inputType: 'options' as const,
    required: true,
    options: () => [
      { name: 'On', value: true },
      { name: 'Off', value: false },
    ],
  }
  const input = () => (
    <CommandArgOptionInput
      arg={arg}
      argName="value"
      stepBack={vi.fn()}
      onSubmit={onSubmit}
    />
  )
  const view = render(input())
  for (const label of ['On', 'Off', 'On']) {
    fireEvent.change(screen.getByRole('combobox'), { target: { value: label } })
    mocks.context = { argumentsToSubmit: {} }
    view.rerender(input())
    const option = screen.getByRole('option', { name: label })
    fireEvent.mouseDown(option)
    fireEvent.click(option)
    expect(onSubmit).toHaveBeenLastCalledWith(label === 'On')
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '' } })
    expect(
      screen.getAllByRole('option').map((option) => option.textContent)
    ).toEqual(['On', 'Off'])
  }
})

it('keeps object-valued parameter choices unique across option refreshes', async () => {
  const names = ['a', 'b', 'myParameter001', 'theta']
  const options = () =>
    names.map((name) => ({ name, value: { parameter: name } }))
  let choices = options()
  const onSubmit = vi.fn()
  const input = () => (
    <CommandArgOptionInput
      arg={{ inputType: 'options', required: true, options: choices }}
      argName="Name"
      stepBack={vi.fn()}
      onSubmit={onSubmit}
    />
  )
  const view = render(input())
  for (let i = 0; i < 3; i++) {
    choices = options()
    view.rerender(input())
    expect(screen.getAllByRole('option')).toHaveLength(names.length)
    for (const name of names)
      expect(screen.getByRole('option', { name })).toBeVisible()
  }
  const parameter = screen.getByRole('option', {
    name: 'myParameter001',
  })
  fireEvent.mouseDown(parameter)
  fireEvent.click(parameter)
  expect(onSubmit).toHaveBeenCalledWith(choices[2].value)
})

it('restores the KCL expression when a switch is edited twice before submit', async () => {
  const ccw = {
    valueText: 'enabled',
    valueCalculated: 'false',
    valueAst: { type: 'Name' },
  }
  const argDefaultValues = { ccw }
  const arg = {
    inputType: 'boolean' as const,
    displayName: 'CounterClockWise',
    required: false,
  }
  const onSubmit = vi.fn()
  const open = async (current: unknown) => {
    const context = { argDefaultValues, argumentsToSubmit: { ccw: current } }
    mocks.context = context
    const view = render(
      <CommandArgOptionInput
        arg={arg}
        argName="ccw"
        stepBack={vi.fn()}
        onSubmit={onSubmit}
      />
    )
    const input = screen.getByRole('combobox', { name: arg.displayName })
    expect(input).toHaveAttribute('placeholder', current === ccw ? 'Off' : 'On')
    const option = await screen.findByRole('option', {
      name: current === ccw ? 'On' : 'Off',
    })
    fireEvent.mouseDown(option)
    fireEvent.click(option)
    view.unmount()
  }
  await open(ccw)
  expect(evaluateCommandBarArg('ccw', arg, mocks.context).value).toBe(false)
  expect(onSubmit).toHaveBeenLastCalledWith(true)
  await open(true)
  expect(onSubmit).toHaveBeenLastCalledWith(ccw)
  mocks.context = { argumentsToSubmit: {} }
})
