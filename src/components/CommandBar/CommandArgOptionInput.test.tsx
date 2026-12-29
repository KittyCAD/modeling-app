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

const width = { name: 'Width', value: 0 }
const disabledWidth = { ...width, disabled: true }

it.each([
  { reason: 'no options', options: [] },
  { reason: 'no matches', options: [width], query: 'zzzz' },
  { reason: 'a disabled selection', options: [disabledWidth] },
  {
    reason: 'a newly disabled selection',
    options: [width],
    refresh: [disabledWidth],
  },
])('ignores Continue and Enter with $reason', ({ options, query, refresh }) => {
  const onSubmit = vi.fn()
  const picker = (choices = options) => (
    <CommandArgOptionInput
      arg={{ inputType: 'options', required: true, options: choices }}
      argName="Name"
      stepBack={vi.fn()}
      onSubmit={onSubmit}
    />
  )
  const view = render(picker())
  const input = screen.getByRole('combobox')
  if (query) fireEvent.change(input, { target: { value: query } })
  if (refresh) view.rerender(picker(refresh))

  using errors = vi.spyOn(console, 'error')
  fireEvent.submit(input)
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(errors).not.toHaveBeenCalled()
  expect(onSubmit).not.toHaveBeenCalled()
})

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
  fireEvent.submit(screen.getByRole('combobox'))
  expect(onSubmit.mock.calls[0]?.[0]).toBe(choices[0].value)

  const parameter = screen.getByRole('option', {
    name: 'myParameter001',
  })
  fireEvent.mouseDown(parameter)
  fireEvent.click(parameter)
  expect(onSubmit).toHaveBeenCalledWith(choices[2].value)
})
