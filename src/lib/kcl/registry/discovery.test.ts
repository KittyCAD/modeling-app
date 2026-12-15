import { UserFeaturesTransition } from '@src/machines/userFeaturesMachine'
import { userFeaturesExtension } from '@src/registry/extensions/userFeatures'
import { userFeaturesService } from '@src/registry/contracts/userFeatures'
import * as platform from '@src/lib/isDesktop'
import { settingsFacet } from '@src/registry/contracts/settings'
import {
  PROJECT_SHELL_FEATURE,
  waitForProjectShellSettled,
} from '@src/lib/projectSession/next/feature'
import { Registry, plugins } from 'plankton'
import { expect, it, vi } from 'vitest'
import kclExtension, { kclEditorsExtension } from '@src/lib/kcl/registry'
import { editorViewsFacet } from '@src/lib/editors/registry/contract'

// Keep the scene and renderer imports real so discovery exercises their module dependencies.
// Discovery runs before the global App is constructed. An import back into
// boot would create the app while its registry modules are still evaluating.
vi.mock('@src/lib/boot', () => {
  throw new Error('Registry discovery must not import the global app')
})
const initialization = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error('Registry discovery must not initialize WASM')
  })
)
vi.mock('@src/lang/wasmUtils', () => ({ initialiseWasm: initialization }))

it('discovers the real Modeling presentation without starting the app or WASM', async () => {
  const registry = new Registry()
  try {
    await registry.configure([kclEditorsExtension])
    expect(registry.get(editorViewsFacet).map((view) => view.id)).toEqual(
      expect.arrayContaining([
        'kcl.modeling',
        'kcl.variables',
        'kcl.logs',
        'kcl.debug',
      ])
    )
    expect(initialization).not.toHaveBeenCalled()
  } finally {
    await registry.dispose()
  }
})

vi.mock('@src/lib/kcClient', () => ({
  createKCClient: () => ({}),
  kcCall: async () => ({ features: [{ id: PROJECT_SHELL_FEATURE }] }),
}))

it('registers the desktop DfM setting before the project shell is available', async () => {
  const desktop = vi.spyOn(platform, 'isDesktop').mockReturnValue(true)
  const registry = new Registry()
  try {
    await registry.configure([userFeaturesExtension, kclExtension])
    const features = registry.required(userFeaturesService)
    const setting = registry.get(settingsFacet).plugins?.dfm
    expect(setting?.createSetting().current).toBe(false)
    const plugin = registry.get(plugins).find((item) => item.id === 'dfm')
    if (!plugin) return expect.fail('Missing DfM controller')
    const controller = registry.required(plugin.service)
    await controller.enable()
    await waitForProjectShellSettled(registry, new AbortController().signal)
    expect(registry.get(editorViewsFacet)).toEqual([])
    features.send({ type: UserFeaturesTransition.Load, token: 'test-token' })
    await vi.waitFor(() =>
      expect(features.has(PROJECT_SHELL_FEATURE, false)).toBe(true)
    )
    await waitForProjectShellSettled(registry, new AbortController().signal)
    expect(registry.get(editorViewsFacet).map((view) => view.id)).toEqual(
      expect.arrayContaining(['kcl.dfm', 'rhino.dfm'])
    )
    features.send({ type: UserFeaturesTransition.Clear })
    await waitForProjectShellSettled(registry, new AbortController().signal)
    expect(registry.get(editorViewsFacet)).toEqual([])
    expect(controller.active.value).toBe(true)
  } finally {
    await registry.dispose()
    desktop.mockRestore()
  }
})
