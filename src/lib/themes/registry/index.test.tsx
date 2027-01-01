import { signal } from '@preact/signals-core'
import { createSettings } from '@src/lib/settings/initialSettings'
import { availableCategories } from '@src/lib/settings/preferences'
import { Themes } from '@src/lib/theme'
import themes from '@src/lib/themes/registry'
import {
  colorPalettesFacet,
  defaultPalette,
  resolvePalette,
} from '@src/lib/themes/registry/contract'
import { builtInPalettes } from '@src/lib/themes/registry/palettes'
import {
  type SettingsRegistryService,
  settingsFacet,
  settingsService,
} from '@src/registry/contracts/settings'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { contribute, provide, Registry, slot } from 'plankton'
import { afterEach, expect, it, vi } from 'vitest'
import { createActor, createMachine } from 'xstate'

const style = document.documentElement.style
const key = '--theme-panel'
const [blueprint, sandstone] = builtInPalettes

afterEach(() => {
  style.removeProperty(key)
})

it('reserves Default and offers a duplicate ID only at its highest precedence', async () => {
  await using registry = new Registry()
  const override = { ...sandstone, id: blueprint.id }
  await registry.configure([
    themes,
    contribute(colorPalettesFacet, () => override, { precedence: 'high' }),
    contribute(colorPalettesFacet, () => ({ ...blueprint, id: 'default' })),
  ])
  const palettes = registry.get(colorPalettesFacet)
  expect(palettes.get(blueprint.id)).toBe(override)
  expect(palettes.get('default')).toBe(defaultPalette)
})

it('switches the entire workspace and restores the user mode after a dark palette', async () => {
  await using registry = new Registry()
  await registry.configure([themes])
  const current = signal(createSettings(registry.get(settingsFacet)))
  await registry.configure([
    themes,
    provide(settingsService, { current } as SettingsRegistryService),
  ])
  const { colorPalette, theme } = current.value.app
  theme.user = Themes.Light
  colorPalette.user = 'kimbie-dark'
  expect(theme.current).toBe(Themes.Dark)
  expect(theme.user).toBe(Themes.Light)
  expect(style.getPropertyValue('--theme-panel')).toBe('#362712')
  expect(style.getPropertyValue('--theme-editor')).toBe('#221a0f')
  expect(style.getPropertyValue('--theme-number')).toBe('#f79a32')

  colorPalette.user = 'pitch-black'
  for (const role of ['panel', 'editor', 'canvas', 'frame']) {
    expect(style.getPropertyValue(`--theme-${role}`)).toBe('#000000')
  }
  colorPalette.user = 'bubble-gum-pop'
  expect(theme.current).toBe(Themes.Light)
  expect(style.getPropertyValue('--theme-canvas')).toBe('#ffaed7')
  theme.user = Themes.Dark
  expect(style.getPropertyValue('--theme-canvas')).toBe('#92285b')

  colorPalette.user = 'default'
  expect(document.documentElement.dataset.colorPalette).toBeUndefined()
  for (const key of [
    '--theme-canvas',
    '--theme-comment',
    '--_primary',
    '--_chalkboard-100',
  ]) {
    expect(style.getPropertyValue(key)).toBe('')
  }
})

it('keeps the user palette independent of light/dark mode and restores prior styles', async () => {
  style.setProperty(key, '95% 0 0', 'important')
  const registry = new Registry()
  await registry.configure([themes])
  const current = signal(createSettings(registry.get(settingsFacet)))
  const setting = current.value.app.colorPalette
  try {
    await registry.configure([
      themes,
      provide(settingsService, { current } as SettingsRegistryService),
    ])
    const fields = (level: 'user' | 'project') =>
      availableCategories(current.value, level, () => true)
        .find(({ name }) => name === 'app')
        ?.fields.map(([name]) => name) ?? []
    expect(fields('user').slice(0, 2)).toEqual(['theme', 'colorPalette'])
    expect(fields('project')).not.toContain('colorPalette')
    expect(style.getPropertyValue(key)).toBe('95% 0 0')
    setting.user = blueprint.id
    expect(style.getPropertyValue(key)).toBe(
      resolvePalette(blueprint, Themes.Light).colors?.panel
    )
    expect(current.value.app.theme.current).toBe(Themes.System)
    current.value.app.theme.user = Themes.Dark
    expect(style.getPropertyValue(key)).toBe(
      resolvePalette(blueprint, Themes.Dark).colors?.panel
    )
    setting.user = undefined
    expect(style.getPropertyPriority(key)).toBe('important')
    setting.user = sandstone.id
    expect(style.getPropertyValue(key)).toBe(
      resolvePalette(sandstone, Themes.Dark).colors?.panel
    )
  } finally {
    await registry.dispose()
  }
  setting.user = blueprint.id
  expect(style.getPropertyValue(key)).toBe('95% 0 0')
  expect(style.getPropertyPriority(key)).toBe('important')
})

it('updates the picker, Commands and interface when a selected contribution leaves and returns', async () => {
  await using registry = new Registry()
  const plugin = slot([])
  await registry.configure([themes, plugin])
  const settings = createSettings(registry.get(settingsFacet))
  const current = signal(settings)
  const actor = createActor(
    createMachine({
      initial: 'loadingUser',
      states: { loadingUser: { on: { loaded: 'idle' } }, idle: {} },
    })
  ).start()
  await registry.configure([
    themes,
    plugin,
    provide(settingsService, {
      current,
      actor,
    } as unknown as SettingsRegistryService),
  ])
  const setting = settings.app.colorPalette
  const Picker = setting.Component
  const config = setting.commandConfig
  if (
    !Picker ||
    config?.inputType !== 'options' ||
    typeof config.options !== 'function'
  ) {
    throw new Error('Missing palette options')
  }
  const options = config.options
  const selected = () =>
    options({ argumentsToSubmit: { level: 'user' } }, settings)
      .filter((option) => option.isCurrent)
      .map((option) => option.value)
  const ocean = { ...blueprint, id: 'plugin.ocean', label: 'Ocean' }
  const install = () =>
    registry.replace(plugin, [contribute(colorPalettesFacet, () => ocean)])
  setting.user = ocean.id
  const updateValue = vi.fn()
  const view = render(
    <Picker
      registry={registry}
      settingsContext={settings}
      settingsLevel="user"
      category="app"
      settingName="colorPalette"
      value={setting.current}
      updateValue={updateValue}
    />
  )
  expect(screen.getByText(/unavailable/)).toBeVisible()
  expect(screen.getByRole('radio', { name: 'Default' })).toBeDisabled()
  act(() => actor.send({ type: 'loaded' }))
  expect(screen.getByRole('radio', { name: 'Default' })).toBeEnabled()
  expect(selected()).toEqual(['default'])
  await act(install)
  expect(screen.getByRole('radio', { name: 'Ocean' })).toBeChecked()
  expect(selected()).toEqual([ocean.id])
  expect(style.getPropertyValue(key)).toBe(
    resolvePalette(ocean, Themes.Light).colors?.panel
  )
  await act(() => registry.replace(plugin, []))
  expect(screen.queryByRole('radio', { name: 'Ocean' })).toBeNull()
  expect(style.getPropertyValue(key)).toBe('')
  expect(selected()).toEqual(['default'])
  expect(setting.user).toBe(ocean.id)
  await act(install)
  expect(style.getPropertyValue(key)).toBe(
    resolvePalette(ocean, Themes.Light).colors?.panel
  )
  fireEvent.click(screen.getByRole('radio', { name: 'Sandstone' }))
  expect(updateValue).toHaveBeenCalledWith('sandstone')
  view.unmount()
  actor.stop()
})
