import { configurationToSettingsPayload } from '@src/lib/settings/settingsUtils'
import { assert, describe, expect, it } from 'vitest'
import { parseSettingsToml, updateSettingsToml } from '@src/lib/settings/toml'

describe('Studio settings TOML', () => {
  it.each([
    ['stream_idle_mode = true', 300000],
    ['stream_idle_mode = false', undefined],
    ['streamIdleMode = "45000"', 45000],
    ['stream_idle_mode = "invalid"', 300000],
    ['stream_idle_mode = 0', 0],
  ] as const)('normalizes legacy idle settings for %s', (line, expected) => {
    const parsed = parseSettingsToml('[settings.app]\n' + line)
    assert(!(parsed instanceof Error))
    expect(configurationToSettingsPayload(parsed).app?.streamIdleMode).toBe(
      expected
    )
  })

  it('resets owned keys without dropping CLI fields or inactive plugins', () => {
    const stored = parseSettingsToml(`
[cli]
format = "json"
[settings.text_editor]
autosave = false
inactive_plugin = 7
[settings.app.appearance]
theme = "dark"
contrast = "high"
`)
    assert(!(stored instanceof Error))
    const saved = updateSettingsToml(
      stored,
      { settings: { text_editor: { text_wrapping: true } } },
      [{ sectionKey: 'text_editor', tomlKey: 'autosave' }],
      'user'
    )
    expect(parseSettingsToml(saved)).toEqual({
      cli: { format: 'json' },
      settings: {
        text_editor: { inactive_plugin: 7, text_wrapping: true },
        app: { appearance: { contrast: 'high' } },
      },
    })
    expect(stored).toMatchObject({
      settings: {
        text_editor: { autosave: false },
        app: { appearance: { theme: 'dark' } },
      },
    })
  })

  it('keeps project identity and foreign fields while clearing overrides', () => {
    const stored = parseSettingsToml(`
default_file = "entry.kcl"
[settings.meta]
id = "existing"
[settings.modeling]
base_unit = "cm"
future_option = 1
`)
    assert(!(stored instanceof Error))
    const saved = updateSettingsToml(
      stored,
      {},
      [{ sectionKey: 'modeling', tomlKey: 'base_unit' }],
      'project'
    )
    expect(parseSettingsToml(saved)).toEqual({
      default_file: 'entry.kcl',
      settings: { meta: { id: 'existing' }, modeling: { future_option: 1 } },
    })
  })
})
