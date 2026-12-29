import type { Feature } from '@kittycad/lib'
import { signal } from '@preact/signals-core'
import { App } from '@src/lib/app'
import { useApp } from '@src/lib/boot'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createTestAuth } from '@src/lib/kcl/testFixtures'
import { executorCapabilityFacet } from '@src/lib/executors/registry/contract'
import { ifcFeature } from '@src/lib/modelTree/registry'
import { ifcPlugin, setFeatures } from '@src/lib/modelTree/testFeatures'
import { waitForProjectShellSettled } from '@src/lib/projectSession/next/feature'
import { PluginsList } from '@src/lib/settings/components/PluginList'
import * as trap from '@src/lib/trap'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { createTestWasmRegistryItem, loadWasm } from '@src/unitTestUtils'
import { act, render, screen } from '@testing-library/react'
import { plugins } from 'plankton'
import { assert, expect, it, vi } from 'vitest'
import { waitFor } from 'xstate'

vi.mock('@src/lib/boot', () => ({ useApp: vi.fn() }))

it('keeps IFC opt-in and reconciles saved settings when access changes', async () => {
  const wasm = loadWasm()
  await wasm
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const rejected = vi.spyOn(trap, 'reportRejection')
  const app = App.fromProvided({
    // A late sign-in check must not replace the feature grants under test.
    auth: createTestAuth(signal('test-token')),
    registryOverrides: [createTestWasmRegistryItem(wasm)],
  })
  vi.mocked(useApp).mockReturnValue(app)
  let mounted: ReturnType<typeof render> | undefined
  try {
    const { registry } = app
    const plugin = ifcPlugin(registry)
    const toggle = registry.required(plugin.service)
    const settle = async () => {
      await app.registryReady
      await waitForProjectShellSettled(registry)
    }
    const refresh = async (...ids: Feature[]) => {
      await act(async () => {
        await setFeatures(registry, ...ids)
        await settle()
      })
      const granted = ids.includes(ifcFeature)
      expect(
        Boolean(screen.queryByRole('checkbox', { name: 'IFC Model Tree' }))
      ).toBe(granted)
      const enabled = granted && app.settings.get().plugins[plugin.id].current
      expect(toggle.active.value).toBe(enabled)
      expect(
        registry
          .get(executorCapabilityFacet)
          .some((c) => c.id === 'kcl.model-tree')
      ).toBe(enabled)
      expect(
        registry.get(workspaceAreasFacet).some((v) => v.id === 'kcl.model-tree')
      ).toBe(enabled)
      expect(rejected).not.toHaveBeenCalled()
    }
    await waitFor(app.settings.actor, (state) => state.matches('idle'))
    await settle()
    mounted = render(<PluginsList />)
    await refresh()
    await refresh(ifcFeature)
    expect(
      screen.getByRole('checkbox', { name: 'IFC Model Tree' })
    ).not.toBeChecked()
    expect(toggle.active.value).toBe(false)
    await refresh()
    const enable = {
      type: 'set.plugins.ifc-model-tree',
      data: { level: 'user', value: true },
      doNotPersist: true,
    } as const
    await act(async () => {
      app.settings.actor.send(enable)
      await settle()
    })
    expect(app.settings.get().plugins[plugin.id].current).toBe(true)
    expect(toggle.active.value).toBe(false)
    await refresh()
    // Reconcile two saved preferences in the same pass.
    const publish = registry.get(plugins).find((p) => p.id === 'publish')
    assert.isDefined(publish)
    const other = registry.required(publish.service)
    await act(async () => {
      await other.disable()
    })
    await refresh(ifcFeature)
    expect(other.active.value).toBe(true)
    await refresh()
    await refresh(ifcFeature)
    await refresh()
    expect(app.settings.get().plugins[plugin.id].current).toBe(true)
  } finally {
    mounted?.unmount()
    await app.dispose()
    vi.mocked(useApp).mockReset()
    rejected.mockRestore()
  }
})
