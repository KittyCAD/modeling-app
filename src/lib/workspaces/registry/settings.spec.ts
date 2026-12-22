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
    scopes: ['global', 'project', 'file'] as const,
    layout: area('files', 'project'),
  }
  const text = serializeConfiguration(
    settingsPayloadToConfiguration(
      {
        layout: {
          workspaces: [workspace],
          paneOpenBehavior: 'single',
          startupWorkspace: 'libraries',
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
    workspaces: [workspace],
    paneOpenBehavior: 'single',
    startupWorkspace: 'libraries',
  })
})
