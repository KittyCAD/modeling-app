import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { SearchablePicker } from '@src/lib/searchablePicker/SearchablePicker'

afterEach(cleanup)

function renderPicker() {
  const user = userEvent.setup()
  const select = vi.fn()
  render(
    <SearchablePicker
      label="Area"
      buttonLabel="Show areas"
      value="tree"
      options={[
        { id: 'tree', label: 'Feature Tree', icon: 'model' },
        { id: 'editor', label: 'Code', icon: 'code' },
      ]}
      onChange={select}
    />
  )
  return {
    user,
    select,
    input: screen.getByRole<HTMLInputElement>('combobox', { name: 'Area' }),
    trigger: screen.getByRole('button', { name: 'Show areas' }),
  }
}

it.each(['input', 'trigger'] as const)(
  'opens, focuses and selects the current label on a single %s click',
  async (target) => {
    const picker = renderPicker()
    const { user, input, select } = picker
    await user.click(picker[target])
    expect(screen.getByRole('listbox')).toBeVisible()
    expect(input).toHaveFocus()
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe('Feature Tree'.length)
    await user.keyboard('cod')
    expect(input).toHaveValue('cod')
    expect(screen.queryByRole('option', { name: 'Feature Tree' })).toBeNull()
    await user.keyboard('{Enter}')
    expect(select).toHaveBeenCalledWith('editor')
    expect(screen.queryByRole('listbox')).toBeNull()
  }
)

it('reselects a search on a second click and clears the filter on Escape', async () => {
  const { user, input, trigger, select } = renderPicker()
  await user.click(input)
  await user.keyboard('missing')
  expect(screen.getByRole('status')).toHaveTextContent('No matches')
  await user.click(trigger)
  expect(input).toHaveFocus()
  expect(screen.getByRole('listbox')).toBeVisible()
  await user.keyboard('Code')
  expect(input).toHaveValue('Code')
  await user.keyboard('{Escape}')
  expect(input).toHaveValue('Feature Tree')
  await user.click(input)
  expect(screen.getAllByRole('option')).toHaveLength(2)
  expect(select).not.toHaveBeenCalled()
})

it('keeps filtered options in place until the click selects one', async () => {
  const { user, input, select } = renderPicker()
  await user.click(input)
  await user.keyboard('cod')
  const option = screen.getByRole('option', { name: 'Code' })
  await user.pointer({ target: option, keys: '[MouseLeft>]' })
  expect(screen.queryByRole('option', { name: 'Feature Tree' })).toBeNull()
  await user.pointer('[/MouseLeft]')
  expect(select).toHaveBeenCalledWith('editor')
  expect(screen.queryByRole('listbox')).toBeNull()
})
