import { cleanup, fireEvent, render, screen } from '@testing-library/react'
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
  'opens an empty search without selecting the label on a single %s click',
  async (target) => {
    const picker = renderPicker()
    const { user, input, select } = picker
    await user.click(picker[target])
    expect(screen.getByRole('listbox')).toBeVisible()
    expect(input).toHaveFocus()
    expect(input).toHaveValue('')
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(0)
    await user.keyboard('cod')
    expect(input).toHaveValue('cod')
    expect(screen.queryByRole('option', { name: 'Feature Tree' })).toBeNull()
    await user.keyboard('{Enter}')
    expect(select).toHaveBeenCalledWith('editor')
    expect(screen.queryByRole('listbox')).toBeNull()
  }
)

it('keeps the caption out of keyboard searches, even after Escape', async () => {
  const { user, input } = renderPicker()
  await user.tab()
  expect(input).toHaveFocus()
  expect(input.selectionStart).toBe(input.selectionEnd)
  await user.keyboard('co')
  expect(input).toHaveValue('co')
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('listbox')).toBeNull()
  expect(input).toHaveAttribute('placeholder', 'Feature Tree')
  await user.keyboard('tree')
  expect(input).toHaveValue('tree')
  await user.keyboard('{Escape}{Tab}')
  expect(input).toHaveValue('Feature Tree')
  expect(input.selectionStart).toBe(input.selectionEnd)
})

it('allows editing a search without automatically selecting it', async () => {
  const { user, input } = renderPicker()
  await user.click(input)
  await user.keyboard('cod')
  await user.click(input)
  expect(input.selectionStart).toBe(input.selectionEnd)
  await user.keyboard('{End}e')
  expect(input).toHaveValue('code')
})

it('reselects only the typed search from the trigger and clears the filter on Escape', async () => {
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
  expect(input).toHaveValue('')
  expect(input).toHaveAttribute('placeholder', 'Feature Tree')
  await user.click(input)
  expect(screen.getAllByRole('option')).toHaveLength(2)
  expect(select).not.toHaveBeenCalled()
})

it.each([
  ['Café', '  CAFE\u0301  '],
  ['Cafe\u0301', 'CAFÉ'],
])('selects an equivalent spelling of %s', async (label, query) => {
  const user = userEvent.setup()
  const select = vi.fn()
  render(
    <SearchablePicker
      label="Project"
      buttonLabel="Choose project"
      placement="inline"
      value="plain"
      options={[
        { id: 'plain', label: 'Cafe' },
        { id: 'accented', label },
      ]}
      onChange={select}
    />
  )
  await user.click(screen.getByRole('combobox'))
  await user.paste(query)
  expect(screen.queryByRole('option', { name: 'Cafe' })).toBeNull()
  await user.click(screen.getByRole('option', { name: label }))
  expect(select).toHaveBeenCalledWith('accented')
})

it('distinguishes same-name Areas by scope in the menu only', async () => {
  const user = userEvent.setup()
  const select = vi.fn()
  render(
    <SearchablePicker
      label="Area"
      buttonLabel="Show areas"
      placement="area"
      value="composer"
      options={[
        { id: 'ttc', label: 'Zookeeper', scope: 'project' },
        { id: 'composer', label: 'Zookeeper', scope: 'global' },
      ]}
      onChange={select}
    />
  )
  expect(screen.getByRole('combobox')).toHaveValue('Zookeeper')
  await user.click(screen.getByRole('button', { name: 'Show areas' }))
  expect(
    screen.getByRole('option', { name: /Zookeeper global/i })
  ).toBeVisible()
  await user.click(screen.getByRole('option', { name: /Zookeeper project/i }))
  expect(select).toHaveBeenCalledWith('ttc')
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
  expect(input).toHaveValue('')
  await user.click(input)
  await user.keyboard('tree')
  expect(input).toHaveValue('tree')
  expect(screen.getByRole('option', { name: 'Feature Tree' })).toBeVisible()
})

it('keeps the clicked option when its destination takes focus', async () => {
  const { user, input, select } = renderPicker()
  render(<button>New Job</button>)
  const next = screen.getByRole('button', { name: 'New Job' })
  select.mockImplementationOnce(() => next.focus())
  await user.click(input)
  fireEvent.click(screen.getByRole('option', { name: 'Code' }))
  expect(select).toHaveBeenCalledExactlyOnceWith('editor')

  await user.click(input)
  await user.keyboard('tree{Enter}')
  expect(select.mock.calls).toEqual([['editor'], ['tree']])
})
