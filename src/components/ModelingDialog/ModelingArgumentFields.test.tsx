import type { ComponentProps } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { ModelingArgumentFields } from '@src/components/ModelingDialog/ModelingArgumentFields'
import { DialogSelectionListView } from '@src/components/ModelingDialog/DialogSelectionListView'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import type { DialogField } from '@src/components/ModelingDialog/arguments'
import type { Selections } from '@src/machines/modelingSharedTypes'

const profiles: DialogField = {
  name: 'profiles',
  required: true,
  arg: {
    inputType: 'selection',
    displayName: 'Profiles',
    required: true,
    multiple: true,
    selectionTypes: ['plane'],
  },
}
const fields: DialogField[] = [
  profiles,
  {
    name: 'length',
    required: true,
    arg: { inputType: 'number', required: true },
  },
]
const picked: Selections = {
  graphSelections: [],
  otherSelections: [
    { name: 'XY', id: 'xy-plane' },
    { name: 'YZ', id: 'yz-plane' },
  ],
}

function setup(
  submittedValues: Record<string, unknown> = {},
  dialogFields = fields
) {
  const update = vi.fn(),
    select = vi.fn(),
    focus = vi.fn()
  const props: ComponentProps<typeof ModelingArgumentFields> = {
    fields: dialogFields,
    context: {
      selectedCommand: undefined,
      argDefaultValues: submittedValues,
      argumentsToSubmit: { profiles: picked, length: 5, ...submittedValues },
    },
    submittedValues,
    settings: createTestSettings(),
    wasmPromise: new Promise(() => {}),
    selection: {
      selectionRanges: picked,
      activeName: 'profiles',
      update,
      select,
      focus,
    },
    save: vi.fn(),
    updateValidation: vi.fn(),
    firstFieldName: 'profiles',
    renderSelectionList: (selectionRanges, onChange) => (
      <DialogSelectionListView
        state={{ status: 'ready', references: [] }}
        selectionRanges={selectionRanges}
        onChange={onChange}
      />
    ),
  }
  const view = render(<ModelingArgumentFields {...props} />)
  return { update, select, focus, props, ...view }
}

it('focuses the first selection field and restores it after removing one of several picks', () => {
  const { update, select, focus } = setup()
  const button = screen.getByRole('button', { name: 'Select Profiles' })
  expect(button).toHaveFocus()
  expect(focus).toHaveBeenCalledWith('profiles', profiles.arg)
  fireEvent.click(button)
  expect(select).toHaveBeenCalledWith('profiles', profiles.arg)
  screen.getByRole('textbox', { name: /Length/ }).focus()
  fireEvent.click(
    screen.getAllByRole('button', {
      name: /Remove Selection from selection/,
    })[1]
  )
  expect(update).toHaveBeenCalledWith('profiles', {
    graphSelections: [],
    otherSelections: [{ name: 'XY', id: 'xy-plane' }],
  })
  expect(button).toHaveFocus()
})

it('retains the legacy restriction on editing a command selection', () => {
  const { update, select } = setup({ nodeToEdit: {} })
  const button = screen.getByRole('button', { name: 'Select Profiles' })
  expect(button).toBeDisabled()
  fireEvent.click(button)
  expect(select).not.toHaveBeenCalled()
  expect(
    screen.queryByRole('button', { name: /Remove/ })
  ).not.toBeInTheDocument()
  expect(update).not.toHaveBeenCalled()
})

it('restores a boolean expression when switching back to its evaluated value', () => {
  const flag = {
    valueText: 'enabled',
    valueCalculated: 'false',
    valueAst: { type: 'Name' },
  }
  const { props, rerender } = setup({ global: flag }, [
    {
      name: 'global',
      required: false,
      arg: { inputType: 'boolean', required: false },
    },
  ])
  const input = screen.getByRole('combobox')
  expect(input).toHaveDisplayValue('Off')
  fireEvent.change(input, { target: { value: '0' } })
  expect(props.save).toHaveBeenLastCalledWith('global', true)
  rerender(
    <ModelingArgumentFields
      {...props}
      context={{ ...props.context, argumentsToSubmit: { global: true } }}
    />
  )
  fireEvent.change(input, { target: { value: '1' } })
  expect(props.save).toHaveBeenLastCalledWith('global', flag)
  fireEvent.change(input, { target: { value: '' } })
  expect(props.save).toHaveBeenLastCalledWith('global', undefined)
})
