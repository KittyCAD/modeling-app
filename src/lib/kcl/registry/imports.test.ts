import '@src/lib/projectSession/next/testFeature'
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
import modelTreePlugin from '@src/registry/plugins/modelTree'
import { executorCapabilityFacet } from '@src/lib/executors/registry/contract'
import { settingsFacet } from '@src/registry/contracts/settings'
import {
  codeEditorsExtensionFacet,
  editorLanguagesFacet,
  editorViewsFacet,
} from '@src/lib/editors/registry/contract'

it('discovers KCL Code and Modeling contributions without the legacy app or generated artifacts', async () => {
  const registry = new Registry()
  try {
    await registry.configure(kclExtension)
    expect(registry.get(editorLanguagesFacet)).toContainEqual({
      id: 'kcl',
      matches: '.kcl',
    })
    expect(
      registry
        .get(codeEditorsExtensionFacet)
        .some((extension) => extension.id === 'editors.kcl')
    ).toBe(true)
    expect(
      registry.get(editorViewsFacet).some((view) => view.id === 'kcl.modeling')
    ).toBe(true)
  } finally {
    await registry.dispose()
  }
})

it('toggles the IFC executor and legacy pane together and keeps Modeling available', async () => {
  const registry = new Registry()
  try {
    await registry.configure([kclExtension, modelTreePlugin])
    const plugin = registry.get(plugins).find((p) => p.id === 'ifc-model-tree')!
    expect(plugin.title).toBe('IFC Model Tree')
    const toggle = registry.required(plugin.service)
    expect(
      registry.get(settingsFacet).plugins[plugin.id].createSetting().default
    ).toBe(false)
    function expectActive(active: boolean) {
      expect(toggle.active.value).toBe(active)
      expect(
        registry.get(editorViewsFacet).filter((v) => v.id === 'kcl.model-tree')
      ).toHaveLength(Number(active))
      expect(
        registry
          .get(executorCapabilityFacet)
          .filter((c) => c.id === 'kcl.model-tree')
      ).toHaveLength(Number(active))
      expect(
        registry.get(layoutContributionsFacet).filter((c) => c.id === plugin.id)
      ).toHaveLength(Number(active))
      expect(Boolean(registry.get(layoutAreaLibraryFacet)[plugin.id])).toBe(
        active
      )
      expect(
        registry.get(editorViewsFacet).some((v) => v.id === 'kcl.modeling')
      ).toBe(true)
    }
    expectActive(false)
    await toggle.enable()
    expectActive(true)
    await toggle.disable()
    expectActive(false)
    await toggle.enable()
    expectActive(true)
  } finally {
    await registry.dispose()
  }
})
