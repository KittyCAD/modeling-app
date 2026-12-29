import { localModelingNavigationService } from '@src/lib/kcl/registry/contract'
import { statusBarGlobalItemsFacet } from '@src/lib/statusBar/registry/contract'
import { settingsFacet } from '@src/registry/contracts/settings'
import { zdsPluginActivationSettingsFacet } from '@src/registry/createZdsPlugin'
import { Registry, plugins } from 'plankton'
import { expect, it } from 'vitest'
import spaceMouse from '@src/lib/spacemouse/registry'

it('registers SpaceMouse under Modeling and installs navigation only while enabled', async () => {
  const registry = new Registry()
  await registry.configure([spaceMouse])

  try {
    const plugin = registry
      .get(plugins)
      .find((plugin) => plugin.id === 'spacemouse')
    if (!plugin) {
      throw new Error('Expected SpaceMouse plugin')
    }

    const toggle = registry.required(plugin.service)
    const settings = registry.get(settingsFacet)
    expect(settings.modeling.spaceMouse.createSetting().default).toBe(false)
    expect(settings.modeling.spaceMouse.userToml).toMatchObject({
      sectionKey: 'plugins',
      tomlKey: 'spacemouse',
    })
    expect(registry.get(zdsPluginActivationSettingsFacet)).toContainEqual(
      expect.objectContaining({
        pluginId: 'spacemouse',
        category: 'modeling',
        settingName: 'spaceMouse',
      })
    )
    expect(registry.optional(localModelingNavigationService)).toBeUndefined()

    await toggle.enable()

    expect(registry.get(statusBarGlobalItemsFacet)).toEqual([])
    expect(
      registry.optional(localModelingNavigationService)?.attach
    ).toBeTypeOf('function')

    await toggle.disable()

    expect(registry.optional(localModelingNavigationService)).toBeUndefined()
  } finally {
    await registry.dispose()
  }
})
