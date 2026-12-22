import type { Setting } from '@src/lib/settings/Setting'
import { SettingsFieldInput } from '@src/lib/settings/components/SettingsFieldInput'
import { createSettings } from '@src/lib/settings/initialSettings'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'

const send = vi.fn()
let context: ReturnType<typeof createSettings>
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({ settings: { send, useSettings: () => context } }),
}))

beforeEach(() => {
  context = createSettings()
  send.mockClear()
})

it('defaults to Subtle and saves the selected shininess for the user', () => {
  render(
    <SettingsFieldInput
      category="app"
      settingName="shininess"
      settingsLevel="user"
      setting={context.app.shininess as Setting<unknown>}
    />
  )
  expect(screen.getByRole('radio', { name: 'Subtle' })).toBeChecked()
  for (const name of ['Flat', 'Polished']) {
    fireEvent.click(screen.getByRole('radio', { name }))
    expect(send).toHaveBeenLastCalledWith({
      type: 'set.app.shininess',
      data: { level: 'user', value: name.toLowerCase() },
    })
  }
})

it('defaults to Zookeeper Green and saves Zoo blue as a user preference', () => {
  render(
    <SettingsFieldInput
      category="app"
      settingName="chatColorScheme"
      settingsLevel="user"
      setting={context.app.chatColorScheme as Setting<unknown>}
    />
  )
  expect(screen.getByRole('radio', { name: 'Zookeeper Green' })).toBeChecked()
  fireEvent.click(screen.getByRole('radio', { name: 'Zoo blue' }))
  expect(send).toHaveBeenCalledWith({
    type: 'set.app.chatColorScheme',
    data: { level: 'user', value: 'blue' },
  })
})
