import { join } from 'node:path'
import { parseAppSettings, serializeConfiguration } from '@src/lang/wasm'
import { loadAndInitialiseWasmInstance } from '@src/lang/wasmUtilsNode'
import {
  configurationToSettingsPayload,
  settingsPayloadToConfiguration,
} from '@src/lib/settings/settingsUtils'
import { area } from '@src/lib/workspaces/presets'
import { workspaceSettings } from '@src/lib/workspaces/registry/settings'
import { it, expect } from 'vitest'

it('stores personal Workspace definitions alongside existing layout preferences in user TOML', async () => {
  const wasm = await loadAndInitialiseWasmInstance(
    join(process.cwd(), 'public/kcl_wasm_lib_bg.wasm')
  )
  const workspace = {
    id: 'user.global.reading',
    label: 'Reading',
    defaultScope: 'global' as const,
    defaultVersion: 1,
    scopes: ['global', 'project'] as const,
    layout: area('files', 'project'),
  }
  const text = serializeConfiguration(
    settingsPayloadToConfiguration(
      {
        layout: {
          workspaces: [workspace],
          startupWorkspace: workspace.id,
          paneOpenBehavior: 'single',
        },
      },
      workspaceSettings
    ),
    wasm
  )
  if (text instanceof Error) throw text
  expect(text).toContain('[settings.layout]')
  const parsed = parseAppSettings(text, wasm)
  if (parsed instanceof Error) throw parsed
  expect(
    configurationToSettingsPayload(parsed, workspaceSettings).layout
  ).toMatchObject({
    startupWorkspace: workspace.id,
    workspaces: [workspace],
    paneOpenBehavior: 'single',
  })
})

it('omits Automatic from user TOML and preserves unknown workspace IDs', () => {
  const binding = workspaceSettings.layout.startupWorkspace.userToml
  expect(binding.fromToml(undefined)).toBeUndefined()
  expect(binding.fromToml('')).toBeUndefined()
  expect(binding.fromToml(42)).toBeUndefined()
  expect(binding.fromToml('plugin.reports')).toBe('plugin.reports')
  expect(binding.toToml(undefined)).toBeUndefined()
  const saved = settingsPayloadToConfiguration(
    { layout: { startupWorkspace: undefined, paneOpenBehavior: 'single' } },
    workspaceSettings
  )
  expect(saved.settings?.layout).not.toHaveProperty('startup_workspace')
})
