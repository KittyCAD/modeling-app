import { AllKeybindingsFields } from '@src/lib/settings/components/AllKeybindingsFields'
import {
  createEmptyPersistedKeymap,
  keymapFacet,
} from '@src/registry/contracts/keymap'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

const keymap = {
  persistedKeymap: { value: createEmptyPersistedKeymap() },
  suspendListening: () => vi.fn(),
  savePersistedKeymap: vi.fn().mockResolvedValue(undefined),
}
const registry = {
  observe: (facet: unknown) => ({
    value: facet === keymapFacet ? { items: [] } : [],
  }),
  optional: () => keymap,
}
vi.mock('@src/lib/boot', () => ({ useApp: () => ({ registry }) }))
vi.mock('@src/lib/settings/SettingsNavigation', () => ({
  useSettingsNavigation: () => ({ section: {} }),
}))

it('reveals the new shortcut after scrolling without losing a draft', () => {
  keymap.savePersistedKeymap.mockClear()
  render(<AllKeybindingsFields />)
  const list = screen.getByRole('table').parentElement
  if (!list) throw new Error('Missing shortcut list')
  const add = screen.getByRole('button', { name: /Add keybinding/ })
  list.scrollTop = 600
  list.scrollLeft = 120
  fireEvent.click(add)
  expect(list.scrollTop).toBe(0)
  expect(list.scrollLeft).toBe(0)
  const title = screen.getByPlaceholderText('Title')
  expect(title).toHaveFocus()
  fireEvent.change(title, { target: { value: 'View jig' } })
  list.scrollTop = 600
  fireEvent.click(add)
  expect(list.scrollTop).toBe(0)
  expect(screen.getByPlaceholderText('Title')).toHaveValue('View jig')
  fireEvent.click(screen.getByRole('button', { name: 'Cancel new keybinding' }))
  expect(screen.queryByPlaceholderText('Title')).toBeNull()
  expect(keymap.savePersistedKeymap).not.toHaveBeenCalled()
})

it('keeps the new keybinding editable until nested null is removed', () => {
  render(<AllKeybindingsFields />)
  fireEvent.click(screen.getByRole('button', { name: /Add keybinding/ }))
  const save = screen.getByRole('button', { name: 'Save keybinding' })
  fireEvent.click(save)
  expect(screen.getByText('Action is required.')).toBeVisible()
  fireEvent.change(screen.getByPlaceholderText('Title'), {
    target: { value: 'Jig' },
  })
  expect(screen.getByText('Action is required.')).toBeVisible()
  fireEvent.change(screen.getByPlaceholderText('command.id'), {
    target: { value: 'example.open' },
  })
  expect(screen.queryByText('Action is required.')).toBeNull()
  fireEvent.click(save)
  expect(screen.getByText('Keystrokes are required.')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: /Click to record/ }))
  fireEvent.keyDown(window, { key: 'F10', code: 'F10' })

  const args = screen.getByPlaceholderText('{"tab":"project"}')
  expect(screen.queryByText('Keystrokes are required.')).toBeNull()
  fireEvent.change(args, { target: { value: '{"tabs":[0,null]}' } })
  fireEvent.click(save)
  expect(
    screen.getByText('Keybinding arguments cannot contain null.')
  ).toBeVisible()
  expect(keymap.savePersistedKeymap).not.toHaveBeenCalled()

  fireEvent.change(args, { target: { value: '{"tab":' } })
  expect(
    screen.queryByText('Keybinding arguments cannot contain null.')
  ).toBeNull()
  expect(screen.getByText('Arguments must be valid JSON.')).toBeVisible()
  fireEvent.click(save)
  expect(keymap.savePersistedKeymap).not.toHaveBeenCalled()
  fireEvent.change(args, { target: { value: '' } })
  expect(screen.queryByText('Arguments must be valid JSON.')).toBeNull()
  fireEvent.change(args, { target: { value: '0' } })
  expect(
    screen.queryByText('Keybinding arguments cannot contain null.')
  ).toBeNull()
  fireEvent.click(save)
  expect(keymap.savePersistedKeymap).toHaveBeenCalledExactlyOnceWith({
    ...createEmptyPersistedKeymap(),
    bindings: [
      {
        command: 'example.open',
        title: 'Jig',
        keystrokes: ['f10'],
        arguments: 0,
      },
    ],
  })
})
