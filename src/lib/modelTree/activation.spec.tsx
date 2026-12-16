import type { Feature } from '@kittycad/lib'
import { PluginsList } from '@src/components/PluginList'
import { App } from '@src/lib/app'
import { useApp } from '@src/lib/boot'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { layoutContributionsFacet } from '@src/lib/layout/registry/contract'
import {
  PROJECT_SHELL_FEATURE,
  waitForProjectShellSettled,
} from '@src/lib/projectSession/next/feature'
import * as trap from '@src/lib/trap'
import { createTestWasmRegistryItem, loadWasm } from '@src/unitTestUtils'
import { act, render, screen } from '@testing-library/react'
import { plugins } from 'plankton'
import { expect, it, vi } from 'vitest'
import { waitFor } from 'xstate'
import { ifcFeature } from '@src/lib/modelTree/registry'
import { setFeatures } from '@src/lib/modelTree/testFeatures'

vi.mock('@src/lib/boot', () => ({ useApp: vi.fn(), useSingletons: vi.fn() }))

it('keeps IFC opt-in and reconciles saved settings when access changes', async () => {
  const wasm = loadWasm()
  await wasm
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const rejected = vi.spyOn(trap, 'reportRejection')
  const app = App.fromProvided({
    registryOverrides: [createTestWasmRegistryItem(wasm)],
  })
  vi.mocked(useApp).mockReturnValue(app)
  let mounted: ReturnType<typeof render> | undefined
  try {
    const { registry } = app
    const plugin = registry.get(plugins).find((p) => p.id === 'ifc-model-tree')!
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
      const shell = ids.includes(PROJECT_SHELL_FEATURE)
      expect(Boolean(screen.queryByRole('checkbox'))).toBe(granted)
      const enabled = granted && app.settings.get().plugins[plugin.id].current
      expect(toggle.active.value).toBe(enabled)
      expect(
        registry.get(layoutContributionsFacet).some((c) => c.id === plugin.id)
      ).toBe(enabled)
      expect(
        registry.get(workspaceAreasFacet).some((v) => v.id === 'kcl.model-tree')
      ).toBe(enabled && shell)
      expect(rejected).not.toHaveBeenCalled()
    }
    await waitFor(app.settings.actor, (state) => state.matches('idle'))
    await settle()
    mounted = render(<PluginsList registry={registry} plugins={[plugin]} />)
    await refresh()
    await refresh(ifcFeature, PROJECT_SHELL_FEATURE)
    expect(screen.getByRole('checkbox')).not.toBeChecked()
    expect(toggle.active.value).toBe(false)
    await refresh(PROJECT_SHELL_FEATURE)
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
    await refresh(ifcFeature)
    await refresh(ifcFeature, PROJECT_SHELL_FEATURE)
    await refresh(PROJECT_SHELL_FEATURE)
    await refresh(ifcFeature, PROJECT_SHELL_FEATURE)
    await refresh()
    expect(app.settings.get().plugins[plugin.id].current).toBe(true)
  } finally {
    mounted?.unmount()
    await app.dispose()
    vi.mocked(useApp).mockReset()
    rejected.mockRestore()
  }
})
