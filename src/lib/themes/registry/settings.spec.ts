import { join } from 'node:path'
import { parseAppSettings, serializeConfiguration } from '@src/lang/wasm'
import { loadAndInitialiseWasmInstance } from '@src/lang/wasmUtilsNode'
import {
  configurationToSettingsPayload,
  settingsPayloadToConfiguration,
} from '@src/lib/settings/settingsUtils'
import { Themes } from '@src/lib/theme'
import themes from '@src/lib/themes/registry'
import { settingsFacet } from '@src/registry/contracts/settings'
import { Registry } from 'plankton'
import { expect, it } from 'vitest'

it('preserves installed and unavailable palette IDs alongside dark mode in user TOML', async () => {
  await using registry = new Registry()
  await registry.configure([themes])
  const settings = registry.get(settingsFacet)
  const wasm = await loadAndInitialiseWasmInstance(
    join(process.cwd(), 'public/kcl_wasm_lib_bg.wasm')
  )

  for (const colorPalette of ['blueprint', 'plugin.ocean']) {
    const app = { theme: Themes.Dark, colorPalette }
    const text = serializeConfiguration(
      settingsPayloadToConfiguration({ app }, settings),
      wasm
    )
    if (text instanceof Error) throw text
    const parsed = parseAppSettings(text, wasm)
    if (parsed instanceof Error) throw parsed
    expect(parsed.settings?.app).toMatchObject({
      color_palette: colorPalette,
      appearance: { theme: 'dark' },
    })
    const restored = configurationToSettingsPayload(parsed, settings)
    expect(restored.app).toMatchObject(app)
  }
})

it('omits an unset palette and ignores invalid stored values', async () => {
  await using registry = new Registry()
  await registry.configure([themes])
  const settings = registry.get(settingsFacet)
  const saved = settingsPayloadToConfiguration(
    { app: { theme: Themes.Dark, colorPalette: undefined } },
    settings
  )
  expect(saved.settings?.app).not.toHaveProperty('color_palette')
  for (const value of ['', 42]) {
    const payload = configurationToSettingsPayload(
      { settings: { app: { color_palette: value } } },
      settings
    )
    expect(payload.app?.colorPalette).toBeUndefined()
  }
})
