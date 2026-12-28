import { Registry, provide } from 'plankton'
import { signal } from '@preact/signals-core'
import { expect, it } from 'vitest'
import {
  settingsService,
  type SettingsRegistryService,
} from '@src/lib/settings/registry/contract'
import { createSettings } from '@src/lib/settings/initialSettings'
import { Themes } from '@src/lib/theme'
import appearance from '@src/lib/appearance/registry'

it('follows theme changes until the appearance extension is removed', async () => {
  const registry = new Registry()
  const settings = createSettings()
  const before = document.body.classList.contains('dark')
  try {
    await registry.configure([
      appearance,
      provide(settingsService, {
        current: signal(settings),
      } as unknown as SettingsRegistryService),
    ])
    settings.app.theme.user = Themes.Dark
    expect(document.body.classList.contains('dark')).toBe(true)
    settings.app.theme.user = Themes.Light
    expect(document.body.classList.contains('dark')).toBe(false)
    await registry.configure([])
    settings.app.theme.user = before ? Themes.Light : Themes.Dark
    expect(document.body.classList.contains('dark')).toBe(before)
  } finally {
    await registry.dispose()
  }
})
