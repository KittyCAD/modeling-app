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

it('keeps the new keybinding editable until nested null is removed', () => {
  render(<AllKeybindingsFields />)
  fireEvent.click(screen.getByRole('button', { name: /Add keybinding/ }))
  fireEvent.change(screen.getByPlaceholderText('command.id'), {
    target: { value: 'example.open' },
  })
  fireEvent.click(screen.getByRole('button', { name: /Click to record/ }))
  fireEvent.keyDown(window, { key: 'F10', code: 'F10' })

  const args = screen.getByPlaceholderText('{"tab":"project"}')
  const save = screen.getByRole('button', { name: 'Save keybinding' })
  fireEvent.change(args, { target: { value: '{"tabs":[0,null]}' } })
  fireEvent.click(save)
  expect(
    screen.getByText('Keybinding arguments cannot contain null.')
  ).toBeVisible()
  expect(keymap.savePersistedKeymap).not.toHaveBeenCalled()

  fireEvent.change(args, { target: { value: '0' } })
  fireEvent.click(save)
  expect(keymap.savePersistedKeymap).toHaveBeenCalledExactlyOnceWith({
    ...createEmptyPersistedKeymap(),
    bindings: [{ command: 'example.open', keystrokes: ['f10'], arguments: 0 }],
  })
})
