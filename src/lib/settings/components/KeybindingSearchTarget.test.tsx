import { AllKeybindingsFields } from '@src/lib/settings/components/AllKeybindingsFields'
import {
  KEYMAP_SCHEMA_VERSION,
  keymapFacet,
} from '@src/registry/contracts/keymap'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

const select = vi.fn()
const bindings = ['Amber', 'Blue', 'Coral'].map((title, id) => ({
  command: 'demo.open',
  title,
  arguments: { id },
  keystrokes: [title[0].toLowerCase()],
}))
const registry = {
  optional: () => ({
    persistedKeymap: { value: { version: KEYMAP_SCHEMA_VERSION, bindings } },
    savePersistedKeymap: () => Promise.resolve(),
  }),
  observe: (facet: unknown) => ({
    value: facet === keymapFacet ? { items: [] } : [],
  }),
}
vi.mock('@src/lib/boot', () => ({ useApp: () => ({ registry }) }))
vi.mock('@src/lib/settings/SettingsNavigation', () => ({
  useSettingsNavigation: () => ({
    section: { tab: 'keybindings', target: 'user.1.demo.open' },
    select,
  }),
}))

afterEach(() => {
  cleanup()
  select.mockClear()
})

it.each([
  { name: /Amber/, target: 'user.0.demo.open' },
  { name: /Blue/, target: undefined },
])('updates the search target after deleting $name', ({ name, target }) => {
  render(<AllKeybindingsFields />)
  const row = screen.getByRole('row', { name })
  fireEvent.click(within(row).getByLabelText('Delete user keybinding'))

  expect(select).toHaveBeenCalledExactlyOnceWith({ tab: 'keybindings', target })
})
