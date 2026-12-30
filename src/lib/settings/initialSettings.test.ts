import { createSettings } from '@src/lib/settings/initialSettings'
import type { Setting } from '@src/lib/settings/Setting'
import { shouldShowSettingInput } from '@src/lib/settings/settingsUtils'
import { Themes } from '@src/lib/theme'
import { describe, expect, it } from 'vitest'

describe('renderer settings', () => {
  it('shows the same controls for both renderers and keeps both preferences', () => {
    const settings = createSettings()
    const { useLocalRenderer, viewportRendering, enableSSAO } =
      settings.modeling
    viewportRendering.user = 'retrocad'
    enableSSAO.user = false

    for (const local of [true, false, true]) {
      useLocalRenderer.user = local
      expect(
        shouldShowSettingInput(
          viewportRendering as Setting<unknown>,
          'user',
          settings
        )
      ).toBe(true)
      expect(
        shouldShowSettingInput(enableSSAO as Setting<unknown>, 'user', settings)
      ).toBe(true)
      expect(enableSSAO.isEnabled(settings)).toBe(false)
      expect(
        shouldShowSettingInput(
          enableSSAO as Setting<unknown>,
          'project',
          settings
        )
      ).toBe(false)
      expect(viewportRendering.current).toBe('retrocad')
      expect(enableSSAO.current).toBe(false)
    }
    useLocalRenderer.user = false
    viewportRendering.user = 'default'
    expect(enableSSAO.isEnabled(settings)).toBe(true)
  })
})

it('marks the effective theme as current in Commands', () => {
  const settings = createSettings()
  const theme = settings.app.theme
  const config = theme.commandConfig
  if (config?.inputType !== 'options' || typeof config.options !== 'function') {
    throw new Error('Missing theme command options')
  }
  const options = config.options
  const current = () =>
    options({ argumentsToSubmit: { level: 'user' } }, settings)
      .filter((option) => option.isCurrent)
      .map((option) => option.value)

  expect(current()).toEqual([Themes.System])
  theme.user = Themes.Dark
  expect(current()).toEqual([Themes.Dark])
  theme.user = Themes.Light
  expect(current()).toEqual([Themes.Light])
  theme.user = undefined
  expect(current()).toEqual([Themes.System])
})

it('marks only the active mouse controls as current in Commands', () => {
  const settings = createSettings()
  const controls = settings.modeling.mouseControls
  const config = controls.commandConfig
  if (config?.inputType !== 'options' || typeof config.options !== 'function')
    throw new Error('Missing mouse control options')
  const options = config.options
  const current = () =>
    options({ argumentsToSubmit: { level: 'user' } }, settings)
      .filter((option) => option.isCurrent)
      .map((option) => option.value)
  expect(current()).toEqual([controls.default])
  const other = options(
    { argumentsToSubmit: { level: 'user' } },
    settings
  ).find((option) => !option.isCurrent)
  if (!other) throw new Error('Expected another mouse control scheme')
  controls.user = other.value
  expect(current()).toEqual([other.value])
})

describe('layout setting commands', () => {
  it('defaults the pane behavior command to the current preference', () => {
    const settings = createSettings()
    const preference = settings.layout.paneOpenBehavior
    const config = preference.commandConfig
    if (config?.inputType !== 'options') {
      throw new Error('Missing pane behavior options command')
    }
    const getDefault = config.defaultValueFromContext
    if (!getDefault) throw new Error('Missing pane behavior command default')

    expect(getDefault(settings)).toBe('multiple')

    preference.user = 'single'
    expect(getDefault(settings)).toBe('single')

    preference.user = undefined
    expect(getDefault(settings)).toBe('multiple')
  })
})
