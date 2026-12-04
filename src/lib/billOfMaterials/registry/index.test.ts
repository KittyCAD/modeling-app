import { signal } from '@preact/signals-core'
import bomPlugin from '@src/lib/billOfMaterials/registry'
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

it('offers a KCL mode on opt-in and keeps the editor buffer when the plugin is disabled', async () => {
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
    expect(controller.active.value).toBe(false)
    await controller.enable()
    await settled()
    expect(registry.get(editorViewsFacet).map((v) => v.id)).not.toContain(mode)
    granted.value = true
    await settled()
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
    expect(kcl.contents.value).toBe('part = 1')
    expect(state.value.available.map((v) => v.id)).not.toContain(mode)
  } finally {
    await registry.dispose()
  }
})
