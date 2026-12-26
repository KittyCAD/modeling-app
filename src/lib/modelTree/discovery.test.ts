import { plugins, Registry } from 'plankton'
import { expect, it, vi } from 'vitest'

vi.mock('@src/lib/boot', () => {
  throw new Error('KCL registry discovery must not initialize the legacy app')
})
vi.mock('@src/lib/wasm_lib_wrapper', () => {
  throw new Error('KCL registry discovery must not load generated WASM')
})
vi.mock('@src/lib/commandBarConfigs/modelingCommandStdLibCommands', () => {
  throw new Error('KCL registry discovery must not load generated commands')
})

import {
  layoutAreaLibraryFacet,
  layoutContributionsFacet,
} from '@src/lib/layout/registry/contract'
import kclExtension from '@src/lib/kcl/registry'
import { waitForProjectShellSettled } from '@src/lib/projectSession/next/feature'
import userFeaturesExtension from '@src/registry/extensions/userFeatures'
import { zdsPluginActivationSettingsFacet } from '@src/registry/createZdsPlugin'
import modelTreePlugin, { ifcFeature } from '@src/lib/modelTree/registry'
import { setFeatures } from '@src/lib/modelTree/testFeatures'
import { executorCapabilityFacet } from '@src/lib/executors/registry/contract'
import { settingsFacet } from '@src/registry/contracts/settings'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'

it('requires IFC access and the plugin toggle for both the Area and the pane', async () => {
  const registry = new Registry()
  try {
    await registry.configure([
      kclExtension,
      modelTreePlugin,
      userFeaturesExtension,
    ])
    await setFeatures(registry)
    const plugin = registry.get(plugins).find((p) => p.id === 'ifc-model-tree')!
    expect(plugin.title).toBe('IFC Model Tree')
    const toggle = registry.required(plugin.service)
    const setting = registry
      .get(settingsFacet)
      .plugins[plugin.id].createSetting()
    expect(setting.default).toBe(false)
    expect(setting.hideWithoutFeature).toBe('ifc_model_tree')
    expect(
      registry
        .get(zdsPluginActivationSettingsFacet)
        .find((s) => s.pluginId === plugin.id)?.featurePolicy
    ).toMatchObject({
      feature: 'ifc_model_tree',
      disableWithoutFeature: true,
    })
    function expectAvailable(available: boolean) {
      const executorCount = Number(available)
      expect(
        registry
          .get(workspaceAreasFacet)
          .filter((v) => v.id === 'kcl.model-tree')
      ).toHaveLength(executorCount)
      expect(
        registry
          .get(executorCapabilityFacet)
          .filter((c) => c.id === 'kcl.model-tree')
      ).toHaveLength(executorCount)
      expect(
        registry.get(layoutContributionsFacet).filter((c) => c.id === plugin.id)
      ).toHaveLength(Number(available))
      expect(Boolean(registry.get(layoutAreaLibraryFacet)[plugin.id])).toBe(
        available
      )
      expect(
        registry.get(workspaceAreasFacet).some((v) => v.id === 'kcl.modeling')
      ).toBe(true)
    }
    expectAvailable(false)
    await toggle.enable()
    await waitForProjectShellSettled(registry)
    expectAvailable(false)
    await setFeatures(registry, ifcFeature)
    expectAvailable(true)
    await toggle.disable()
    expectAvailable(false)
    await toggle.enable()
    await waitForProjectShellSettled(registry)
    expectAvailable(true)
    await setFeatures(registry)
    expectAvailable(false)
  } finally {
    await registry.dispose()
  }
})
