import bomPlugin from '@src/lib/billOfMaterials/registry'
import {
  layoutAreaLibraryFacet,
  layoutContributionsFacet,
} from '@src/lib/layout/registry/contract'
import { settingsFacet } from '@src/registry/contracts/settings'
import { executorCapabilityFacet } from '@src/lib/executors/registry/contract'
import executorsExtension from '@src/lib/executors/registry'
import editorsExtension from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { presentation, requireSuccess } from '@src/lib/editors/testViews'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { plugins, Registry } from 'plankton'
import { expect, it } from 'vitest'

it('toggles the legacy pane, KCL File Area and executor without losing edits', async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const registry = new Registry()
  try {
    await registry.configure([editorsExtension, executorsExtension, bomPlugin])
    const controller = registry.required(registry.get(plugins)[0].service)
    const areaId = 'kcl.bill-of-materials'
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
    expect(registry.get(workspaceAreasFacet).map((v) => v.id)).not.toContain(
      areaId
    )
    expect(capabilities()).not.toContain(areaId)
    await controller.enable()
    expect(capabilities()).toContain(areaId)
    expectPane(true)
    const editors = registry.required(editorsService)
    const kcl = requireSuccess(editors.openEditor('/assembly/main.kcl', ''))
    const text = requireSuccess(editors.openEditor('/notes.md', ''))
    const group = presentation(editors, kcl)
    const state = editors.areaState(group)
    expect(state.value.available).toContainEqual(
      expect.objectContaining({ id: areaId, scope: 'file', icon: 'clipboard' })
    )
    expect(
      editors
        .areaState(presentation(editors, text))
        .value.available.map((v) => v.id)
    ).not.toContain(areaId)
    expect(state.value.selected?.id).toBe('editors.code')
    requireSuccess(editors.selectArea(group.id, areaId))
    expect(state.value.selected?.id).toBe(areaId)
    kcl.dispatch({ changes: { from: 0, insert: 'part = 1' } })
    await controller.disable()
    expect(state.value.selected?.id).toBe('editors.code')
    expectPane(false)
    expect(capabilities()).not.toContain(areaId)
    expect(kcl.contents.value).toBe('part = 1')
    expect(state.value.available.map((v) => v.id)).not.toContain(areaId)
    await controller.enable()
    expectPane(true)
    expect(capabilities()).toContain(areaId)
    requireSuccess(editors.selectArea(group.id, areaId))
    expect(state.value.binding.type).toBe('ready')
    expect(kcl.contents.value).toBe('part = 1')
  } finally {
    await registry.dispose()
  }
})
