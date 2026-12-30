import { AllKeybindingsFields } from '@src/lib/settings/components/AllKeybindingsFields'
import {
  KEYMAP_SCHEMA_VERSION,
  keymapFacet,
  normalizePersistedKeymap,
  type PersistedKeymap,
} from '@src/registry/contracts/keymap'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

const registry = {
  observe: (facet: unknown) => ({
    value: facet === keymapFacet ? { items: [] } : [],
  }),
  optional: vi.fn(),
}
vi.mock('@src/lib/boot', () => ({ useApp: () => ({ registry }) }))
vi.mock('@src/lib/settings/SettingsNavigation', () => ({
  useSettingsNavigation: () => ({ section: {} }),
}))

afterEach(() => {
  cleanup()
  registry.optional.mockReset()
})

it('keeps a shortcut draft on its row after an earlier deletion', () => {
  const persistedKeymap = {
    value: normalizePersistedKeymap({
      version: KEYMAP_SCHEMA_VERSION,
      bindings: ['Amber', 'Blue', 'Coral'].map((title, index) => ({
        command: 'example.open',
        title,
        arguments: { id: index + 1 },
        keystrokes: [title[0].toLowerCase()],
      })),
    }),
  }
  registry.optional.mockReturnValue({
    persistedKeymap,
    suspendListening: () => vi.fn(),
    savePersistedKeymap: async (next: PersistedKeymap) => {
      persistedKeymap.value = normalizePersistedKeymap(next)
    },
  })
  const { rerender } = render(<AllKeybindingsFields />)
  const row = (name: RegExp) => within(screen.getByRole('row', { name }))

  fireEvent.click(row(/Blue/).getByRole('button', { name: 'B' }))
  fireEvent.keyDown(window, { key: 'v' })
  fireEvent.click(row(/Amber/).getByLabelText('Delete user keybinding'))
  rerender(<AllKeybindingsFields />)

  expect(screen.queryByText('Amber')).toBeNull()
  expect(row(/Blue/).getByText('V')).toBeVisible()
  expect(row(/Blue/).getByLabelText('Save keybinding')).toBeVisible()
  expect(row(/Coral/).getByText('C')).toBeVisible()
})
