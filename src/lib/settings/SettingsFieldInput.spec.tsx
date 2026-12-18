import type { Setting } from '@src/lib/settings/Setting'
import { SettingsFieldInput } from '@src/components/Settings/SettingsFieldInput'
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

it('shows the inherited theme and sends the same user setting from a radio', () => {
  render(
    <SettingsFieldInput
      category="app"
      settingName="theme"
      settingsLevel="user"
      setting={context.app.theme as Setting<unknown>}
    />
  )
  expect(screen.getAllByRole('radio')).toHaveLength(3)
  expect(screen.getByRole('radio', { name: /system/i })).toBeChecked()
  fireEvent.click(screen.getByRole('radio', { name: /light/i }))
  expect(send).toHaveBeenCalledWith({
    type: 'set.app.theme',
    data: { level: 'user', value: 'light' },
  })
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

it('disables the radios when the setting is disabled', () => {
  vi.spyOn(context.modeling.viewportRendering, 'isEnabled').mockReturnValue(
    false
  )
  render(
    <SettingsFieldInput
      category="modeling"
      settingName="viewportRendering"
      settingsLevel="user"
      setting={context.modeling.viewportRendering as Setting<unknown>}
    />
  )
  for (const radio of screen.getAllByRole('radio')) expect(radio).toBeDisabled()
})

it('keeps longer lists as selects and preserves the project scope', () => {
  render(
    <SettingsFieldInput
      category="modeling"
      settingName="defaultUnit"
      settingsLevel="project"
      setting={context.modeling.defaultUnit as Setting<unknown>}
    />
  )
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'ft' } })
  expect(send).toHaveBeenCalledWith({
    type: 'set.modeling.defaultUnit',
    data: { level: 'project', value: 'ft' },
  })
})
