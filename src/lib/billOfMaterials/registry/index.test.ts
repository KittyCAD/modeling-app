import { signal } from '@preact/signals-core'
import bomPlugin from '@src/lib/billOfMaterials/registry'
import {
  layoutAreaLibraryFacet,
  layoutContributionsFacet,
} from '@src/lib/layout/registry/contract'
import { settingsFacet } from '@src/registry/contracts/settings'
import { executorCapabilityFacet } from '@src/lib/executors/registry/contract'
import executorsExtension from '@src/lib/executors/registry'
import editorsExtension from '@src/lib/editors/registry'
import {
  editorsService,
  editorViewsFacet,
} from '@src/lib/editors/registry/contract'
import { presentation, requireSuccess } from '@src/lib/editors/testViews'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import {
  PROJECT_SHELL_FEATURE,
  waitForProjectShellSettled,
} from '@src/lib/projectSession/next/feature'
import {
  type UserFeaturesRegistryService,
  userFeaturesService,
} from '@src/registry/contracts/userFeatures'
import { plugins, provide, Registry } from 'plankton'
import { expect, it } from 'vitest'

it('toggles the legacy pane with or without the new shell and adds the executor only with the shell', async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const registry = new Registry()
  try {
    const granted = signal(false)
    const settled = () =>
      waitForProjectShellSettled(registry, new AbortController().signal)
    await registry.configure([
      provide(userFeaturesService, {
        has: (flag, fallback) =>
          flag === PROJECT_SHELL_FEATURE ? granted.value : fallback,
      } as UserFeaturesRegistryService),
      editorsExtension,
      executorsExtension,
      bomPlugin,
    ])
    const controller = registry.required(registry.get(plugins)[0].service)
    const mode = 'kcl.bill-of-materials'
    const setting = registry
      .get(settingsFacet)
      .plugins.billOfMaterials.createSetting()
    expect(setting.default).toBe(false)
    expect(setting.hideWithoutFeature).toBeUndefined()
    function expectPane(active: boolean) {
      expect(Boolean(registry.get(layoutAreaLibraryFacet).bom)).toBe(active)
      expect(
        registry
          .get(layoutContributionsFacet)
          .filter((c) => c.id === 'bill-of-materials')
      ).toHaveLength(Number(active))
    }
    const capabilities = () =>
      registry.get(executorCapabilityFacet).map((c) => c.id)
    expect(controller.active.value).toBe(false)
    expectPane(false)
    await controller.enable()
    await settled()
    expect(registry.get(editorViewsFacet).map((v) => v.id)).not.toContain(mode)
    expect(capabilities()).not.toContain(mode)
    expectPane(true)
    granted.value = true
    await settled()
    expect(capabilities()).toContain(mode)
    expectPane(true)
    const editors = registry.required(editorsService)
    const kcl = requireSuccess(editors.openEditor('/assembly/main.kcl', ''))
    const text = requireSuccess(editors.openEditor('/notes.md', ''))
    const view = presentation(editors, kcl)
    const state = editors.viewState(view)
    expect(state.value.available.map((v) => v.id)).toContain(mode)
    expect(
      editors
        .viewState(presentation(editors, text))
        .value.available.map((v) => v.id)
    ).not.toContain(mode)
    expect(state.value.selected?.id).toBe('editors.code')
    requireSuccess(editors.setView(view.id, mode))
    expect(state.value.selected?.id).toBe(mode)
    kcl.dispatch({ changes: { from: 0, insert: 'part = 1' } })
    await controller.disable()
    expect(state.value.selected?.id).toBe('editors.code')
    expectPane(false)
    expect(capabilities()).not.toContain(mode)
    expect(kcl.contents.value).toBe('part = 1')
    expect(state.value.available.map((v) => v.id)).not.toContain(mode)
  } finally {
    await registry.dispose()
  }
})
